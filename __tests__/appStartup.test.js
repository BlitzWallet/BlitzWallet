/* eslint-env jest */
// Runs the real App root gate (ResetStack) with the real app status, theme, auth
// and key providers. Contract: the native splash always comes down, whatever a
// startup read does, and an unread wallet never shows as "no wallet".
import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { AppState } from 'react-native';

const mockPass = name => ({ [name]: ({ children }) => children });
const mockScreen = name => () => require('react').createElement(name);

const mockHideAsync = jest.fn(async () => {});
jest.mock('expo-splash-screen', () => ({
  preventAutoHideAsync: jest.fn(async () => true),
  hideAsync: () => mockHideAsync(),
}));
jest.mock('expo', () => ({ registerRootComponent: jest.fn() }));
jest.mock('expo-navigation-bar', () => ({
  NavigationBar: { setStyle: jest.fn() },
}));
jest.mock('expo-status-bar', () => ({ setStatusBarStyle: jest.fn() }));
jest.mock('expo-system-ui', () => ({
  setBackgroundColorAsync: jest.fn(async () => {}),
}));
jest.mock('expo-network', () => ({
  getNetworkStateAsync: jest.fn(async () => ({ isInternetReachable: true })),
  addNetworkStateListener: jest.fn(() => ({ remove: jest.fn() })),
}));
jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: require('react-native').View },
}));
jest.mock('react-native-gesture-handler', () =>
  mockPass('GestureHandlerRootView'),
);
jest.mock('react-native-keyboard-controller', () =>
  mockPass('KeyboardProvider'),
);
jest.mock('react-native-safe-area-context', () => mockPass('SafeAreaProvider'));
jest.mock('@react-navigation/native', () => ({
  DefaultTheme: { colors: {} },
  NavigationContainer: ({ children }) => children,
}));
// Renders the first route and Home, which is enough to see what was chosen.
jest.mock('@react-navigation/native-stack', () => ({
  createNativeStackNavigator: () => ({
    Navigator: ({ children }) => children,
    Group: () => null,
    Screen: ({ name, component: Component }) =>
      name === 'Splash' || name === 'Home' ? <Component /> : null,
  }),
}));
jest.mock('../navigation/navigationService', () => ({
  navigationRef: { current: null, addListener: () => () => {} },
}));
jest.mock('../navigation/screens', () => ({
  FADE_SCREENS: [],
  MODAL_CARD_SCREENS: [],
  SLIDE_FROM_BOTTOM_SCREENS: [],
  SLIDE_FROM_RIGHT_SCREENS: [],
}));
jest.mock('../app/constants', () => ({ BACKGROUND_THRESHOLD_MS: 480000 }));
jest.mock('../app/constants/styles', () => ({ ANDROIDSAFEAREA: 0 }));
jest.mock('../app/constants/motion', () => ({
  useReducedMotion: () => true,
  screenAnimation: () => 'none',
  fadeMs: 0,
  DIM_ROUTES: [],
}));
jest.mock('../app/functions/CustomElements/camera/scannerView', () => ({}));
jest.mock('../app/functions/CustomElements/shareTouchBlocker', () => () => null);
jest.mock('../app/functions/crashlyticsLogs', () => ({
  crashlyticsLogReport: jest.fn(),
  crashlyticsRecordErrorReport: jest.fn(),
}));
jest.mock('../app/functions', () =>
  jest.requireActual('../app/functions/localStorage'),
);
jest.mock('../app/functions/hash', () => () => 'hash');
jest.mock('../app/functions/spark/orchestraSwaps', () => ({
  setSwapAuthKeys: jest.fn(),
}));
jest.mock('nostr-tools', () => ({ getPublicKey: () => 'pub' }));
const mockReadLoginState = jest.fn();
jest.mock('../app/functions/handleMnemonic', () => ({
  isEncryptedMnemonicFormat: () => false,
  isPasskeyMnemonicFormat: () => false,
  readLoginState: () => mockReadLoginState(),
}));
jest.mock('../app/functions/secureStore', () => ({
  runPinAndMnemoicMigration: jest.fn(async () => true),
  runSecureStoreMigrationV2: jest.fn(async () => true),
}));
jest.mock('../i18n', () => ({ resolveUserLanguage: jest.fn(async () => 'en') }));
jest.mock('i18next', () => ({ resolvedLanguage: 'en' }));
jest.mock('../app/functions/legacyWebMigration', () => ({}));
jest.mock('../app/functions/pwaRelease', () => ({
  getPendingWebUpdate: () => null,
}));
jest.mock('../app/functions/webDatabaseOwnership', () => ({}));
jest.mock('../app/functions/nwc/walletAuth', () => ({}));
jest.mock('../app/hooks/useSettlePoolContributions', () => () => {});
jest.mock(
  '../app/components/admin/homeComponents/contacts/internalComponents/getDeepLinkUser',
  () => jest.fn(),
);

