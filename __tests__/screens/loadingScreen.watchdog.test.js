/**
 * Regression test for the silent infinite-hang on the login loading screen.
 *
 * The watchdog used to key off `didRunConnectionRef`, which is set the instant the
 * connect process is *scheduled* — so the only timeout in the login flow was
 * disarmed exactly when the risky, network-bound work began. Anything that stayed
 * pending forever without rejecting (firestore reads/writes, the NWC spark wallet
 * init) left the user on an endless mascot animation with no error.
 *
 * These tests pin the fixed contract: the process either settles, or the user gets
 * the recoverable error UI within 45s. They also cover the wipe re-arm trigger:
 * the wipe runs when onboarding routes with shouldWipeLocalData OR when the
 * keychain wipeInProgress marker is armed (a previous wipe failed/was killed),
 * and a failed wipe lands on the recoverable error UI.
 */
import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';

const ERROR_UI_TEXT = 'ERROR_BUTTON';
// Mutable route params so tests can simulate onboarding (shouldWipeLocalData).
// Referenced from the jest.mock factory below, hence the mock* prefix.
const mockRouteParams = {};
// Props of the last rendered error button, so tests can press it.
const mockErrorButtonProps = { current: null };

// ── Contexts ────────────────────────────────────────────────────────────────
const didRunHandshakeRef = { current: true };

jest.mock('react-native-reanimated', () => {
  const RN = require('react-native');
  return {
    __esModule: true,
    default: { View: RN.View },
    FadeIn: { duration: () => undefined },
    FadeOut: { duration: () => undefined },
    useReducedMotion: () => false,
  };
});
jest.mock('../../context-store/context', () => ({
  useGlobalContextProvider: () => ({
    toggleMasterInfoObject: jest.fn(),
    toggleNWCInformation: jest.fn(),
    masterInfoObject: {},
    setMasterInfoObject: jest.fn(),
    preloadedUserData: { isLoading: false, data: null },
    setPreLoadedUserData: jest.fn(),
  }),
}));
jest.mock('../../context-store/sparkContext', () => ({
  useSparkWallet: () => ({
    connectToSparkWallet: jest.fn(),
    setSparkInformation: jest.fn(),
  }),
}));
jest.mock('../../context-store/keys', () => ({
  useKeysContext: () => ({
    toggleContactsPrivateKey: jest.fn(),
    accountMnemoinc: 'test mnemonic',
  }),
}));
jest.mock('../../context-store/theme', () => ({
  useGlobalThemeContext: () => ({
    theme: false,
    tokens: require('../../app/constants/themes').MODES.light,
  }),
  useTheme: () => ({
    tokens: require('../../app/constants/themes').MODES.light,
  }),
}));
jest.mock('../../context-store/globalContacts', () => ({
  useGlobalContactsInfo: () => ({ toggleGlobalContactsInformation: jest.fn() }),
}));
jest.mock('../../context-store/appData', () => ({
  useGlobalAppData: () => ({ toggleGlobalAppDataInformation: jest.fn() }),
}));
const mockAppStatus = { appState: 'active' };
jest.mock('../../context-store/appStatus', () => ({
  useAppStatus: () => ({
    ...mockAppStatus,
    screenDimensions: { width: 400 },
    toggleDidGetToHomepage: jest.fn(),
  }),
}));
jest.mock('../../context-store/nodeContext', () => ({
  useNodeContext: () => ({ toggleFiatStats: jest.fn() }),
}));

// ── Navigation ──────────────────────────────────────────────────────────────
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: jest.fn(), replace: jest.fn() }),
  useRoute: () => ({ params: mockRouteParams }),
  StackActions: { replace: jest.fn(() => ({ type: 'REPLACE' })) },
}));
jest.mock('../../navigation/navigationService', () => ({
  navigationRef: {
    getCurrentRoute: () => ({ name: 'ConnectingToNodeLoadingScreen' }),
    isReady: () => true,
    dispatch: jest.fn(),
  },
}));

