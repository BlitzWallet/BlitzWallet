# Add project specific ProGuard rules here.
# By default, the flags in this file are appended to flags specified
# in /usr/local/Cellar/android-sdk/24.3.3/tools/proguard/proguard-android.txt
# You can edit the include path and order by changing the proguardFiles
# directive in build.gradle.
#
# For more details, see
#   http://developer.android.com/guide/developing/tools/proguard.html

# Add any project specific keep options here:

# Native NWC handler (com.blitzwallet.nwc) — release builds run R8.

# Breez Spark Kotlin bindings (breez_sdk_spark:bindings-android, no consumer
# rules). The uniffi-generated code binds Rust symbols through JNA by method
# name and reads JNA Structure/Callback members reflectively.
-keep class breez_sdk_spark.** { *; }
-keep class technology.breez.spark.** { *; }
-keep class com.sun.jna.** { *; }
-keep class * implements com.sun.jna.** { *; }
-dontwarn java.awt.**

# secp256k1-kmp: Secp256k1Jvm loads fr.acinq.secp256k1.jni.NativeSecp256k1AndroidLoader
# via Class.forName(...).getMethod("load"), and the JNI library looks up its
# Java classes by name.
-keep class fr.acinq.secp256k1.** { *; }

# AGP 9's R8 no longer keeps a default constructor for a bare `-keep class X`
# rule. Library rules written that way stop protecting classes they create by
# reflection, so their constructors are restored here.
# Room 2.5.0 (pulled in by WorkManager) creates *_Impl databases with
# Class.newInstance() -> startup crash in WorkManagerInitializer without this.
-keep class * extends androidx.room.RoomDatabase { <init>(); }
# WorkManager creates the input merger by class name for every OneTimeWorkRequest
# (default OverwritingInputMerger) -> every job fails without this.
-keep class * extends androidx.work.InputMerger { <init>(); }

# react-native-keyboard-controller reflects on RN classes:
# Class.forName("...ReactNestedScrollView", false, loader) isn't rewritten by R8,
# and JSPointerDispatcher.handleMotionEvent is looked up by name (OverKeyboardView touches).
-keepnames class com.facebook.react.views.scroll.ReactNestedScrollView
-keepclassmembers class com.facebook.react.views.scroll.ReactNestedScrollView {
  public boolean getScrollEnabled();
}
-keepclassmembers class com.facebook.react.uimanager.JSPointerDispatcher {
  public void handleMotionEvent(...);
}

# react-native-device-info reaches these through Class.forName + getMethod by
# name (getInstallReferrer, hasGms). R8 renames the class string but not the methods.
-keep class com.android.installreferrer.api.** { *; }
-keepnames class com.google.android.gms.common.GoogleApiAvailability {
  public static ** getInstance();
  public int isGooglePlayServicesAvailable(android.content.Context);
}

# expo-sqlite's SQLAction crosses to JS (database change events) without
# implementing Enumerable; Expo reads its `value` field by reflection.
-keep enum expo.modules.sqlite.SQLAction { *; }
