import BreezSdkSpark
import CryptoKit
import Foundation

// Thin Breez Spark adapter for the NWC methods. Server mode: no background
// sync/claim/optimization tasks, the handler drives sync explicitly, so a short
// extension run stays cheap. Same seed + derivation as the JS Spark SDK
// (m/8797555'/1' on mainnet), so this is the user's existing NWC wallet.
final class NwcWallet: @unchecked Sendable {
  private let sdk: BreezSdk

  private init(sdk: BreezSdk) { self.sdk = sdk }

  static func connect(mnemonic: String, apiKey: String, storageDirectory: URL) async throws
    -> NwcWallet
  {
    var config = defaultServerConfig(network: .mainnet)
    config.apiKey = apiKey
    // Same overrides as JS applyBlitzConfig: Blitz owns deposit claims and
    // LNURL, and scanned input is not sent to cryptoqr.net.
    config.maxDepositClaimFee = nil
    config.lnurlDomain = nil
    config.useDefaultExternalInputParsers = false
    try FileManager.default.createDirectory(
      at: storageDirectory, withIntermediateDirectories: true)
    // What BreezSdkSpark.connect does, plus the saved logins.
    let builder = SdkBuilder(config: config, seed: .mnemonic(mnemonic: mnemonic, passphrase: nil))
    await builder.withDefaultStorage(storageDir: storageDirectory.path)
    await builder.withSessionStore(
      sessionStore: NwcSessions(
        file: storageDirectory.deletingLastPathComponent().appendingPathComponent("nwc_sessions"),
        mnemonic: mnemonic))
    return NwcWallet(sdk: try await builder.build())
  }

  // Also claims incoming transfers, so a paid invoice shows up as completed.
  // Two ways Breez reports a sync wrongly for our purpose:
  //  - a failed wallet sync resolves normally, with lastSyncError set;
  //  - syncWallet also collects unilateral-exit backup data and throws when that
  //    fails, although the wallet itself is already up to date.
  func sync() async throws {
    let started = UInt64(NwcClock.nowSeconds)
    do {
      if try await sdk.syncWallet(request: SyncWalletRequest()).lastSyncError != nil {
        throw NwcError.handOff("wallet sync failed")
      }
    } catch {
      let info = try await sdk.getInfo(request: GetInfoRequest(ensureSynced: false))
      guard info.lastSyncError == nil, let at = info.lastSyncedAt, at >= started else { throw error }
    }
  }

  func disconnect() async { try? await sdk.disconnect() }

  func balanceSats() async throws -> UInt64 {
    try await sdk.getInfo(request: GetInfoRequest(ensureSynced: false)).balanceSats
  }

  func parseInvoice(_ invoice: String) async throws -> Bolt11InvoiceDetails {
    guard case .bolt11Invoice(let details) = try await sdk.parse(input: invoice) else {
      throw NwcError.handOff("not a bolt11 invoice")
    }
    return details
  }

  func createInvoice(amountSats: UInt64, description: String, expirySeconds: UInt32) async throws
    -> String
  {
    try await sdk.receivePayment(
      request: ReceivePaymentRequest(
        paymentMethod: .bolt11Invoice(
          description: .memo(memo: description), amountSats: amountSats, expirySecs: expirySeconds,
          paymentHash: nil, receiverIdentityPublicKey: nil, preimage: nil))
    ).paymentRequest
  }

  func prepare(invoice: String) async throws -> (PrepareSendPaymentResponse, feeSats: UInt64) {
    let prepared = try await sdk.prepareSendPayment(
      request: PrepareSendPaymentRequest(paymentRequest: .input(input: invoice)))
    guard case .bolt11Invoice(_, _, let lightningFeeSats) = prepared.paymentMethod else {
      throw NwcError.handOff("unexpected payment method")
    }
    return (prepared, lightningFeeSats)
  }