// ── UI leaves ───────────────────────────────────────────────────────────────
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: k => k }) }));
jest.mock('lottie-react-native', () => 'LottieView');
jest.mock('../../app/functions/CustomElements', () => ({
  GlobalThemeView: ({ children }) => children,
  ThemeText: () => null,
}));
jest.mock(
  '../../app/functions/CustomElements/redesign/IconButton',
  () => 'IconButton',
);
jest.mock('../../app/functions/CustomElements/redesign/Disc', () => 'Disc');
jest.mock('../../app/functions/CustomElements/button', () => {
  const MockReact = require('react');
  const { Text } = require('react-native');
  return {
    __esModule: true,
    default: props => {
      mockErrorButtonProps.current = props;
      return MockReact.createElement(Text, null, 'ERROR_BUTTON');
    },
  };
});
jest.mock('../../app/functions/lottieAnimations', () => ({
  getMascatWalkingAnimation: () => ({}),
  getErrorTxAnimation: () => ({}),
  getConfirmTxAnimation: () => ({}),
}));
jest.mock('../../app/functions/openWebBrowser', () => ({
  __esModule: true,
  default: jest.fn(),
}));

// ── Boot-path work ──────────────────────────────────────────────────────────
jest.mock('../../app/functions/crashlyticsLogs', () => ({
  crashlyticsLogReport: jest.fn(),
  crashlyticsRecordErrorReport: jest.fn(),
}));
jest.mock('../../app/functions/localStorage', () => ({
  removeLocalStorageItem: jest.fn(),
}));
jest.mock('../../app/functions/hash', () => ({
  __esModule: true,
  default: () => 'hash',
}));
jest.mock('../../app/functions/nostrCompatability', () => ({
  privateKeyFromSeedWords: jest.fn(async () => 'privkey'),
}));
jest.mock('nostr-tools', () => ({ getPublicKey: () => 'pubkey' }));
jest.mock('../../app/functions/gift/deriveGiftWallet', () => ({
  deriveSparkIdentityKey: jest.fn(async () => ({ publicKeyHex: 'abc' })),
  deriveLoginKeys: jest.fn(async () => ({
    privateKey: 'privkey',
    identityPubKeyHex: 'abc',
  })),
}));
jest.mock('../../app/functions/initializeAllDatabases', () => ({
  DB_INIT_TIMEOUT_ERROR: 'dbInitTimeout',
  initializeAllDatabases: jest.fn(async () => true),
}));
jest.mock('../../app/functions/spark', () => ({
  getCachedSparkTransactions: jest.fn(async () => []),
}));
jest.mock('../../app/functions/spark/balanceSnapshots', () => ({
  getAccountBalanceSnapshot: jest.fn(async () => ({ balance: 0 })),
}));
jest.mock('../../app/functions/saveAndUpdateFiatData', () => ({
  getCachedFiatRate: jest.fn(async () => null),
}));
jest.mock('../../app/functions/initializeUserSettings', () => ({
  __esModule: true,
  default: jest.fn(),
}));
// The wipe trigger now also consults the keychain re-arm marker; mock both
// modules so tests control the marker state and the wipe outcome.
jest.mock('../../app/functions/secureStore', () => ({
  isWipeInProgress: jest.fn(async () => false),
}));
jest.mock('../../app/functions/wipeLocalWalletData', () => ({
  __esModule: true,
  default: jest.fn(async () => true),
}));

const initializeUserSettingsFromHistory =
  require('../../app/functions/initializeUserSettings').default;
const {
  crashlyticsRecordErrorReport,
} = require('../../app/functions/crashlyticsLogs');
const { isWipeInProgress } = require('../../app/functions/secureStore');
const wipeLocalWalletData =
  require('../../app/functions/wipeLocalWalletData').default;
const ConnectingToNodeLoadingScreen =
  require('../../app/screens/inAccount/loadingScreen').default;

