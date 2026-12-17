package com.blitzwallet
import android.content.res.Configuration
import expo.modules.ApplicationLifecycleDispatcher
import expo.modules.ExpoReactHostFactory

import android.app.Application
import com.facebook.react.PackageList
import com.facebook.react.ReactApplication
import com.facebook.react.ReactHost
import com.facebook.react.ReactNativeApplicationEntryPoint.loadReactNative
import com.facebook.react.modules.network.OkHttpClientProvider
import java.util.concurrent.TimeUnit
import android.os.Process
import android.util.Log
import com.blitzwallet.deeplink.DeepLinkIntentModulePackage
import com.blitzwallet.nwc.NWC_TAG
import com.google.firebase.FirebaseApp
import kotlin.system.exitProcess

class MainApplication : Application(), ReactApplication {

  override val reactHost: ReactHost by lazy {
    ExpoReactHostFactory.getDefaultReactHost(
      context = applicationContext,
      packageList =
        PackageList(this).packages.apply {
          // Packages that cannot be autolinked yet can be added manually here, for example:
          // add(MyReactNativePackage())
          add(DeepLinkIntentModulePackage())
        },
      jsMainModulePath = "index",
    )
  }

  override fun onCreate() {
    super.onCreate()
    // The native NWC handler process (nwc/NwcNativeService) never runs React Native.
    // FirebaseInitProvider only runs in the main process; without this, Java
    // crashes in :nwc never reach Crashlytics.
    if (getProcessName().endsWith(":nwc")) {
      // Set before Firebase: Crashlytics wraps this handler, records the crash,
      // then calls it. Exiting here instead of through Android's handler skips
      // the "keeps stopping" dialog a repeat crash would show for the whole app.
      // Native crashes (signals) still go through the system and aren't reported
      // (crashlytics-ndk is excluded in app/build.gradle).
      Thread.setDefaultUncaughtExceptionHandler { _, e ->
        Log.e(NWC_TAG, ":nwc crashed", e)
        Process.killProcess(Process.myPid())
        exitProcess(10)
      }
      FirebaseApp.initializeApp(this)
      return
    }
    // RN's default fetch client has no timeouts and no HTTP/2 pings. Home routers
    // silently drop idle NAT/firewall state, so the next burst of requests is
    // written into a dead pooled connection and hangs with no error for OkHttp
    // to retry. Pings keep that state alive, and they are the only thing that
    // evicts a dead h2 connection: a JS abort cancels the stream but OkHttp
    // keeps the connection pooled (RealConnection.trackFailure). 15s pings
    // evict within 15-30s, inside blitzProxyFetch's 3 x 15s retry window.
    // Connect timeout is per address, 5s leaves room inside one 15s JS attempt
    // to fall back from a stalled IPv6 address to the next record.
    // Read/write stay unbounded: slow server calls and streams must not be cut.
    // Also applies to JS WebSockets (RFC 6455 servers must answer pings).
    OkHttpClientProvider.setOkHttpClientFactory {
      OkHttpClientProvider.createClientBuilder(applicationContext)
        .connectTimeout(5, TimeUnit.SECONDS)
        .pingInterval(15, TimeUnit.SECONDS)
        .eventListenerFactory(proxyDiagnosticsFactory)
        .build()
    }
    loadReactNative(this)
    ApplicationLifecycleDispatcher.onApplicationCreate(this)
  }

  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    ApplicationLifecycleDispatcher.onConfigurationChanged(this, newConfig)
  }
}
