const { getDefaultConfig } = require('expo/metro-config');
const path = require('path');

const shim = p => path.resolve(__dirname, 'web-shims', p);
const EMPTY_NATIVE = shim('empty-native-module.js');

const RN_HMR_CLIENT = path.join(
  'react-native/Libraries/Utilities/HMRClient.js',
);
const EXPO_HMR_CLIENT = path.resolve(
  __dirname,
  // build/, not src/: without Expo CLI's `expo-source` condition, expo's
  // import() loader (loadBundle.js) requires build/async-require/hmr.js.
  'node_modules/expo/build/async-require/hmr.js',
);

// Web-only module substitutions. Applied in resolveRequest before the default
// resolver so the browser bundle never pulls a native-only package. This is
// the mechanism that lets the ~400 RN UI files build unchanged.
const WEB_STUBS = {
  'react-native-quick-crypto': shim('quick-crypto.js'),
  crypto: shim('quick-crypto.js'),
  '@react-native-firebase/app': shim('firebase-app.js'),
  '@react-native-firebase/auth': shim('firebase-auth.js'),
  '@react-native-firebase/firestore': shim('firebase-firestore.js'),
  '@react-native-firebase/functions': shim('firebase-functions.js'),
  '@react-native-firebase/storage': shim('firebase-storage.js'),
  '@react-native-firebase/crashlytics': shim('firebase-crashlytics.js'),
  '@react-native-firebase/messaging': shim('firebase-messaging.js'),
  'expo-secure-store': shim('expo-secure-store.js'),
  'expo-local-authentication': shim('expo-local-authentication.js'),
  'react-native-device-info': shim('react-native-device-info.js'),
  'react-native-restart-newarch': shim('react-native-restart-newarch.js'),
  'react-native-webview': shim('react-native-webview.js'),
  'react-native-vision-camera': shim('react-native-vision-camera.js'),
  'react-native-vision-camera-barcode-scanner': shim(
    'react-native-vision-camera-barcode-scanner.js',
  ),
  // Deferred-feature native deps: importable no-op stubs (entry points hidden
  // on web). They only fail if a hidden screen is actually reached.
  'react-native-maps': EMPTY_NATIVE,
  'react-native-clusterer': shim('react-native-clusterer.js'),
  'expo-notifications': EMPTY_NATIVE,
  'expo-task-manager': EMPTY_NATIVE,
  'react-native-view-shot': EMPTY_NATIVE,
  'react-native-pdf-from-image': EMPTY_NATIVE,
  'rn-qr-generator': EMPTY_NATIVE,
  'react-native-email-link': EMPTY_NATIVE,
  'react-native-tcp-socket': EMPTY_NATIVE,
  'react-native-nitro-image': EMPTY_NATIVE,
  'react-native-nitro-modules': EMPTY_NATIVE,
  'lottie-react-native': shim('lottie-react-native.js'),
  'lucide-react-native': shim('lucide-react-native.js'),
  net: EMPTY_NATIVE,
  tls: EMPTY_NATIVE,
};

const config = getDefaultConfig(__dirname);

config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (platform === 'web' && WEB_STUBS[moduleName]) {
    return { filePath: WEB_STUBS[moduleName], type: 'sourceFile' };
  }

  const result = context.resolveRequest(context, moduleName, platform);

  // Expo's `import()` loader registers split bundles with Expo's HMR client,
  // so native's HMRClient.setup() has to reach that same one. Expo CLI does
  // this redirect itself; `react-native start` doesn't.
  if (context.dev && result.filePath?.endsWith(RN_HMR_CLIENT)) {
    return { filePath: EXPO_HMR_CLIENT, type: 'sourceFile' };
  }

  return result;
};

config.transformer.getTransformOptions = async () => ({
  transform: {
    experimentalImportSupport: false,
    inlineRequires: true,
  },
});

// expo-sqlite's web backend (wa-sqlite) imports a .wasm asset; register the
// extension so Metro bundles it instead of trying to resolve it as a module.
config.resolver.assetExts.push('wasm');

module.exports = config;