// Let the effect's requestAnimationFrame run synchronously under fake timers.
global.requestAnimationFrame = cb => cb();

const showsErrorUI = renderer =>
  JSON.stringify(renderer.toJSON() ?? '').includes(ERROR_UI_TEXT);

// Drains queued microtasks so pending awaits advance between timer jumps.
const flush = async () => {
  for (let i = 0; i < 10; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
};

describe('loading screen watchdog', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    delete mockRouteParams.shouldWipeLocalData;
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  test('shows the recoverable error UI when a boot dependency never settles', async () => {
    // The exact failure mode from the field report: a promise that stays pending
    // forever and never rejects, so no try/catch in the chain can see it.
    initializeUserSettingsFromHistory.mockReturnValue(new Promise(() => {}));

    let renderer;
    await act(async () => {
      renderer = ReactTestRenderer.create(<ConnectingToNodeLoadingScreen />);
    });
    await flush();

    expect(showsErrorUI(renderer)).toBe(false);

    await act(async () => {
      jest.advanceTimersByTime(45000);
    });
    await flush();

    expect(showsErrorUI(renderer)).toBe(true);
    expect(crashlyticsRecordErrorReport).toHaveBeenCalledWith(
      expect.stringContaining('Login watchdog fired'),
    );
  });

  test('does not fire once the connect process has settled', async () => {
    initializeUserSettingsFromHistory.mockResolvedValue({ didWork: true });

    let renderer;
    await act(async () => {
      renderer = ReactTestRenderer.create(<ConnectingToNodeLoadingScreen />);
    });
    await flush();

    // Clear the "minimum perceived loading time" wait so the process completes.
    await act(async () => {
      jest.advanceTimersByTime(2000);
    });
    await flush();

    await act(async () => {
      jest.advanceTimersByTime(45000);
    });
    await flush();

    expect(showsErrorUI(renderer)).toBe(false);
    expect(crashlyticsRecordErrorReport).not.toHaveBeenCalled();
  });
});

describe('loading screen wipe trigger + re-arm marker', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    delete mockRouteParams.shouldWipeLocalData;
    initializeUserSettingsFromHistory.mockResolvedValue({ didWork: true });
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  const renderAndSettle = async () => {
    let renderer;
    await act(async () => {
      renderer = ReactTestRenderer.create(<ConnectingToNodeLoadingScreen />);
    });
    await flush();
    // Clear the wipe settle wait + "minimum perceived loading time" so the
    // process completes without tripping the watchdog.
    await act(async () => {
      jest.advanceTimersByTime(2000);
    });
    await flush();
    return renderer;
  };

  test('re-runs the wipe when the keychain marker is armed, with no route param', async () => {
    isWipeInProgress.mockResolvedValue(true);

    const renderer = await renderAndSettle();

    expect(isWipeInProgress).toHaveBeenCalled();
    expect(wipeLocalWalletData).toHaveBeenCalledTimes(1);
    expect(showsErrorUI(renderer)).toBe(false);
  });

  test('skips the wipe when the marker is absent and no route param is set', async () => {
    isWipeInProgress.mockResolvedValue(false);

    const renderer = await renderAndSettle();

    expect(isWipeInProgress).toHaveBeenCalled();
    expect(wipeLocalWalletData).not.toHaveBeenCalled();
    expect(showsErrorUI(renderer)).toBe(false);
  });

  test('wipes when onboarding routes here with shouldWipeLocalData', async () => {
    mockRouteParams.shouldWipeLocalData = true;
    isWipeInProgress.mockResolvedValue(false);

    const renderer = await renderAndSettle();

    expect(wipeLocalWalletData).toHaveBeenCalledTimes(1);
    expect(showsErrorUI(renderer)).toBe(false);
  });

  test('wipes when both the route param and the marker are present', async () => {
    mockRouteParams.shouldWipeLocalData = true;
    isWipeInProgress.mockResolvedValue(true);

    const renderer = await renderAndSettle();

    expect(wipeLocalWalletData).toHaveBeenCalledTimes(1);
    expect(showsErrorUI(renderer)).toBe(false);
  });

  test('continues even though the re-armed wipe fails', async () => {
    isWipeInProgress.mockResolvedValue(true);
    wipeLocalWalletData.mockResolvedValue(false);

    let renderer;
    await act(async () => {
      renderer = ReactTestRenderer.create(<ConnectingToNodeLoadingScreen />);
    });
    await flush();

    expect(wipeLocalWalletData).toHaveBeenCalledTimes(1);
    expect(showsErrorUI(renderer)).toBe(false);
    // The wipe threw before the watchdog's 45s window; no watchdog report.
    expect(crashlyticsRecordErrorReport).not.toHaveBeenCalled();
  });
});

