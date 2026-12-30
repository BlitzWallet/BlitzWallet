package com.blitzwallet.nwc

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.os.IBinder
import android.os.PersistableBundle
import android.os.PowerManager
import android.os.SystemClock
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import com.blitzwallet.R
import com.google.firebase.messaging.RemoteMessage
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

// Runs NWC pushes natively in the ":nwc" process: no React Native, no JS
// bundle. Started by NwcMessagingReceiver with the FCM message extras.
class NwcNativeService : Service() {
  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val extras = intent?.extras
    if (extras == null) {
      stopSelf(startId)
      return START_NOT_STICKY
    }
    scope.launch {
      NwcPush.run(this@NwcNativeService, extras.getString("body"), extras)
      // Keep the open wallet for the client's next push, without a wake lock.
      // stopSelf only stops for the latest start, so every push restarts the
      // wait. The OS may stop an idle background service sooner; same path.
      if (NwcPush.hasOpenWallet()) delay(NwcWarmWallet.LINGER_MS)
      stopSelf(startId)
    }
    return START_NOT_STICKY
  }

  override fun onDestroy() {
    super.onDestroy()
    // Under the lock: a push still running finishes first, and one that arrives
    // now opens its own wallet afterwards.
    scope.launch { NwcPush.closeWallet() }
    Log.i(NWC_TAG, "native service stopped")
  }
}

// Android only lets the service above start for pushes FCM delivered as high
// priority, and FCM downgrades them at will (app standby bucket, pushes that
// showed nothing). A job may always run: this handles the rest, in the same
// process, instead of losing the request.
class NwcJobService : JobService() {
  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

  override fun onStartJob(params: JobParameters): Boolean {
    scope.launch {
      NwcPush.run(this@NwcJobService, params.extras.getString("body"), null)
      NwcPush.closeWallet()
      jobFinished(params, false)
    }
    return true
  }

  // Out of time: the ledger lease hands an unfinished request to the JS handler.
  override fun onStopJob(params: JobParameters) = false

  companion object {
    fun schedule(context: Context, body: String): Boolean {
      val scheduler = context.getSystemService(JobScheduler::class.java)
      // Both receivers get the push, and scheduling a job again would stop it.
      if (scheduler.getPendingJob(body.hashCode()) != null) return true
      fun job(expedited: Boolean) = JobInfo.Builder(body.hashCode(), ComponentName(context, NwcJobService::class.java))
        .setExtras(PersistableBundle().apply { putString("body", body) })
        .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
        .apply { if (expedited && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) setExpedited(true) }
        .build()
      // Refused when out of expedited quota: a regular job may still be in time.
      return scheduler.schedule(job(true)) == JobScheduler.RESULT_SUCCESS ||
        scheduler.schedule(job(false)) == JobScheduler.RESULT_SUCCESS
    }
  }
}

// Handling one push, for both services above.
internal object NwcPush {
  suspend fun run(context: Context, body: String?, extras: Bundle?) {
    val received = SystemClock.elapsedRealtime()
    val wakeLock = (context.getSystemService(Context.POWER_SERVICE) as PowerManager)
      .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "blitz:nwc")
      .apply { acquire(60_000) }
    try {
      val outcome = serial.withLock {
        Log.i(NWC_TAG, "push queued for ${SystemClock.elapsedRealtime() - received} ms")
        NwcHandler(context, received + 40_000, received + 50_000, warmWallet).handle(body)
      }
      when {
        outcome.handedOff -> fallBackToJs(context, extras, outcome.strings)
        outcome.notifyMethod != null -> notifyHandled(context, outcome)
      }
    } catch (e: Throwable) {
      // Throwable, not Exception: a native library that fails to load throws an
      // Error, and the JS path must still get the push.
      Log.e(NWC_TAG, "native handler crashed", e)
      fallBackToJs(context, extras, emptyMap())
    } finally {
      if (wakeLock.isHeld) wakeLock.release()
    }
  }

  suspend fun hasOpenWallet() = serial.withLock { warmWallet.isOpen }

  suspend fun closeWallet() = serial.withLock { warmWallet.close() }

  // The existing JS handler, exactly as RNFirebase would have started it. It
  // re-verifies the push and only processes events whose ledger status lets it
  // (the ones handed off here). If Android no longer lets us start it, the user
  // is asked to open the app, which drains the handoff queue.
  private fun fallBackToJs(context: Context, extras: Bundle?, strings: Map<String, String>) {
    try {
      // A job cannot start other services, so it has no push to pass on.
      checkNotNull(extras) { "not started from a push" }
      val headless = Intent().setComponent(
        ComponentName(context.packageName, "io.invertase.firebase.messaging.ReactNativeFirebaseMessagingHeadlessService"),
      ).putExtra("message", RemoteMessage(extras))
      context.startService(headless)
      Log.i(NWC_TAG, "handed off to JS headless task")
    } catch (e: Exception) {
      Log.w(NWC_TAG, "JS headless start refused, asking user to open the app", e)
      notify(context, strings["title"], strings["openApp"] ?: "Open Blitz to finish this request")
    }
  }

  // Reads collapse into one silent notification per connection; payments,
  // invoices and a failed count post their own, with sound.
  private fun notifyHandled(context: Context, outcome: NwcOutcome) {
    val method = outcome.notifyMethod ?: return
    val account = outcome.notifyAccount
    val count = if (account != null && method in READ_METHODS) {
      runCatching {
        NwcLedger(context).use { it.countRecentReads(account, System.currentTimeMillis()) }
      }.getOrDefault(0)
    } else {
      0
    }
    val burst = outcome.strings["readBurst"]?.takeIf { count > 1 }?.replace("{{count}}", count.toString())
    notify(
      context,
      outcome.strings["title"],
      burst ?: outcome.strings[method],
      silent = count > 0,
      stableKey = account.takeIf { count > 0 },
    )
  }

  private fun notify(context: Context, title: String?, body: String?, silent: Boolean = false, stableKey: String? = null) {
    val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    // CHANNEL is the same one the app registers for its notifications.
    val channel = if (silent) SILENT_CHANNEL else CHANNEL
    if (manager.getNotificationChannel(channel) == null) {
      val importance = if (silent) NotificationManager.IMPORTANCE_LOW else NotificationManager.IMPORTANCE_HIGH
      manager.createNotificationChannel(NotificationChannel(channel, channel, importance))
    }
    val launch = context.packageManager.getLaunchIntentForPackage(context.packageName)
    val notification = NotificationCompat.Builder(context, channel)
      .setSilent(silent)
      .setSmallIcon(R.mipmap.ic_stat_transparenticon)
      .setColor(ContextCompat.getColor(context, R.color.notification_icon_color))
      .setContentTitle(title ?: "Nostr Connect")
      .setContentText(body ?: "")
      .setAutoCancel(true)
      .apply {
        if (launch != null) {
          setContentIntent(
            android.app.PendingIntent.getActivity(
              context, 0, launch, android.app.PendingIntent.FLAG_IMMUTABLE,
            ),
          )
        }
      }
      .build()
    val id = stableKey?.hashCode() ?: (System.currentTimeMillis() % Int.MAX_VALUE).toInt()
    runCatching { manager.notify(id, notification) }
  }

  private const val CHANNEL = "blitzWalletNotifications"
  private const val SILENT_CHANNEL = "blitzWalletNwcSilent"
  private val READ_METHODS = setOf("get_info", "get_balance", "list_transactions", "lookup_invoice")

  // One push at a time: pushes share one Breez storage directory and ledger.
  private val serial = Mutex()
  private val warmWallet = NwcWarmWallet()
}
