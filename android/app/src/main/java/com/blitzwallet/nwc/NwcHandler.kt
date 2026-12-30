package com.blitzwallet.nwc

import android.content.Context
import android.os.SystemClock
import android.util.Log
import breez_sdk_spark.Payment
import breez_sdk_spark.PaymentMethod
import breez_sdk_spark.PaymentStatus
import breez_sdk_spark.PaymentType
import breez_sdk_spark.PrepareSendPaymentResponse
import breez_sdk_spark.SdkException
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import org.json.JSONArray
import org.json.JSONObject

// Native port of app/functions/nwc/backgroundNofifications.js (Android side of
// ios/NotificationService/NwcHandler.swift). Same validation, authorization,
// budget and response rules; anything it cannot finish safely is handed to that
// JS handler through the shared ledger ('handoff' status + nwc_handoff row).
const val NWC_TAG = "BlitzNwcNative"

class NwcHandOff(reason: String) : Exception(reason)

data class NwcOutcome(
  var notifyMethod: String? = null,
  var notifyAccount: String? = null,
  var handedOff: Boolean = false,
  var strings: Map<String, String> = emptyMap(),
)

private const val PUBLISH_URL = "https://api.getalby.com/nwc/publish"
private const val MAX_EVENT_AGE_SECONDS = 300L
// 21M BTC. Bounds invoice amounts so reservation arithmetic cannot overflow.
private const val MAX_INVOICE_MSAT = 2_100_000_000_000_000_000L
private const val MAX_EVENTS_PER_BATCH = 25
private const val MAX_TRANSACTION_LIMIT = 100L
private const val MAX_TRANSACTION_OFFSET = 10000L
private const val DEFAULT_INVOICE_EXPIRY_SECONDS = 60L * 60 * 12
// A warm wallet answers in well under a second; past this its sockets are dead.
private const val REUSED_WALLET_TIMEOUT_MS = 8_000L
// "No such payment" from the operators is only believed after this.
private const val UNSENT_AFTER_MS = 600_000L

private class RawEvent(
  val json: JSONObject,
  val id: String,
  val clientPubKey: String,
  val createdAt: Long,
  val kind: Int,
  val tags: List<List<String>>,
  val content: String,
  val sig: String,
) {
  val accountKey get() = tags.firstOrNull { it.firstOrNull() == "p" }?.getOrNull(1) ?: ""

  // The recovery row. `response` is ours alone: one that came with the push is
  // not covered by the client's signature and must not look like a stored one.
  fun payload(response: JSONObject? = null) = JSONObject(json.toString()).put("response", response).toString()
}

private fun errorResponse(method: String, code: String, message: String) =
  JSONObject().put("result_type", method).put("error", JSONObject().put("code", code).put("message", message))

private fun restricted(method: String) = errorResponse(method, "RESTRICTED", "Requested service is not authorized")

private fun nowSeconds() = System.currentTimeMillis() / 1000

