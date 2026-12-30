package com.blitzwallet.nwc

import android.os.SystemClock
import breez_sdk_spark.BreezSdk
import breez_sdk_spark.Bolt11InvoiceDescription
import breez_sdk_spark.Bolt11InvoiceDetails
import breez_sdk_spark.FetchLightningSendStatusRequest
import breez_sdk_spark.FetchLightningSendStatusResponse
import breez_sdk_spark.GetInfoRequest
import breez_sdk_spark.InputType
import breez_sdk_spark.ListPaymentsRequest
import breez_sdk_spark.Network
import breez_sdk_spark.Payment
import breez_sdk_spark.PaymentDetails
import breez_sdk_spark.PaymentDetailsFilter
import breez_sdk_spark.PaymentRequest
import breez_sdk_spark.PaymentType
import breez_sdk_spark.PrepareSendPaymentRequest
import breez_sdk_spark.PrepareSendPaymentResponse
import breez_sdk_spark.ReceivePaymentMethod
import breez_sdk_spark.ReceivePaymentRequest
import breez_sdk_spark.SdkBuilder
import breez_sdk_spark.Seed
import breez_sdk_spark.SendPaymentMethod
import breez_sdk_spark.SendPaymentOptions
import breez_sdk_spark.SendPaymentRequest
import breez_sdk_spark.Session
import breez_sdk_spark.SessionStore
import breez_sdk_spark.SessionStoreException
import breez_sdk_spark.SyncWalletRequest
import breez_sdk_spark.defaultServerConfig
import java.io.File
import java.security.MessageDigest
import kotlinx.coroutines.CancellationException
import org.json.JSONObject

// Thin Breez Spark adapter for the NWC methods (same as the iOS NwcWallet).
// Server mode: no background sync/claim/optimization tasks, the handler drives
// sync explicitly. Same seed + derivation as the JS Spark SDK (m/8797555'/1' on
// mainnet), so this is the user's existing NWC wallet.
class NwcWallet private constructor(private val sdk: BreezSdk) {
  // A sync has finished on this connection, so the balance is loaded.
  @Volatile var synced = false
    private set

  companion object {
    suspend fun connect(mnemonic: String, apiKey: String, storageDirectory: File): NwcWallet {
      storageDirectory.mkdirs()
      // Same overrides as JS applyBlitzConfig: Blitz owns deposit claims and
      // LNURL, and scanned input is not sent to cryptoqr.net.
      val config = defaultServerConfig(Network.MAINNET).also {
        it.apiKey = apiKey
        it.maxDepositClaimFee = null
        it.lnurlDomain = null
        it.useDefaultExternalInputParsers = false
      }
      // What breezConnect does, plus the saved logins.
      val builder = SdkBuilder(config, Seed.Mnemonic(mnemonic, null))
      builder.withDefaultStorage(storageDirectory.absolutePath)
      builder.withSessionStore(NwcSessions(File(storageDirectory.parentFile, "nwc_sessions"), mnemonic))
      return NwcWallet(builder.build())
    }
  }

  // Also claims incoming transfers, so a paid invoice shows up as completed.
  // Two ways Breez reports a sync wrongly for our purpose:
  //  - a failed wallet sync returns normally, with lastSyncError set;
  //  - syncWallet also collects unilateral-exit backup data and throws when that
  //    fails, although the wallet itself is already up to date.
  suspend fun sync() {
    val started = System.currentTimeMillis() / 1000
    try {
      if (sdk.syncWallet(SyncWalletRequest).lastSyncError != null) throw NwcHandOff("wallet sync failed")
    } catch (e: CancellationException) {
      throw e
    } catch (e: Exception) {
      val info = sdk.getInfo(GetInfoRequest(false))
      if (info.lastSyncError != null || (info.lastSyncedAt?.toLong() ?: 0) < started) throw e
    }
    synced = true
  }

  // In server mode sdk.disconnect() stops nothing (no background tasks); only
  // freeing the native object closes its operator connections, which otherwise
  // keep sending HTTP/2 keep-alive pings until garbage collection.
  suspend fun disconnect() {
    runCatching { sdk.disconnect() }
    runCatching { sdk.destroy() }
  }

  suspend fun balanceSats(): Long = sdk.getInfo(GetInfoRequest(false)).balanceSats.toLong()

  suspend fun parseInvoice(invoice: String): Bolt11InvoiceDetails =
    (sdk.parse(invoice) as? InputType.Bolt11Invoice)?.v1 ?: throw NwcHandOff("not a bolt11 invoice")

  suspend fun createInvoice(amountSats: Long, description: String, expirySeconds: Long): String =
    sdk.receivePayment(
      ReceivePaymentRequest(
        ReceivePaymentMethod.Bolt11Invoice(
          Bolt11InvoiceDescription.Memo(description), amountSats.toULong(), expirySeconds.toUInt(), null, null, null,
        ),
      ),
    ).paymentRequest

  suspend fun prepare(invoice: String): Pair<PrepareSendPaymentResponse, Long> {
    val prepared = sdk.prepareSendPayment(PrepareSendPaymentRequest(PaymentRequest.Input(invoice)))
    val method = prepared.paymentMethod as? SendPaymentMethod.Bolt11Invoice ?: throw NwcHandOff("unexpected payment method")
    return prepared to method.lightningFeeSats.toLong()
  }