jest.mock('../app/screens/splashScreen', () => mockScreen('JsSplash'));
jest.mock('../app/screens/inAccount', () => ({
  AdminLogin: mockScreen('LockScreen'),
  ConnectingToNodeLoadingScreen: mockScreen('WalletLoading'),
}));
jest.mock('../app/screens/createAccount', () => ({
  CreateAccountHome: mockScreen('Onboarding'),
}));
jest.mock('../app/screens/createAccount/legacyWebMigration', () => () => null);
jest.mock('../app/screens/tabInUse', () => () => null);
jest.mock('../app/screens/webUpdate', () => () => null);
jest.mock(
  '../app/components/admin/loginComponents/storageError',
  () => props => require('react').createElement('StorageRetry', props),
);

jest.mock('../context-store/insetsProvider', () => ({
  ...mockPass('InsetsProvider'),
  useGlobalInsets: () => ({ bottomPadding: 0 }),
}));
jest.mock('../context-store/context', () => mockPass('GlobalContextProvider'));
jest.mock('../context-store/globalContacts', () =>
  mockPass('GlobalContactsList'),
);
jest.mock('../context-store/appData', () => mockPass('GlobalAppDataProvider'));
jest.mock('../context-store/notificationManager', () =>
  mockPass('PushNotificationProvider'),
);
jest.mock('../context-store/liquidEventContext', () =>
  mockPass('LiquidEventProvider'),
);
jest.mock('../context-store/nodeContext', () =>
  mockPass('GLobalNodeContextProider'),
);
jest.mock('../context-store/imageCache', () => mockPass('ImageCacheProvider'));
jest.mock('../context-store/lnurl', () => () => null);
jest.mock('../context-store/sparkContext', () =>
  mockPass('SparkWalletProvider'),
);
jest.mock('../context-store/activitySeen', () =>
  mockPass('ActivitySeenProvider'),
);
jest.mock('../context-store/toastManager', () => mockPass('ToastProvider'));
jest.mock('../context-store/toastContainer', () => ({
  ToastContainer: () => null,
}));
jest.mock('../context-store/rootstockSwapContext', () =>
  mockPass('RootstockSwapProvider'),
);
jest.mock('../context-store/serverTime', () =>
  mockPass('GlobalServerTimeProvider'),
);
jest.mock('../context-store/activeAccount', () =>
  mockPass('ActiveCustodyAccountProvider'),
);
jest.mock('../context-store/userBalanceContext', () =>
  mockPass('UserBalanceProvider'),
);
jest.mock('../context-store/flashnetContext', () =>
  mockPass('FlashnetProvider'),
);
jest.mock('../context-store/analyticsContext', () =>
  mockPass('AnalyticsNumbersProvider'),
);
jest.mock('../context-store/btcMapContext', () => mockPass('BTCMapProvider'));
jest.mock('../context-store/spendAndReplaceContext', () =>
  mockPass('SpendAndReplaceProvider'),
);

const AsyncStorage = require('@react-native-async-storage/async-storage');
const App = require('../App').default;

const PIN_WALLET = {
  mnemonic: 'envelope',
  hasWallet: true,
  settings: { isSecurityEnabled: true },
  isMethodUncertain: false,
};
const OPEN_WALLET = {
  mnemonic: 'seed words',
  hasWallet: true,
  settings: { isSecurityEnabled: false },
  isMethodUncertain: false,
};
const never = () => new Promise(() => {});