// deadlineMs: no wallet work or payment starts after this (elapsedRealtime).
// hardDeadlineMs: responses are still published until this. Both stay well
// under the JS lease (eventLedger.js NATIVE_LEASE_MS = 60 s), so JS never takes
// over an event this process is still working on.
class NwcHandler(
  private val context: Context,
  private val deadlineMs: Long,
  private val hardDeadlineMs: Long,
  private val warmWallet: NwcWarmWallet,
) {
  private var wallet: NwcWallet? = null
  private var walletSynced = false
  // `wallet` came from an earlier push and has not proven its connection yet.
  private var walletReused = false
  private var sending = false
  // For work that must not hold up a response: the rest of a sync, preconnecting.
  private val background = CoroutineScope(SupervisorJob() + Dispatchers.IO)
  private var syncing: Deferred<Boolean>? = null
  private val remainingMs get() = deadlineMs - SystemClock.elapsedRealtime()

  suspend fun handle(body: String?): NwcOutcome = withContext(Dispatchers.IO) {
    val outcome = NwcOutcome()
    val started = SystemClock.elapsedRealtime()
    val events = parseEvents(body).take(MAX_EVENTS_PER_BATCH).mapNotNull(::validate)
    if (events.isEmpty()) return@withContext outcome

    val ledger = try {
      NwcLedger(context)
    } catch (e: Exception) {
      Log.e(NWC_TAG, "shared storage unavailable", e)
      outcome.handedOff = true
      return@withContext outcome
    }
    ledger.use {
      val config = NwcConfig.load(context)
      if (config == null) {
        // No snapshot/secrets yet: the JS handler re-verifies everything itself.
        Log.w(NWC_TAG, "config unavailable, handing off")
        for (event in events) {
          if (runCatching { ledger.claim(event.id, event.accountKey, event.createdAt, event.payload()) }.getOrDefault(false)) {
            ledger.handOff(event.id)
          }
        }
        outcome.handedOff = true
        return@withContext outcome
      }
      outcome.strings = config.strings

      val claimed = mutableListOf<Pair<RawEvent, NwcAccount>>()
      val invoices = try {
        for (event in events) {
          val account = config.accounts[event.accountKey]
          if (account == null || account.clientPubkey != event.clientPubKey || !verifySignature(event)) {
            Log.w(NWC_TAG, "rejected event ${event.id}")
            continue
          }
          val isNew = try {
            ledger.claim(event.id, event.accountKey, event.createdAt, event.payload())
          } catch (e: Exception) {
            // Not a duplicate: nothing was recorded, so the JS handler (started
            // with the original push) claims and runs this event instead.
            Log.e(NWC_TAG, "could not claim event ${event.id}", e)
            outcome.handedOff = true
            continue
          }
          if (!isNew) {
            Log.i(NWC_TAG, "skipping already-handled event ${event.id}")
            continue
          }
          claimed += event to account
        }
        // The wallet work leaves time to have the publish connection ready.
        if (claimed.isNotEmpty() && !warmWallet.isOpen) background.launch { preconnect() }
        NwcInvoices(context)
      } catch (e: Throwable) {
        // Nothing has run yet (e.g. a native library failed to load): hand every
        // claimed event to the JS handler instead of leaving it 'processing'.
        Log.e(NWC_TAG, "native setup failed, handing off", e)
        claimed.forEach { ledger.handOff(it.first.id) }
        outcome.handedOff = true
        return@withContext outcome
      }

      invoices.use {
        val notifications = claimed.mapNotNull { (event, account) ->
          process(event, account, config, ledger, invoices, outcome)?.let { Triple(it, account, event.clientPubKey) }
        }
        // Best effort, after every response a client is waiting for.
        for ((payload, account, client) in notifications) publishNotification(payload, account, config, client)
      }
      // Responses an earlier push could not get out.
      for ((id, response) in ledger.takeUndelivered(System.currentTimeMillis())) {
        if (claimed.none { it.first.id == id } && publish(response, config.relayUrl)) {
          ledger.finish(id, "done")
        } else {
          ledger.handOff(id)
        }
      }
      // Lets a sync that a payment did not wait for finish: it also claims
      // incoming transfers, and must not be cut off by the process stopping.
      runCatching { timed { syncing?.await() } }
      Log.i(NWC_TAG, "done in ${SystemClock.elapsedRealtime() - started} ms, handedOff=${outcome.handedOff}")
    }
    outcome
  }

  // Returns the NWC notification to publish once every response is out, if any.
  private suspend fun process(
    event: RawEvent,
    account: NwcAccount,
    config: NwcConfig,
    ledger: NwcLedger,
    invoices: NwcInvoices,
    outcome: NwcOutcome,
  ): JSONObject? {
    sending = false
    if (remainingMs <= 0) {
      ledger.handOff(event.id)
      outcome.handedOff = true
      return null
    }
    val clientKey = event.clientPubKey.hexToBytes() ?: ByteArray(0)
    var usesNip44 = true
    val plaintext = runCatching {
      NwcCrypto.nip44Decrypt(event.content, NwcCrypto.conversationKey(account.privateKey, clientKey))
    }.getOrNull() ?: run {
      usesNip44 = false
      runCatching { NwcCrypto.nip04Decrypt(event.content, account.privateKey, clientKey) }.getOrNull()
    }
    val request = plaintext?.let { runCatching { JSONObject(it) }.getOrNull() }
    if (request == null) {
      Log.w(NWC_TAG, "undecryptable event ${event.id}")
      ledger.finish(event.id, "failed")
      return null
    }
    val method = request.optString("method")
    val params = request.optJSONObject("params") ?: JSONObject()
    ledger.setMethod(event.id, method)
    val methodStart = SystemClock.elapsedRealtime()

    try {
      val response = dispatch(method, params, event, account, config, ledger, invoices)
      val notification = response.remove("notification") as? JSONObject
      if (!respond(response, event, account, ledger, usesNip44, config.relayUrl)) {
        // Done, but the client does not know yet. The JS task, the next push or
        // app open republishes the stored response.
        ledger.handOff(event.id)
        outcome.handedOff = true
        return notification
      }
      ledger.finish(event.id, "done")
      // One notification per push: a later read must not hide (and silence) a
      // payment or invoice.
      val paying = setOf("pay_invoice", "make_invoice")
      if (response.has("result") && (method in paying || outcome.notifyMethod !in paying)) {
        outcome.notifyMethod = method
        outcome.notifyAccount = account.publicKey
      }
      Log.i(NWC_TAG, "$method handled in ${SystemClock.elapsedRealtime() - methodStart} ms")
      return notification
    } catch (e: Throwable) {
      // Throwable: a Breez/secp256k1 library that fails to load throws an Error,
      // which must still hand the event off rather than crash the process.
      Log.w(NWC_TAG, "$method not completed: $e")
      if (sending) ledger.abandon(event.id) else ledger.handOff(event.id)
      outcome.handedOff = true
      // Whatever went wrong, the next request starts from a new connection.
      dropWallet()
      return null
    }
  }

  // MARK: methods

  private suspend fun dispatch(
    method: String,
    params: JSONObject,
    event: RawEvent,
    account: NwcAccount,
    config: NwcConfig,
    ledger: NwcLedger,
    invoices: NwcInvoices,
  ): JSONObject {
    val allowed = account.permissions
    return when (method) {
      "get_info" -> JSONObject().put("result_type", "get_info").put(
        "result",
        JSONObject()
          .put("alias", "N/A").put("color", "N/A").put("pubkey", "N/A").put("network", "mainnet")
          .put("block_height", 1).put("block_hash", "N/A")
          .put("methods", JSONArray(supportedMethods(allowed)))
          .put("notifications", JSONArray(supportedNotifications(allowed))),
      )
      "get_balance" -> if (allowed["getBalance"] != true) restricted(method) else
        JSONObject().put("result_type", method)
          .put("result", JSONObject().put("balance", timed { syncedWallet(config).balanceSats() } * 1000))
      "make_invoice" -> if (allowed["receivePayments"] != true) restricted(method) else makeInvoice(params, account, config, invoices)
      "lookup_invoice" -> if (allowed["lookupInvoice"] != true) restricted(method) else lookupInvoice(params, config, invoices)
      "pay_invoice" -> if (allowed["sendPayments"] != true) restricted(method) else
        payInvoice(params, event, account, config, ledger, invoices)
      "list_transactions" -> if (allowed["transactionHistory"] != true) restricted(method) else listTransactions(params, config)
      else -> restricted(method)
    }
  }

  // Bounded by the deadline; a timeout hands the event off.
  private suspend fun <T> timed(block: suspend () -> T): T {
    if (remainingMs <= 0) throw NwcHandOff("deadline passed")
    return try {
      withTimeout(remainingMs) { block() }
    } catch (e: TimeoutCancellationException) {
      throw NwcHandOff("timeout")
    }
  }

  private suspend fun dropWallet() {
    syncing?.cancel()
    syncing = null
    wallet = null
    walletSynced = false
    walletReused = false
    warmWallet.close()
  }

  // For requests that read or spend the balance or look at payments; one sync
  // covers the whole push. make_invoice needs none: the invoice comes from the
  // Spark service provider and touches no wallet state.
  private suspend fun syncedWallet(config: NwcConfig): NwcWallet {
    if (syncing?.let { timed { it.await() } } == true) walletSynced = true
    if (walletSynced) return connectedWallet(config)
    val start = SystemClock.elapsedRealtime()
    val synced = onFreshConnection(config) { it.sync(); it }
    Log.i(NWC_TAG, "wallet synced in ${SystemClock.elapsedRealtime() - start} ms")
    walletSynced = true
    return synced
  }

  // Runs a call that is safe to repeat, once more on a new connection if it
  // fails: a reused wallet's sockets may have died, and the radio may only just
  // have woken up. Never for a send.
  private suspend fun <T> onFreshConnection(config: NwcConfig, block: suspend (NwcWallet) -> T): T {
    val first = connectedWallet(config)
    try {
      if (!walletReused) return timed { block(first) }
      return withTimeout(max(1, min(REUSED_WALLET_TIMEOUT_MS, remainingMs))) { block(first) }
        .also { walletReused = false }
    } catch (e: Exception) {
      if (remainingMs <= 0) throw NwcHandOff("deadline passed")
      Log.w(NWC_TAG, "wallet call failed, reconnecting: $e")
      dropWallet()
      return connectedWallet(config).let { timed { block(it) } }
    }
  }

  private suspend fun connectedWallet(config: NwcConfig): NwcWallet {
    wallet?.let { return it }
    val mnemonic = config.mnemonic
    if (mnemonic.isNullOrEmpty() || config.breezApiKey.isEmpty()) throw NwcHandOff("wallet credentials unavailable")
    warmWallet.reuse(mnemonic)?.let {
      Log.i(NWC_TAG, "wallet reused")
      wallet = it
      walletReused = true
      return it
    }
    val start = SystemClock.elapsedRealtime()
    return timed {
      // Versioned: Breez migrates its store forward only, so 0.28 gets its own
      // dir and the 0.26 store stays readable by an older build.
      NwcWallet.connect(mnemonic, config.breezApiKey, File(NwcShared.directory(context), "breez-0.28"))
    }.also {
      Log.i(NWC_TAG, "wallet ready in ${SystemClock.elapsedRealtime() - start} ms")
      wallet = it
      warmWallet.keep(it, mnemonic)
    }
  }

  // A wallet that can pay, and the fee quote. Waits for no more of a sync than it
  // needs: loading the balance is the first part, the rest is mostly history.
  //  - New connection: the quote is fetched during the sync, and the payment goes
  //    out as soon as the balance covers it.
  //  - Reused wallet: its balance is already loaded, so there is no sync. If coins
  //    it still lists were spent elsewhere, Breez refreshes and picks others.
  // Anything unexpected falls back to a full sync first. The balance here only
  // decides whether to wait; Breez decides whether the payment can be made.
  private suspend fun readyToPay(
    config: NwcConfig, invoice: String, amountSats: Long,
  ): Triple<NwcWallet, PrepareSendPaymentResponse, Long> {
    val wallet = connectedWallet(config)
    if (!wallet.synced && syncing == null) {
      syncing = background.async { runCatching { wallet.sync() }.isSuccess }
    }
    val limit = max(1, min(REUSED_WALLET_TIMEOUT_MS, remainingMs))
    // Also shows that a reused wallet's operator connection still works. The
    // quote alone only reaches the service provider.
    val reachable = background.async { runCatching { withTimeout(limit) { wallet.sendStatus(invoice) } }.isSuccess }
    val quote = runCatching { withTimeout(limit) { wallet.prepare(invoice) } }.getOrNull()
    if (quote != null && reachable.await()) {
      val needed = amountSats + quote.second
      while (wallet.balanceSats() < needed && syncing?.isActive == true && remainingMs > 0) delay(20)
      if (wallet.balanceSats() >= needed) {
        walletReused = false
        return Triple(wallet, quote.first, quote.second)
      }
    } else if (walletReused) {
      dropWallet()
    }
    val synced = syncedWallet(config)
    val (prepared, feeSats) = quote ?: timed { synced.prepare(invoice) }
    return Triple(synced, prepared, feeSats)
  }

  private suspend fun makeInvoice(params: JSONObject, account: NwcAccount, config: NwcConfig, invoices: NwcInvoices): JSONObject {
    val method = "make_invoice"
    val amountMsat = integer(params.opt("amount"))
    if (amountMsat == null || amountMsat <= 0 || amountMsat / 1000 <= 0) return errorResponse(method, "INTERNAL", "Invalid amount")
    val amountSats = amountMsat / 1000
    val expiry = integer(params.opt("expiry"))?.takeIf { it > 0 } ?: DEFAULT_INVOICE_EXPIRY_SECONDS
    val description = params.optString("description").takeIf { params.has("description") && !params.isNull("description") }

    val (invoice, details) = try {
      // Repeating this at worst leaves an invoice nobody was given.
      onFreshConnection(config) {
        val invoice = it.createInvoice(amountSats, description ?: "", min(expiry, UInt.MAX_VALUE.toLong()))
        invoice to it.parseInvoice(invoice)
      }
    } catch (e: NwcHandOff) {
      throw e
    } catch (e: Exception) {
      return errorResponse(method, "INTERNAL", "Unable to create invoice")
    }
    runCatching {
      invoices.store(
        details.paymentHash, invoice, amountSats, description,
        (details.timestamp + details.expiry).toLong() * 1000, "INCOMING",
      )
    }.onFailure { Log.w(NWC_TAG, "failed to store created invoice", it) }
    val row = mapOf(
      "type" to "INCOMING", "status" to "pending", "invoice" to invoice, "description" to description,
      "payment_hash" to details.paymentHash, "amount" to amountSats,
      "created_at" to details.timestamp.toLong() * 1000,
      "expires_at" to (details.timestamp + details.expiry).toLong() * 1000,
    )
    return JSONObject().put("result_type", method).put("result", nip47Transaction(row))
  }

  private suspend fun lookupInvoice(params: JSONObject, config: NwcConfig, invoices: NwcInvoices): JSONObject {
    val method = "lookup_invoice"
    val invoice = params.optString("invoice").takeIf { it.isNotEmpty() }
    val paymentHash = params.optString("payment_hash").takeIf { it.isNotEmpty() }
    if (invoice == null && paymentHash == null) {
      return errorResponse(method, "INTERNAL", "Either payment_hash or invoice must be provided")
    }
    val found = invoices.lookup(invoice, paymentHash)?.toMutableMap()
      ?: return errorResponse(method, "NOT_FOUND", "Invoice not found")
    val hash = found["payment_hash"] as? String
    if (found["status"] == "pending" && hash != null) {
      val payment = timed { syncedWallet(config).lightningPayment(hash) }
      if (payment != null && payment.status != PaymentStatus.PENDING) {
        val status = if (payment.status == PaymentStatus.COMPLETED) "completed" else "failed"
        val preimage = payment.lightning?.htlcDetails?.preimage ?: ""
        runCatching { invoices.updateStatus(hash, status, preimage) }
        found["status"] = status
        found["preimage"] = preimage
        found["settled_at"] = System.currentTimeMillis()
      }
    }
    return JSONObject().put("result_type", method).put("result", nip47Transaction(found))
  }

  private suspend fun payInvoice(
    params: JSONObject,
    event: RawEvent,
    account: NwcAccount,
    config: NwcConfig,
    ledger: NwcLedger,
    invoices: NwcInvoices,
  ): JSONObject {
    val method = "pay_invoice"
    val invoice = params.optString("invoice").takeIf { it.isNotEmpty() }
      ?: return errorResponse(method, "INTERNAL", "Invalid invoice amount")
    var wallet = connectedWallet(config)
    val details = runCatching { timed { wallet.parseInvoice(invoice) } }.getOrNull()
    val amountMsat = details?.amountMsat?.toLong() ?: 0
    if (details == null || amountMsat <= 0 || amountMsat > MAX_INVOICE_MSAT) return errorResponse(method, "INTERNAL", "Invalid invoice amount")
    val paymentHash = details.paymentHash
    // Breez rounds a sub-sat invoice up; budget and records use what is paid.
    val paidSats = (amountMsat + 999) / 1000

    // Idempotency by payment_hash: a completed attempt returns its preimage, a
    // pending one is reconciled against the wallet and never re-sent blindly.
    val existing = invoices.lookup(null, paymentHash)
    if (existing != null && existing["type"] == "OUTGOING" && existing["status"] != "failed") {
      if (existing["status"] == "completed") {
        return JSONObject().put("result_type", method)
          .put("result", JSONObject().put("preimage", existing["preimage"] as? String ?: ""))
      }
      wallet = syncedWallet(config)
      val payment = timed { wallet.lightningPayment(paymentHash) }
      if (payment?.status == PaymentStatus.COMPLETED) {
        val preimage = payment.lightning?.htlcDetails?.preimage ?: ""
        runCatching { invoices.updateStatus(paymentHash, "completed", preimage) }
        runCatching { ledger.settleBudget(paymentHash, null) }
        return JSONObject().put("result_type", method).put("result", JSONObject().put("preimage", preimage))
      }
      if (payment?.status == PaymentStatus.FAILED) {
        runCatching { invoices.updateStatus(paymentHash, "failed", "") }
        runCatching { ledger.settleBudget(paymentHash, 0) }
      } else {
        settleOpenPayments(wallet, ledger, invoices, paymentHash)
        val settled = invoices.lookup(null, paymentHash)
        if (settled?.get("status") == "completed") {
          return JSONObject().put("result_type", method)
            .put("result", JSONObject().put("preimage", settled["preimage"] as? String ?: ""))
        }
        if (settled?.get("status") != "failed") return errorResponse(method, "INTERNAL", "Payment already in progress")
      }
    }

    val ready = readyToPay(config, invoice, paidSats)
    wallet = ready.first
    val (_, prepared, feeSats) = ready
    val reservedMsat = (paidSats + feeSats) * 1000

    // Reserve the worst case (atomically against JS, see NwcLedger.reserveSpend)
    // and drop the pending marker BEFORE sending, so an interrupted run can
    // neither pay twice nor under-count the budget.
    if (remainingMs < 5_000) throw NwcHandOff("no time left to pay")
    val now = System.currentTimeMillis()
    fun reserve() = ledger.reserveSpend(
      account.publicKey, reservedMsat, account.budgetLimitMsat, account.totalSent * 1000,
      account.lastRotated ?: now, now,
    ) { isWithinBudgetWindow(account.budgetOption, it) }
    // Over the limit: first give back what unfinished payments still hold.
    val windowStart = reserve()
      ?: (if (settleOpenPayments(wallet, ledger, invoices)) reserve() else null)
      ?: return errorResponse(method, "QUOTA_EXCEEDED", "The wallet has exceeded its spending quota.")
    // The lookup above only filters. The JS handler pays from the main process,
    // so a marker can appear after it; only the attempt that takes the
    // payment_hash here may send.
    val claimed = try {
      invoices.claimPayment(paymentHash, invoice, paidSats)
    } catch (e: Exception) {
      runCatching { ledger.adjustSpend(account.publicKey, windowStart, -reservedMsat) }
      throw e
    }
    if (!claimed) {
      runCatching { ledger.adjustSpend(account.publicKey, windowStart, -reservedMsat) }
      return errorResponse(method, "INTERNAL", "Payment already in progress")
    }
    // Without this the payment is still safe; its budget just cannot be settled later.
    runCatching { ledger.holdBudget(paymentHash, invoice, account.publicKey, windowStart, reservedMsat, now) }
      .onFailure { Log.w(NWC_TAG, "could not record budget hold", it) }
    sending = true

    var neverLeft = false
    val payment: Payment? = try {
      // Clients wait about a minute; answering "pending" early reads as a failure.
      wallet.send(prepared, max(1, min(30, (remainingMs / 1000 - 4).toInt())))
    } catch (e: Exception) {
      neverLeft = isRejectedBeforeSend(e)
      runCatching { wallet.lightningPayment(paymentHash) }.getOrNull()
    }

    // Unknown outcome (transport error, no local record): the SDK may still
    // complete the send on a later sync, so keep the reservation and the
    // pending marker. Fail closed on the budget.
    if (payment == null && !neverLeft) return errorResponse(method, "INTERNAL", "Payment status unknown")
    if (payment == null || payment.status == PaymentStatus.FAILED) {
      // Never left (or definitively failed): release the reservation.
      runCatching { ledger.settleBudget(paymentHash, 0) }
      runCatching { invoices.updateStatus(paymentHash, "failed", "") }
      return errorResponse(method, "INTERNAL", "Unable to send payment")
    }

    val actualFeeMsat = payment.feeSats * 1000
    val preimage = payment.lightning?.htlcDetails?.preimage ?: ""
    val status = if (payment.status == PaymentStatus.COMPLETED) "completed" else "pending"
    runCatching { invoices.updateStatus(paymentHash, status, preimage, payment.feeSats) }
    // Only a completed payment is a success. A pending one keeps its marker and
    // reservation; a retry or lookup_invoice resolves it later.
    if (status != "completed") return errorResponse(method, "INTERNAL", "Payment pending")
    runCatching { ledger.settleBudget(paymentHash, paidSats * 1000 + actualFeeMsat) }

    val createdAt = details.timestamp.toLong()
    // "notification" is stripped and published after the response (see process).
    val notification = JSONObject().put("notification_type", "payment_sent").put(
      "notification",
      JSONObject()
        .put("type", "outgoing").put("state", if (status == "completed") "settled" else status)
        .put("invoice", invoice).put("description", details.description ?: JSONObject.NULL)
        .put("description_hash", details.descriptionHash ?: JSONObject.NULL).put("preimage", preimage)
        .put("payment_hash", paymentHash).put("amount", amountMsat).put("fees_paid", actualFeeMsat)
        .put("created_at", createdAt).put("expires_at", createdAt + details.expiry.toLong())
        .put("settled_at", nowSeconds()).put("metadata", JSONObject()),
    )
    return JSONObject().put("result_type", method).put("result", JSONObject().put("preimage", preimage))
      .put("notification", notification)
  }

  // Same as settleOpenPayments in backgroundNofifications.js: asks the operators
  // what became of payments that ended without a clear outcome, so they stop
  // holding budget and blocking their invoice. Returns whether there were any.
  private suspend fun settleOpenPayments(
    wallet: NwcWallet, ledger: NwcLedger, invoices: NwcInvoices, only: String? = null,
  ): Boolean {
    val holds = runCatching { ledger.openHolds(System.currentTimeMillis()) }.getOrDefault(emptyList())
      .filter { only == null || it.first == only }
    for ((hash, invoice, ageMs) in holds) {
      try {
        val sent = withTimeout(max(1, min(3_000, remainingMs - 10_000))) { wallet.sendStatus(invoice) }
        if (sent.status == PaymentStatus.PENDING || (sent.status == null && ageMs < UNSENT_AFTER_MS)) continue
        val paid = sent.status == PaymentStatus.COMPLETED
        invoices.updateStatus(hash, if (paid) "completed" else "failed", sent.preimage ?: "")
        ledger.settleBudget(hash, if (paid) null else 0)
      } catch (e: Exception) {
        Log.w(NWC_TAG, "could not settle an open payment: $e")
        break
      }
    }
    return holds.isNotEmpty()
  }

  private suspend fun listTransactions(params: JSONObject, config: NwcConfig): JSONObject {
    val method = "list_transactions"
    var limit = integer(params.opt("limit")) ?: 20
    var offset = integer(params.opt("offset")) ?: 0
    if (limit <= 0) limit = 20
    if (offset < 0) offset = 0
    limit = min(limit, MAX_TRANSACTION_LIMIT)
    if (offset > MAX_TRANSACTION_OFFSET) {
      return JSONObject().put("result_type", method).put("result", JSONObject().put("transactions", JSONArray()))
    }
    val from = integer(params.opt("from"))?.let { max(0, it) }
    val until = integer(params.opt("until"))?.let { max(0, it) }
    val type = when (params.optString("type")) {
      "incoming" -> PaymentType.RECEIVE
      "outgoing" -> PaymentType.SEND
      else -> null
    }

    val wallet = syncedWallet(config)
    val pageSize = (limit * 2).toInt()
    val collected = mutableListOf<Payment>()
    var page = 0
    while (collected.size < offset + limit) {
      val batch = timed { wallet.payments(page, pageSize, from, until, type) }
      // Spark-to-Spark and token transfers are not NWC transactions.
      collected += batch.filter { it.method != PaymentMethod.SPARK && it.method != PaymentMethod.TOKEN }
      if (batch.size < pageSize) break
      page += pageSize
    }

    val transactions = JSONArray()
    collected.drop(offset.toInt()).take(limit.toInt()).forEach { payment ->
      val lightning = payment.lightning
      transactions.put(
        JSONObject()
          .put("type", if (payment.paymentType == PaymentType.RECEIVE) "incoming" else "outgoing")
          .put("state", when (payment.status) {
            PaymentStatus.COMPLETED -> "settled"
            PaymentStatus.FAILED -> "failed"
            else -> "pending"
          })
          .put("invoice", lightning?.invoice ?: JSONObject.NULL)
          .put("description", lightning?.description ?: JSONObject.NULL)
          .put("description_hash", JSONObject.NULL)
          .put("preimage", lightning?.htlcDetails?.preimage ?: "")
          .put("payment_hash", lightning?.htlcDetails?.paymentHash ?: "")
          .put("amount", payment.amountSats * 1000)
          .put("fees_paid", payment.feeSats * 1000)
          .put("created_at", payment.timestamp.toLong())
          .put("settled_at", if (payment.status == PaymentStatus.COMPLETED) payment.timestamp.toLong() else JSONObject.NULL)
          .put("metadata", JSONObject()),
      )
    }
    return JSONObject().put("result_type", method).put("result", JSONObject().put("transactions", transactions))
  }

  // MARK: responses

  // false = the relay does not have the response yet, but it is stored for a
  // later republish. It is stored before the first attempt, so a killed process
  // leads to a republish too, never to running the request again.
  private fun respond(
    response: JSONObject, event: RawEvent, account: NwcAccount, ledger: NwcLedger, nip44: Boolean, relay: String,
  ): Boolean {
    return try {
      val client = event.clientPubKey.hexToBytes() ?: ByteArray(0)
      val content = if (nip44) {
        NwcCrypto.nip44Encrypt(response.toString(), NwcCrypto.conversationKey(account.privateKey, client))
      } else {
        NwcCrypto.nip04Encrypt(response.toString(), account.privateKey, client)
      }
      val signed = signedEvent(23195, listOf(listOf("p", event.clientPubKey), listOf("e", event.id)), content, account.privateKey)
      val saved = ledger.saveResponse(event.id, event.payload(signed))
      publish(signed, relay) || !saved
    } catch (e: Exception) {
      Log.e(NWC_TAG, "could not build response", e)
      true
    }
  }

  private fun publishNotification(payload: JSONObject, account: NwcAccount, config: NwcConfig, client: String) {
    val clientKey = client.hexToBytes() ?: return
    val tags = listOf(listOf("p", client))
    runCatching {
      val legacy = NwcCrypto.nip04Encrypt(payload.toString(), account.privateKey, clientKey)
      publish(signedEvent(23196, tags, legacy, account.privateKey), config.relayUrl)
    }
    runCatching {
      val key = NwcCrypto.conversationKey(account.privateKey, clientKey)
      publish(signedEvent(23197, tags, NwcCrypto.nip44Encrypt(payload.toString(), key), account.privateKey), config.relayUrl)
    }
  }

  private fun signedEvent(kind: Int, tags: List<List<String>>, content: String, secret: ByteArray): JSONObject {
    val pubkey = NwcCrypto.publicKey(secret).toHex()
    val createdAt = nowSeconds()
    val id = NwcCrypto.eventId(pubkey, createdAt, kind, tags, content)
    return JSONObject()
      .put("id", id.toHex()).put("pubkey", pubkey).put("created_at", createdAt).put("kind", kind)
      .put("tags", JSONArray(tags.map { JSONArray(it) })).put("content", content)
      .put("sig", NwcCrypto.sign(id, secret).toHex())
  }

  // Opens the pooled connection publish() will use, so a response does not wait
  // for DNS, TCP and TLS. Sends nothing; the endpoint only accepts POST.
  private fun preconnect() {
    runCatching {
      val connection = URL(PUBLISH_URL).openConnection() as HttpURLConnection
      connection.requestMethod = "HEAD"
      connection.connectTimeout = 5_000
      connection.readTimeout = 5_000
      connection.responseCode
      (connection.errorStream ?: connection.inputStream)?.use { it.readBytes() }
    }
  }

  // Same transport as app/functions/nwc/publishResponse.js. Retried while there
  // is time. Returns whether the relay accepted the event.
  private fun publish(event: JSONObject, relay: String): Boolean {
    val body = JSONObject().put("relayUrl", relay).put("event", event).toString().toByteArray()
    // Up to 12 s in all, so one response cannot use up the time of the others.
    val giveUp = min(hardDeadlineMs, SystemClock.elapsedRealtime() + 12_000)
    repeat(4) { attempt ->
      // The endpoint may only be down for a moment. Same signed event each time,
      // so the client cannot see two answers.
      if (attempt > 0) Thread.sleep(500L shl (attempt - 1))
      val timeout = min(6_000L, giveUp - SystemClock.elapsedRealtime())
      if (timeout < 1_000) return false
      try {
        val connection = URL(PUBLISH_URL).openConnection() as HttpURLConnection
        connection.requestMethod = "POST"
        connection.connectTimeout = timeout.toInt()
        connection.readTimeout = timeout.toInt()
        connection.doOutput = true
        connection.setRequestProperty("Content-Type", "application/json")
        connection.outputStream.use { it.write(body) }
        val status = connection.responseCode
        // Drained and closed, not disconnected: the next publish (within a warm
        // burst, almost every one) then skips the TCP + TLS handshake.
        (if (status < 400) connection.inputStream else connection.errorStream)?.use { it.readBytes() }
        if (status in 200..299) return true
        Log.w(NWC_TAG, "publish attempt ${attempt + 1} failed: HTTP $status")
      } catch (e: Exception) {
        Log.w(NWC_TAG, "publish attempt ${attempt + 1} failed: $e")
      }
    }
    return false
  }

  // MARK: helpers

  private fun parseEvents(body: String?): List<JSONObject> {
    if (body.isNullOrEmpty()) return emptyList()
    val events = runCatching { JSONObject(body).optJSONArray("events") }.getOrNull() ?: return emptyList()
    return (0 until events.length()).mapNotNull { events.optJSONObject(it) }
  }

  // Structure + freshness, as validateEventStructureAndFreshness in JS.
  private fun validate(json: JSONObject): RawEvent? {
    val id = json.opt("id") as? String ?: return null
    if (json.opt("pubkey") !is String) return null
    val clientPubKey = json.opt("clientPubKey") as? String ?: return null
    val createdAt = (json.opt("created_at") as? Number)?.toLong() ?: return null
    val content = json.opt("content") as? String ?: return null
    val sig = json.opt("sig") as? String ?: return null
    val kind = (json.opt("kind") as? Number)?.toInt() ?: return null
    val tagsJson = json.opt("tags") as? JSONArray ?: return null
    val tags = (0 until tagsJson.length()).map { i ->
      val tag = tagsJson.optJSONArray(i) ?: return null
      (0 until tag.length()).map { tag.opt(it) as? String ?: return null }
    }
    if (kind != 23194) return null
    val now = nowSeconds()
    if (abs(createdAt - now) > MAX_EVENT_AGE_SECONDS) return null
    val expiration = tags.firstOrNull { it.firstOrNull() == "expiration" }?.getOrNull(1)?.toLongOrNull()
    if (expiration != null && expiration <= now) return null
    return RawEvent(json, id, clientPubKey, createdAt, kind, tags, content, sig)
  }

  // The backend forwards the client's event with `pubkey` set to the wallet;
  // the signer is clientPubKey (same substitution as the JS verifyEvent call).
  private fun verifySignature(event: RawEvent): Boolean {
    val id = NwcCrypto.eventId(event.clientPubKey, event.createdAt, event.kind, event.tags, event.content)
    val sig = event.sig.hexToBytes() ?: return false
    val pubkey = event.clientPubKey.hexToBytes() ?: return false
    return id.toHex() == event.id && NwcCrypto.verify(sig, id, pubkey)
  }

  private fun supportedMethods(permissions: Map<String, Boolean>) = buildList {
    if (permissions["receivePayments"] == true) add("make_invoice")
    if (permissions["sendPayments"] == true) add("pay_invoice")
    if (permissions["getBalance"] == true) add("get_balance")
    if (permissions["transactionHistory"] == true) add("list_transactions")
    if (permissions["lookupInvoice"] == true) add("lookup_invoice")
    add("get_info")
  }

  // getSupportedNotifications in app/functions/nwc/index.js.
  private fun supportedNotifications(permissions: Map<String, Boolean>) = buildList {
    if (permissions["sendPayments"] == true) add("payment_sent")
  }

  // isWithinNWCBalanceTimeFrame in app/functions/nwc/index.js.
  private fun isWithinBudgetWindow(option: String?, windowStart: Long): Boolean {
    val elapsed = System.currentTimeMillis() - windowStart
    val day = 24L * 60 * 60 * 1000
    return when (option?.lowercase()) {
      "daily" -> elapsed < day
      "weekly" -> elapsed < 7 * day
      "monthly" -> elapsed < 30 * day
      "yearly" -> elapsed < 365 * day
      else -> true
    }
  }

  // Errors the SDK raises before any funds can move.
  private fun isRejectedBeforeSend(e: Exception): Boolean =
    e is SdkException.InsufficientFunds || e is SdkException.InvalidInput || e is SdkException.InvalidUuid ||
      // How Breez really reports a balance that is too low (breezErrors.js).
      (e is SdkException.SparkException && e.v1 == "Tree service error: insufficient funds")

  // Integers or numeric strings (clients send both); fractional numbers rejected.
  private fun integer(value: Any?): Long? = when (value) {
    is Int, is Long -> (value as Number).toLong()
    is Number -> value.toDouble().takeIf { it == Math.floor(it) && it.isFinite() }?.toLong()
    is String -> value.toDoubleOrNull()?.takeIf { it.isFinite() }?.let { Math.floor(it).toLong() }
    else -> null
  }

  // toNip47Transaction in backgroundNofifications.js.
  private fun nip47Transaction(row: Map<String, Any?>): JSONObject {
    fun seconds(key: String): Any = (row[key] as? Long)?.div(1000) ?: JSONObject.NULL
    val status = row["status"] as? String ?: "pending"
    return JSONObject()
      .put("type", (row["type"] as? String)?.lowercase() ?: JSONObject.NULL)
      .put("state", if (status == "completed") "settled" else status)
      .put("invoice", row["invoice"] as? String ?: "")
      .put("description", (row["description"] as? String)?.takeIf { it.isNotEmpty() } ?: JSONObject.NULL)
      .put("description_hash", JSONObject.NULL)
      .put("preimage", row["preimage"] as? String ?: "")
      .put("payment_hash", row["payment_hash"] as? String ?: "")
      .put("amount", ((row["amount"] as? Long) ?: 0) * 1000)
      .put("fees_paid", ((row["fee"] as? Long) ?: 0) * 1000)
      .put("created_at", seconds("created_at"))
      .put("expires_at", seconds("expires_at"))
      .put("settled_at", seconds("settled_at"))
      .put("metadata", JSONObject())
  }
}