  // No idempotency key: the payment_hash claim (NwcInvoices.claimPayment) allows
  // one send per attempt, and a key fixed per invoice made Breez return the old
  // failed payment on every retry.
  suspend fun send(prepared: PrepareSendPaymentResponse, timeoutSeconds: Int): Payment =
    sdk.sendPayment(
      SendPaymentRequest(prepared, SendPaymentOptions.Bolt11Invoice(false, timeoutSeconds.toUInt()), null),
    ).payment

  // Asks the Spark operators about our payment of `invoice`, without a sync.
  // They see every NWC send, since those never use a direct Spark transfer.
  // status is null when this wallet never started one.
  suspend fun sendStatus(invoice: String): FetchLightningSendStatusResponse =
    sdk.fetchLightningSendStatus(FetchLightningSendStatusRequest(invoice))

  suspend fun payments(offset: Int, limit: Int, from: Long?, until: Long?, type: PaymentType?): List<Payment> =
    sdk.listPayments(
      ListPaymentsRequest(
        typeFilter = type?.let { listOf(it) },
        fromTimestamp = from?.toULong(),
        toTimestamp = until?.toULong(),
        offset = offset.toUInt(),
        limit = limit.toUInt(),
      ),
    ).payments

  // Most recent Lightning payment for a payment hash (either direction).
  suspend fun lightningPayment(paymentHash: String): Payment? =
    sdk.listPayments(
      ListPaymentsRequest(paymentDetailsFilter = listOf(PaymentDetailsFilter.Lightning(null)), limit = 100u),
    ).payments.firstOrNull { it.lightning?.htlcDetails?.paymentHash == paymentHash }
}

// Logins to the Spark operators and service provider, kept between processes.
// Breez keeps them in memory only, so every cold push logged in to each of them
// again. They last minutes, and Breez logs in again by itself when one expired
// or was refused. Encrypted with a key from the seed: useless without the wallet,
// and unreadable (so ignored) once the wallet changes.
class NwcSessions(private val file: File, mnemonic: String) : SessionStore {
  private val key = MessageDigest.getInstance("SHA-256").digest("blitz-nwc-sessions:$mnemonic".toByteArray())
  private val sessions = runCatching { JSONObject(NwcCrypto.nip44Decrypt(file.readText(), key)) }.getOrDefault(JSONObject())

  override suspend fun getSession(serviceIdentityKey: String): Session = synchronized(this) {
    val saved = sessions.optJSONObject(serviceIdentityKey) ?: throw SessionStoreException.NotFound()
    Session(
      saved.getString("token"),
      saved.getLong("expiration").toULong(),
      if (saved.has("refresh")) saved.getString("refresh") else null,
      if (saved.has("refreshExpiration")) saved.getLong("refreshExpiration").toULong() else null,
    )
  }

  override suspend fun setSession(serviceIdentityKey: String, session: Session): Unit = synchronized(this) {
    sessions.put(
      serviceIdentityKey,
      JSONObject().put("token", session.token).put("expiration", session.expiration.toLong())
        .putOpt("refresh", session.refreshToken).putOpt("refreshExpiration", session.refreshTokenExpiration?.toLong()),
    )
    // Only a cache: if it cannot be written, the next push logs in again.
    runCatching {
      val temporary = File(file.path + ".tmp")
      temporary.writeText(NwcCrypto.nip44Encrypt(sessions.toString(), key))
      temporary.renameTo(file)
    }
  }
}

// The connected wallet, kept between pushes. Clients send bursts (get_info,
// get_balance, make_invoice, then lookup_invoice polls), and each push used to
// open and tear down its own wallet. Process-wide; every access is under
// NwcNativeService.serial, which also owns when it is closed.
class NwcWarmWallet {
  private var wallet: NwcWallet? = null
  private var mnemonic: String? = null
  private var usedAt = 0L

  val isOpen get() = wallet != null

  // The open wallet if it is for the same seed and recent enough for its
  // connections to be alive (elapsedRealtime also counts deep sleep).
  suspend fun reuse(mnemonic: String): NwcWallet? {
    val current = wallet ?: return null
    if (this.mnemonic != mnemonic || SystemClock.elapsedRealtime() - usedAt > LINGER_MS) {
      close()
      return null
    }
    usedAt = SystemClock.elapsedRealtime()
    return current
  }

  fun keep(wallet: NwcWallet, mnemonic: String) {
    this.wallet = wallet
    this.mnemonic = mnemonic
    usedAt = SystemClock.elapsedRealtime()
  }

  suspend fun close() {
    val old = wallet
    wallet = null
    mnemonic = null
    old?.disconnect()
  }

  companion object {
    const val LINGER_MS = 60_000L
  }
}

val Payment.lightning: PaymentDetails.Lightning? get() = details as? PaymentDetails.Lightning
val Payment.amountSats: Long get() = amount.toLong()
val Payment.feeSats: Long get() = fees.toLong()
