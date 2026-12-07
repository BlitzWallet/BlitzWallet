package com.blitzwallet
import android.content.res.Configuration
import expo.modules.ApplicationLifecycleDispatcher
import expo.modules.ExpoReactHostFactory

import android.app.Application
import com.facebook.react.PackageList
import com.facebook.react.ReactApplication
import com.facebook.react.ReactHost
import com.facebook.react.ReactNativeApplicationEntryPoint.loadReactNative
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
    loadReactNative(this)
    ApplicationLifecycleDispatcher.onApplicationCreate(this)
  }

  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    ApplicationLifecycleDispatcher.onConfigurationChanged(this, newConfig)
  }
}
