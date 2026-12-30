package com.blitzwallet.nwc

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.util.Log
import io.invertase.firebase.common.SharedUtils
import io.invertase.firebase.messaging.ReactNativeFirebaseMessagingReceiver
import org.json.JSONObject

// Replaces RNFirebase's FCM receiver (see AndroidManifest). NWC pushes that
// arrive while the app is not in the foreground go to the native handler in the
// ":nwc" process instead of booting React Native in a headless task. Everything
// else, and anything the native service cannot start for, keeps the RNFirebase
// path unchanged.
class NwcMessagingReceiver : ReactNativeFirebaseMessagingReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (!startNative(context, intent)) super.onReceive(context, intent)
  }
}

// Gets the same push first, inside ":nwc". A push to a closed app otherwise
// starts the main process, and React Native's libraries with it, only to run the
// receiver above, which then has to start ":nwc" as well. That receiver still
// runs afterwards and is the safety net; the ledger drops the second copy.
class NwcEarlyReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    startNative(context, intent)
  }
}

// Whether the push is an NWC request that the native handler now has.
private fun startNative(context: Context, intent: Intent): Boolean {
  val extras = intent.extras
  val body = extras?.getString("body") ?: return false
  if (!isNwcRequest(body) || SharedUtils.isAppInForeground(context)) return false
  // "normal" where "high" was sent = FCM downgraded it.
  Log.i(
    NWC_TAG,
    "NWC push: sent ${extras.getString("google.original_priority")}, delivered ${extras.getString("google.delivered_priority")}",
  )
  try {
    context.startService(Intent(context, NwcNativeService::class.java).putExtras(extras))
    Log.i(NWC_TAG, "NWC push routed to native handler")
    return true
  } catch (e: RuntimeException) {
    // IllegalStateException: background start refused. SecurityException
    // "process is bad": the OS refused to launch ":nwc" (an OEM process
    // start block, e.g. MIUI autostart; stock Android can't hit this here).
    // RNFirebase's own headless start is refused for the same reason, so
    // without the job the request would be lost.
    Log.w(NWC_TAG, "native handler start refused, scheduling a job: $e")
    if (runCatching { NwcJobService.schedule(context, body) }.getOrDefault(false)) return true
    Log.w(NWC_TAG, "job refused, using JS path")
    return false
  }
}

private fun isNwcRequest(body: String) =
  runCatching { JSONObject(body).has("events") }.getOrDefault(false)
