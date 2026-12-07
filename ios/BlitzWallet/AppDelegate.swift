internal import Expo
import React
import ReactAppDependencyProvider
import Firebase

@main
class AppDelegate: ExpoAppDelegate, ExpoReactNativeFactoryProvider {
  var window: UIWindow?
  
  var reactNativeDelegate: ReactNativeDelegate?
  var reactNativeFactory: RCTReactNativeFactory?

  // ExpoAppSceneDelegate starts this module (matches index.js and Android's getMainComponentName).
  var reactNativeFactoryModuleName: String { "BlitzWallet" }
  
  override func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    // Add me --- \/
    FirebaseApp.configure()
    // Add me --- /\
    let delegate = ReactNativeDelegate()
    let factory = ExpoReactNativeFactory(delegate: delegate)
    delegate.dependencyProvider = RCTAppDependencyProvider()
    
    reactNativeDelegate = delegate
    reactNativeFactory = factory
    
    // The window and React Native are started in SceneDelegate (iOS 27 requires the UIScene lifecycle).

    // A silent push that relaunches a terminated app connects no scene, so start React Native
    // in an offscreen window here so BACKGROUND-NOTIFICATION-TASK can run. SceneDelegate adopts
    // this root view controller if the user opens the app. applicationState can't be used as the
    // gate: under scenes it reads .background here even for normal launches.
    if launchOptions?[.remoteNotification] != nil {
      let window = UIWindow(frame: UIScreen.main.bounds)
      self.window = window
      factory.startReactNative(
        withModuleName: "BlitzWallet",
        in: window,
        launchOptions: launchOptions
      )
    }

    return super.application(application, didFinishLaunchingWithOptions: launchOptions)
  }
}

// ExpoAppSceneDelegate (SDK 58) creates the window, starts React Native with launch options
// rebuilt from the connection options (so Linking.getInitialURL() works on cold start), and
// forwards scene life-cycle, URL and user-activity events to Expo's app delegate subscribers
// and RCTLinkingManager.
class SceneDelegate: ExpoAppSceneDelegate {
  override func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
    // iOS can disconnect a background scene while the process (and React Native) stays alive, and
    // a silent-push launch starts React Native offscreen before any scene exists. In both cases
    // reuse the running app and deliver any link as a normal 'url' event, because launchOptions
    // are only read when React Native first starts.
    guard let windowScene = scene as? UIWindowScene,
          let appDelegate = UIApplication.shared.delegate as? AppDelegate,
          let rootViewController = appDelegate.window?.rootViewController else {
      super.scene(scene, willConnectTo: session, options: connectionOptions)
      return
    }

    let window = UIWindow(windowScene: windowScene)
    self.window = window
    appDelegate.window?.rootViewController = nil
    window.rootViewController = rootViewController
    window.makeKeyAndVisible()
    appDelegate.window = window
    self.scene(scene, openURLContexts: connectionOptions.urlContexts)
    if let activity = connectionOptions.userActivities.first(where: { $0.activityType == NSUserActivityTypeBrowsingWeb }) {
      self.scene(scene, continue: activity)
    }
  }
}

class ReactNativeDelegate: ExpoReactNativeFactoryDelegate {
  override func sourceURL(for bridge: RCTBridge) -> URL? {
    // needed to return the correct URL for expo-dev-client.
    bridge.bundleURL ?? bundleURL()
  }

  override func bundleURL() -> URL? {
#if DEBUG
    RCTBundleURLProvider.sharedSettings().jsBundleURL(forBundleRoot: ".expo/.virtual-metro-entry")
#else
    Bundle.main.url(forResource: "main", withExtension: "jsbundle")
#endif
  }
}