describe('loading screen database setup errors', () => {
  const {
    initializeAllDatabases,
  } = require('../../app/functions/initializeAllDatabases');
  const openWebBrowser = require('../../app/functions/openWebBrowser').default;

  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    delete mockRouteParams.shouldWipeLocalData;
    mockErrorButtonProps.current = null;
    // Earlier suites leave the wipe marker armed; start past the wipe.
    isWipeInProgress.mockResolvedValue(false);
    // Under the react-native Jest preset `window` is `global`.
    global.location = { reload: jest.fn() };
  });
  afterEach(() => {
    jest.useRealTimers();
    initializeAllDatabases.mockImplementation(async () => true);
    delete global.location;
  });

  const renderWithDatabaseError = async message => {
    initializeAllDatabases.mockRejectedValue(new Error(message));
    let renderer;
    await act(async () => {
      renderer = ReactTestRenderer.create(<ConnectingToNodeLoadingScreen />);
    });
    await flush();
    return renderer;
  };

  test('a setup timeout offers Retry, which reloads the page', async () => {
    const renderer = await renderWithDatabaseError('dbInitTimeout');

    expect(showsErrorUI(renderer)).toBe(true);
    expect(mockErrorButtonProps.current.textContent).toBe('constants.retry');
    mockErrorButtonProps.current.actionFunction();
    expect(global.location.reload).toHaveBeenCalledTimes(1);
    expect(openWebBrowser).not.toHaveBeenCalled();
  });

  test('a failed database open keeps Recover', async () => {
    const renderer = await renderWithDatabaseError('dbInitError');

    expect(showsErrorUI(renderer)).toBe(true);
    // Recover sits below Try again, so it is the last button rendered.
    expect(mockErrorButtonProps.current.textContent).toBe('constants.recover');
    mockErrorButtonProps.current.actionFunction();
    expect(openWebBrowser).toHaveBeenCalledWith(
      expect.objectContaining({ link: 'https://recover.blitzwalletapp.com/' }),
    );
    expect(global.location.reload).not.toHaveBeenCalled();
  });
});

