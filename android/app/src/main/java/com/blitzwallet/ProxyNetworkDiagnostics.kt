package com.blitzwallet

import android.os.SystemClock
import com.google.firebase.crashlytics.FirebaseCrashlytics
import java.io.IOException
import java.net.Inet6Address
import java.net.InetSocketAddress
import java.net.Proxy
import java.util.concurrent.atomic.AtomicInteger
import okhttp3.Call
import okhttp3.Connection
import okhttp3.EventListener

// Records WHERE a failed call to the Blitz proxy stalled, so field reports can
// tell the two candidate causes apart:
//  - reused=true, stage after connectionAcquired: dead pooled connection
//    (silently dropped NAT/firewall state) -> pings/retries are the fix.
//  - reused=false, stage=connectStart, ip=v6: stalled IPv6 route -> needs
//    IPv4 fallback.
// Failed calls only, reported as Crashlytics non-fatals. Logs no user IP, no
// query string, and only the first two path segments (later ones can hold
// usernames).
private const val PROXY_HOST = "proxy.blitz-wallet.com"
private const val MAX_REPORTS_PER_PROCESS = 20 // an outage must not flood Crashlytics

private val reportsSent = AtomicInteger(0)

class ProxyFailure(message: String) : IOException(message)

val proxyDiagnosticsFactory = EventListener.Factory { call ->
  if (call.request().url.host == PROXY_HOST) ProxyCallListener() else EventListener.NONE
}

private class ProxyCallListener : EventListener() {
  private val startMs = SystemClock.elapsedRealtime()
  private var stage = "callStart"
  private var connected = false // true once this call opened its own socket
  private var reused = false
  private var ipFamily = "?"
  private var protocol = "?"

  override fun dnsStart(call: Call, domainName: String) { stage = "dnsStart" }

  override fun connectStart(call: Call, inetSocketAddress: InetSocketAddress, proxy: Proxy) {
    stage = "connectStart"
    connected = true
    ipFamily = if (inetSocketAddress.address is Inet6Address) "v6" else "v4"
  }

  override fun secureConnectStart(call: Call) { stage = "secureConnectStart" }

  override fun connectionAcquired(call: Call, connection: Connection) {
    stage = "connectionAcquired"
    reused = !connected
    ipFamily = if (connection.route().socketAddress.address is Inet6Address) "v6" else "v4"
    protocol = connection.protocol().toString()
  }

  override fun requestHeadersStart(call: Call) { stage = "requestHeadersStart" }

  override fun requestBodyStart(call: Call) { stage = "requestBodyStart" }

  override fun responseHeadersStart(call: Call) { stage = "responseHeadersStart" }

  override fun responseBodyStart(call: Call) { stage = "responseBodyStart" }

  override fun callFailed(call: Call, ioe: IOException) {
    if (reportsSent.incrementAndGet() > MAX_REPORTS_PER_PROCESS) return
    val path = call.request().url.pathSegments.take(2).joinToString("/", prefix = "/")
    val message =
      "proxy call failed stage=$stage reused=$reused ip=$ipFamily proto=$protocol " +
        "elapsedMs=${SystemClock.elapsedRealtime() - startMs} canceled=${call.isCanceled()} " +
        "path=$path error=${ioe.javaClass.simpleName}: ${ioe.message}"
    val crashlytics = FirebaseCrashlytics.getInstance()
    crashlytics.log(message)
    crashlytics.recordException(ProxyFailure(message))
  }
}