  // No idempotency key: the payment_hash claim (NwcInvoices.claimPayment) allows
  // one send per attempt, and a key fixed per invoice made Breez return the old
  // failed payment on every retry.
  func send(_ prepared: PrepareSendPaymentResponse, timeoutSeconds: UInt32) async throws -> Payment {
    try await sdk.sendPayment(
      request: SendPaymentRequest(
        prepareResponse: prepared,
        options: .bolt11Invoice(preferSpark: false, completionTimeoutSecs: timeoutSeconds),
        idempotencyKey: nil)
    ).payment
  }

  // Asks the Spark operators about our payment of `invoice`, without a sync.
  // They see every NWC send, since those never use a direct Spark transfer.
  // status is nil when this wallet never started one.
  func sendStatus(invoice: String) async throws -> FetchLightningSendStatusResponse {
    try await sdk.fetchLightningSendStatus(
      request: FetchLightningSendStatusRequest(invoice: invoice))
  }

  func payments(offset: UInt32, limit: UInt32, from: UInt64?, until: UInt64?, type: PaymentType?)
    async throws -> [Payment]
  {
    try await sdk.listPayments(
      request: ListPaymentsRequest(
        typeFilter: type.map { [$0] }, fromTimestamp: from, toTimestamp: until, offset: offset,
        limit: limit)
    ).payments
  }

  // Most recent Lightning payment for a payment hash (either direction).
  func lightningPayment(paymentHash: String) async throws -> Payment? {
    try await sdk.listPayments(
      request: ListPaymentsRequest(
        paymentDetailsFilter: [.lightning(htlcStatus: nil)], limit: 100)
    ).payments.first { $0.lightning?.htlcDetails.paymentHash == paymentHash }
  }
}

// Logins to the Spark operators and service provider, kept between processes.
// Breez keeps them in memory only, so every push logged in to each of them again.
// They last minutes, and Breez logs in again by itself when one expired or was
// refused. Encrypted with a key from the seed: useless without the wallet, and
// unreadable (so ignored) once the wallet changes.
final class NwcSessions: SessionStore, @unchecked Sendable {
  private struct Saved: Codable {
    let token: String
    let expiration: UInt64
    let refresh: String?
    let refreshExpiration: UInt64?
  }

  private let lock = NSLock()
  private let file: URL
  private let key: [UInt8]
  private var sessions: [String: Saved]

  init(file: URL, mnemonic: String) {
    self.file = file
    key = [UInt8](SHA256.hash(data: Data("blitz-nwc-sessions:\(mnemonic)".utf8)))
    sessions =
      (try? JSONDecoder().decode(
        [String: Saved].self,
        from: Data(
          NwcCrypto.nip44Decrypt(String(contentsOf: file, encoding: .utf8), conversationKey: key)
            .utf8))) ?? [:]
  }

  func getSession(serviceIdentityKey: PublicKey) async throws -> Session {
    guard let saved = lock.withLock({ sessions[serviceIdentityKey] }) else {
      throw SessionStoreError.NotFound
    }
    return Session(
      token: saved.token, expiration: saved.expiration, refreshToken: saved.refresh,
      refreshTokenExpiration: saved.refreshExpiration)
  }

  func setSession(serviceIdentityKey: PublicKey, session: Session) async throws {
    lock.withLock {
      sessions[serviceIdentityKey] = Saved(
        token: session.token, expiration: session.expiration, refresh: session.refreshToken,
        refreshExpiration: session.refreshTokenExpiration)
      // Only a cache: if it cannot be written, the next push logs in again.
      guard let json = try? JSONEncoder().encode(sessions) else { return }
      try? NwcCrypto.nip44Encrypt(String(decoding: json, as: UTF8.self), conversationKey: key)
        .write(to: file, atomically: true, encoding: .utf8)
    }
  }
}

struct NwcLightningDetails {
  let description: String?
  let invoice: String
  let htlcDetails: SparkHtlcDetails
}

extension Payment {
  var lightning: NwcLightningDetails? {
    guard case .lightning(let description, let invoice, _, let htlcDetails, _, _, _, _) = details
    else { return nil }
    return NwcLightningDetails(description: description, invoice: invoice, htlcDetails: htlcDetails)
  }

  var amountSats: Int64 { Int64(amount.description) ?? 0 }
  var feeSats: Int64 { Int64(fees.description) ?? 0 }
}