describe('getting out of a failed or stalled load', () => {
  const { navigationRef } = require('../../navigation/navigationService');
  const {
    initializeAllDatabases,
  } = require('../../app/functions/initializeAllDatabases');

  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    delete mockRouteParams.shouldWipeLocalData;
    mockAppStatus.appState = 'active';
    isWipeInProgress.mockResolvedValue(false);
    wipeLocalWalletData.mockResolvedValue(true);
    initializeAllDatabases.mockImplementation(async () => true);
    initializeUserSettingsFromHistory.mockReset();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  const mount = async () => {
    let renderer;
    await act(async () => {
      renderer = ReactTestRenderer.create(<ConnectingToNodeLoadingScreen />);
    });
    await flush();
    return renderer;
  };
  const wait = async ms => {
    await act(async () => {
      jest.advanceTimersByTime(ms);
    });
    await flush();
  };
  const pressRetry = async renderer => {
    const retry = renderer.root.findAll(
      n => n.props.textContent === 'constants.retry' && n.props.actionFunction,
    )[0];
    await act(async () => retry.props.actionFunction());
    await flush();
  };

  test('Retry after a failure runs the load again and reaches home', async () => {
    initializeUserSettingsFromHistory
      .mockResolvedValueOnce({ didWork: false })
      .mockResolvedValue({ didWork: true });
    const renderer = await mount();
    expect(showsErrorUI(renderer)).toBe(true);
    expect(navigationRef.dispatch).not.toHaveBeenCalled();

    await pressRetry(renderer);
    expect(showsErrorUI(renderer)).toBe(false);
    await wait(2000);
    expect(navigationRef.dispatch).toHaveBeenCalledTimes(1);
  });

  test('Retry does not wipe a second time', async () => {
    mockRouteParams.shouldWipeLocalData = true;
    initializeUserSettingsFromHistory
      .mockResolvedValueOnce({ didWork: false })
      .mockResolvedValue({ didWork: true });
    const renderer = await mount();
    await wait(1000);
    expect(showsErrorUI(renderer)).toBe(true);
    await pressRetry(renderer);
    await wait(2000);
    expect(navigationRef.dispatch).toHaveBeenCalledTimes(1);
    expect(wipeLocalWalletData).toHaveBeenCalledTimes(1);
  });

  test('Retry on a stall waits for the load in flight, never a second one', async () => {
    let land;
    initializeUserSettingsFromHistory.mockReturnValue(
      new Promise(resolve => (land = resolve)),
    );
    const renderer = await mount();
    await wait(45000);
    expect(showsErrorUI(renderer)).toBe(true);

    await pressRetry(renderer);
    expect(showsErrorUI(renderer)).toBe(false);
    await act(async () => land({ didWork: true }));
    await flush();
    await wait(2000);
    expect(initializeUserSettingsFromHistory).toHaveBeenCalledTimes(1);
    expect(navigationRef.dispatch).toHaveBeenCalledTimes(1);
  });

  test('a second stall after Retry shows the error again', async () => {
    initializeUserSettingsFromHistory.mockReturnValue(new Promise(() => {}));
    const renderer = await mount();
    await wait(45000);
    await pressRetry(renderer);
    await wait(45000);
    expect(showsErrorUI(renderer)).toBe(true);
  });

  test('a load that finishes behind the error opens home on Retry', async () => {
    let land;
    initializeUserSettingsFromHistory.mockReturnValueOnce(
      new Promise(resolve => (land = resolve)),
    );
    const renderer = await mount();
    await wait(45000);
    await act(async () => land({ didWork: true }));
    await flush();
    await wait(2000);
    expect(navigationRef.dispatch).not.toHaveBeenCalled();

    initializeUserSettingsFromHistory.mockResolvedValue({ didWork: true });
    await pressRetry(renderer);
    await wait(2000);
    expect(navigationRef.dispatch).toHaveBeenCalledTimes(1);
  });

  // Auto-lock replaces this screen with the lock screen. A stalled load that
  // resumes behind it must not open the wallet.
  test('a load outlived by its screen never opens the wallet', async () => {
    let land;
    initializeUserSettingsFromHistory.mockReturnValue(
      new Promise(resolve => (land = resolve)),
    );
    const renderer = await mount();
    act(() => renderer.unmount());
    await act(async () => land({ didWork: true }));
    await flush();
    await wait(2000);
    expect(navigationRef.dispatch).not.toHaveBeenCalled();
  });

  test('time in the background does not trip the watchdog', async () => {
    initializeUserSettingsFromHistory.mockReturnValue(new Promise(() => {}));
    const renderer = await mount();
    mockAppStatus.appState = 'background';
    await act(async () => renderer.update(<ConnectingToNodeLoadingScreen />));
    await wait(60000);
    expect(showsErrorUI(renderer)).toBe(false);
    mockAppStatus.appState = 'active';
    await act(async () => renderer.update(<ConnectingToNodeLoadingScreen />));
    await wait(45000);
    expect(showsErrorUI(renderer)).toBe(true);
  });
});