let tree;
let fireAppState;
const shows = type => tree.root.findAll(n => n.type === type).length > 0;
const wait = ms => act(async () => jest.advanceTimersByTimeAsync(ms));
const launch = async (appState = 'active') => {
  AppState.currentState = appState;
  const handlers = new Set();
  jest.spyOn(AppState, 'addEventListener').mockImplementation((event, cb) => {
    if (event === 'change') handlers.add(cb);
    return { remove: () => handlers.delete(cb) };
  });
  fireAppState = state =>
    act(async () => {
      AppState.currentState = state;
      handlers.forEach(cb => cb(state));
    });
  await act(async () => {
    tree = ReactTestRenderer.create(<App />);
  });
  await wait(0);
};

beforeEach(() => {
  jest.useFakeTimers();
  mockHideAsync.mockClear();
  jest.spyOn(console, 'log').mockImplementation(() => {});
  mockReadLoginState.mockReset().mockResolvedValue(PIN_WALLET);
});
afterEach(() => {
  act(() => tree.unmount());
  jest.restoreAllMocks();
  jest.useRealTimers();
});

test('a readable wallet opens its lock screen', async () => {
  await launch();
  expect(shows('JsSplash')).toBe(true);
  expect(shows('LockScreen')).toBe(true);
});

test('a failed read shows the retry screen, and retry opens the wallet', async () => {
  mockReadLoginState.mockRejectedValueOnce(new Error('keychain'));
  await launch();
  expect(shows('Onboarding')).toBe(false);
  expect(mockHideAsync).toHaveBeenCalled();
  await act(async () =>
    tree.root.findByType('StorageRetry').props.onRetry(),
  );
  expect(shows('LockScreen')).toBe(true);
});

test('a read that never answers still takes the splash down', async () => {
  mockReadLoginState.mockImplementation(never);
  await launch();
  await wait(19000);
  expect(mockHideAsync).not.toHaveBeenCalled();
  await wait(2000);
  expect(mockHideAsync).toHaveBeenCalled();
  // Slow is not broken: never offer to delete the wallet for it.
  expect(tree.root.findByType('StorageRetry').props.allowReset).toBe(false);
});

test('a slow read that lands after the retry screen opens the wallet', async () => {
  let land;
  mockReadLoginState.mockImplementation(() => new Promise(r => (land = r)));
  await launch();
  await wait(21000);
  expect(shows('StorageRetry')).toBe(true);
  await act(async () => land(PIN_WALLET));
  expect(shows('StorageRetry')).toBe(false);
  expect(shows('LockScreen')).toBe(true);
});

test('time in the background does not count as slow', async () => {
  mockReadLoginState.mockImplementation(never);
  await launch();
  await wait(5000);
  await fireAppState('background');
  await wait(60000);
  expect(shows('StorageRetry')).toBe(false);
});

test('a theme read that never answers does not hold the splash', async () => {
  // getItem is already a jest.fn, so restoreAllMocks would leave this in place.
  const getItem = AsyncStorage.getItem.getMockImplementation();
  AsyncStorage.getItem.mockImplementation((key, ...rest) =>
    key === 'colorScheme' ? never() : getItem(key, ...rest),
  );
  try {
    await launch();
    await wait(6000);
    expect(shows('LockScreen')).toBe(true);
  } finally {
    AsyncStorage.getItem.mockImplementation(getItem);
  }
});

test('a wallet without a lock recovers when the re-read after auto-lock fails', async () => {
  mockReadLoginState.mockResolvedValue(OPEN_WALLET);
  await launch();
  expect(shows('WalletLoading')).toBe(true);

  // Auto-lock clears the seed; only this re-read can put it back.
  mockReadLoginState.mockRejectedValueOnce(new Error('keychain'));
  await fireAppState('background');
  await wait(9 * 60 * 1000);
  await fireAppState('active');
  await wait(200);
  expect(shows('StorageRetry')).toBe(true);

  await act(async () =>
    tree.root.findByType('StorageRetry').props.onRetry(),
  );
  expect(shows('WalletLoading')).toBe(true);
});

test('a failed re-read on a short trip away keeps an open wallet on screen', async () => {
  mockReadLoginState.mockResolvedValue(OPEN_WALLET);
  await launch();
  mockReadLoginState.mockRejectedValueOnce(new Error('keychain'));
  await fireAppState('background');
  await wait(1000);
  await fireAppState('active');
  await wait(200);
  expect(shows('StorageRetry')).toBe(false);
});
