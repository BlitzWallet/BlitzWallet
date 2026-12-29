import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';

// ---------------------------------------------------------------------------
// BiometricsLogin is a state machine with almost nothing visible in the render
// tree: the only observable React surface is the login button's `disabled`
// prop and its `actionFunction`. Everything else is side effects on mocked
// dependencies — decryptMnemonicWithBiometrics (the OS prompt), navigate.*,
// setAccountMnemonic. The tests drive the two entry points (the 500ms
// auto-trigger and a manual button tap) and assert on those side effects.
//
// The bugs under test:
//   RC1  the button used to initialize disabled=true and only ever re-enable
//        from inside the focus-gated auth flow — so a stuck Android focus
//        signal left it permanently disabled with no prompt. It must now start
//        enabled and be tappable regardless of focus.
//   race a second concurrent attempt (auto-trigger + tap, or a double tap)
//        must never launch a second biometric prompt.
//   nav  a completed login must never navigate twice.
//   retry biometrics retry indefinitely; after >4 failed prompts a trash icon
//        appears that routes to wallet removal. OS churn / foregrounding must
//        NOT reset the counter (that reset was the infinite-loop bug).
// ---------------------------------------------------------------------------

// Mutable context/hook state the mocks read on every render.
const mockAppStatus = { appState: 'active', isAppFocused: true };
let mockIsFocused = true;
const mockNavigate = { replace: jest.fn(), navigate: jest.fn() };
const mockSetAccountMnemonic = jest.fn();

const mockRetrieveData = jest.fn();
const mockStoreData = jest.fn();
const mockDecrypt = jest.fn();
const mockLoginSecuritySwitch = jest.fn();
const mockFactoryReset = jest.fn();

jest.mock('../app/constants', () => ({
  COLORS: { darkModeText: '#fff', primary: '#00f' },
  ICONS: { logoIcon: 1 },
  SIZES: { xxLarge: 30 },
}));

jest.mock('expo-image', () => ({ Image: () => null }));

jest.mock('../app/functions/CustomElements', () => ({
  ThemeText: () => null,
}));

jest.mock('react-native-reanimated', () => {
  const RN = require('react-native');
  return {
    __esModule: true,
    default: { View: RN.View },
    FadeIn: { duration: () => undefined },
    useSharedValue: value => ({ value }),
    useAnimatedStyle: callback => callback(),
    withTiming: value => value,
    useReducedMotion: () => false,
  };
});

jest.mock('../app/functions/CustomElements/button', () => ({
  __esModule: true,
  default: props => {
    const R = require('react');
    // A host element so react-test-renderer can find it and expose its props.
    return R.createElement('MockButton', props);
  },
}));

jest.mock('../context-store/theme', () => ({
  useGlobalThemeContext: () => ({
    theme: false,
    darkModeType: false,
    tokens: require('../app/constants/themes').MODES.light,
  }),
  useTheme: () => ({ tokens: require('../app/constants/themes').MODES.light }),
}));

jest.mock('../app/hooks/themeColors', () => ({
  __esModule: true,
  default: () => ({
    backgroundOffset: '#111',
    tokens: require('../app/constants/themes').MODES.light,
  }),
}));

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => mockNavigate,
  useIsFocused: () => mockIsFocused,
}));

jest.mock('../app/functions', () => ({
  retrieveData: (...args) => mockRetrieveData(...args),
  storeData: (...args) => mockStoreData(...args),
}));

jest.mock('../app/functions/handleMnemonic', () => ({
  decryptMnemonicWithBiometrics: (...args) => mockDecrypt(...args),
  handleLoginSecuritySwitch: (...args) => mockLoginSecuritySwitch(...args),
  PIN_MARKER: 'pin-secured',
}));

jest.mock('../app/functions/hash', () => ({
  __esModule: true,
  default: () => 'HASHED',
}));

jest.mock('../context-store/keys', () => ({
  useKeysContext: () => ({ setAccountMnemonic: mockSetAccountMnemonic }),
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: key => key }),
}));

jest.mock('react-native-restart-newarch', () => ({
  __esModule: true,
  default: { restart: jest.fn() },
}));

jest.mock('../app/functions/factoryResetWallet', () => ({
  __esModule: true,
  default: (...args) => mockFactoryReset(...args),
}));

jest.mock('../context-store/appStatus', () => ({
  useAppStatus: () => mockAppStatus,
}));

const BiometricsLogin =
  require('../app/components/admin/loginComponents/biometricsPage').default;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

// The most recently mounted renderer, torn down in afterEach so a still-armed
// 500ms auto-trigger can't fire its async flow loose after the test finishes.
let currentRenderer;

function mount() {
  act(() => {
    currentRenderer = ReactTestRenderer.create(<BiometricsLogin />);
  });
  return currentRenderer;
}

function button(renderer) {
  return renderer.root.findByType('MockButton');
}

// Flush the chained microtasks of the async auth flow (retrieveData -> decrypt
// -> setState -> finally). Generous iteration count so multi-await chains fully
// settle under fake timers.
async function flush() {
  for (let i = 0; i < 8; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

// Run the 200ms logo fade that precedes the post-login navigation.
async function finishLogoFade() {
  await act(async () => {
    jest.advanceTimersByTime(200);
  });
}

// Fire the 500ms auto-trigger and settle the resulting flow.
async function fireAutoTrigger() {
  await act(async () => {
    jest.advanceTimersByTime(500);
  });
  await flush();
  await finishLogoFade();
}

// Manually press the button and settle the flow.
async function tap(renderer) {
  await act(async () => {
    await button(renderer).props.actionFunction();
  });
  await flush();
  await finishLogoFade();
}

// Re-render so hook mocks re-read the mutated context state (simulates a
// context update driving the focus effect).
async function rerender(renderer) {
  await act(async () => {
    renderer.update(<BiometricsLogin />);
  });
  await flush();
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.spyOn(console, 'log').mockImplementation(() => {});

  mockAppStatus.appState = 'active';
  mockAppStatus.isAppFocused = true;
  mockIsFocused = true;

  mockNavigate.replace.mockReset();
  mockNavigate.navigate.mockReset();
  mockSetAccountMnemonic.mockReset();
  mockStoreData.mockReset();
  mockFactoryReset.mockReset();

  // Default: a normal (non-migration) account. pinHash is a non-JSON hash, so
  // needsToBeMigrated is false and the flow goes straight to biometrics.
  mockRetrieveData.mockReset();
  mockRetrieveData.mockImplementation(async key => {
    if (key === 'pinHash') return { didWork: true, value: 'not-json-hash' };
    if (key === 'encryptedMnemonic')
      return { didWork: true, value: 'ENCRYPTED' };
    return { didWork: true, value: null };
  });

  // Default: biometrics succeed.
  mockDecrypt.mockReset();
  mockDecrypt.mockResolvedValue('seed words');

  mockLoginSecuritySwitch.mockReset();
  mockLoginSecuritySwitch.mockResolvedValue(true);
});

afterEach(() => {
  // Unmount first: the cleanup effect clears any armed auto-trigger timer so it
  // can't fire an async flow into a torn-down tree.
  act(() => {
    currentRenderer?.unmount();
  });
  currentRenderer = undefined;
  jest.clearAllTimers();
  jest.useRealTimers();
  jest.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// RC1 — the deadlock fix: button is never stuck disabled with no prompt
// ---------------------------------------------------------------------------

test('a failed unlock asks whether the login method changed, a good one does not', async () => {
  const didLoginMethodChange = jest.fn(async () => true);
  mockDecrypt.mockResolvedValue(false);
  act(() => {
    currentRenderer = ReactTestRenderer.create(
      <BiometricsLogin didLoginMethodChange={didLoginMethodChange} />,
    );
  });
  await tap(currentRenderer);
  expect(didLoginMethodChange).toHaveBeenCalledTimes(1);

  mockDecrypt.mockResolvedValue('seed words');
  await tap(currentRenderer);
  expect(didLoginMethodChange).toHaveBeenCalledTimes(1);
  expect(mockNavigate.replace).toHaveBeenCalledTimes(1);
});

describe('BiometricsLogin - never deadlocks (RC1)', () => {
  test('the button starts enabled', () => {
    const renderer = mount();
    expect(button(renderer).props.disabled).toBe(false);
  });

  test('with a stuck focus signal (isAppFocused=false) it never auto-prompts, but the button stays tappable and works', async () => {
    // Reproduces the reported wedge: the Android focus event never arrives, so
    // the auto-trigger can never fire.
    mockAppStatus.isAppFocused = false;
    const renderer = mount();

    await fireAutoTrigger();
    expect(mockDecrypt).not.toHaveBeenCalled();
    // The old bug: button would be disabled here. It must be tappable.
    expect(button(renderer).props.disabled).toBe(false);

    // Manual fallback recovers the login.
    await tap(renderer);
    expect(mockDecrypt).toHaveBeenCalledTimes(1);
    expect(mockSetAccountMnemonic).toHaveBeenCalledWith('seed words');
    expect(mockNavigate.replace).toHaveBeenCalledWith(
      'ConnectingToNodeLoadingScreen',
      { expectedMnemonicHash: 'HASHED' },
    );
  });
});

// ---------------------------------------------------------------------------
// Auto-trigger behaviour
// ---------------------------------------------------------------------------

describe('BiometricsLogin - auto-trigger', () => {
  test('prompts and logs in ~500ms after mounting fully focused', async () => {
    const renderer = mount();
    await fireAutoTrigger();

    expect(mockDecrypt).toHaveBeenCalledTimes(1);
    expect(mockSetAccountMnemonic).toHaveBeenCalledWith('seed words');
    expect(mockNavigate.replace).toHaveBeenCalledTimes(1);
    expect(mockNavigate.replace).toHaveBeenCalledWith(
      'ConnectingToNodeLoadingScreen',
      { expectedMnemonicHash: 'HASHED' },
    );
  });

  // The OS prompt itself takes and returns focus, so every cancel looks like
  // coming back to the app.
  test('prompts by itself once; after a cancel only the button prompts', async () => {
    mockDecrypt.mockResolvedValue(null); // cancelled
    const renderer = mount();
    await fireAutoTrigger();
    expect(mockDecrypt).toHaveBeenCalledTimes(1);

    mockAppStatus.isAppFocused = false;
    await rerender(renderer);
    mockAppStatus.isAppFocused = true;
    await rerender(renderer);
    await fireAutoTrigger();
    expect(mockDecrypt).toHaveBeenCalledTimes(1);

    mockDecrypt.mockResolvedValue('seed words');
    await tap(renderer);
    expect(mockDecrypt).toHaveBeenCalledTimes(2);
    expect(mockNavigate.replace).toHaveBeenCalledTimes(1);
  });

  test('losing focus before the first prompt does not use it up', async () => {
    const renderer = mount();
    mockAppStatus.isAppFocused = false;
    await rerender(renderer);
    await fireAutoTrigger();
    expect(mockDecrypt).not.toHaveBeenCalled();

    mockAppStatus.isAppFocused = true;
    await rerender(renderer);
    await fireAutoTrigger();
    expect(mockDecrypt).toHaveBeenCalledTimes(1);
  });

  test('does not prompt while not fully focused', async () => {
    mockIsFocused = false;
    mount();
    await fireAutoTrigger();
    expect(mockDecrypt).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// Race guards — no double prompt, no double navigation
// ---------------------------------------------------------------------------

describe('BiometricsLogin - race guards', () => {
  test('a double tap only launches one biometric prompt', async () => {
    mockAppStatus.isAppFocused = false; // no auto-trigger interference
    const renderer = mount();

    await act(async () => {
      const p1 = button(renderer).props.actionFunction();
      const p2 = button(renderer).props.actionFunction();
      await Promise.all([p1, p2]);
    });
    await flush();

    expect(mockDecrypt).toHaveBeenCalledTimes(1);
  });

  test('the auto-trigger and a manual tap together only prompt once', async () => {
    // Keep the prompt pending so both entry points overlap in flight.
    let resolveDecrypt;
    mockDecrypt.mockImplementation(
      () => new Promise(res => (resolveDecrypt = res)),
    );

    const renderer = mount();

    await act(async () => {
      jest.advanceTimersByTime(500); // auto-trigger starts the (pending) prompt
    });
    await act(async () => {
      button(renderer).props.actionFunction(); // manual tap while in flight
    });

    await act(async () => {
      resolveDecrypt('seed words');
      await Promise.resolve();
    });
    await flush();
    await finishLogoFade();

    expect(mockDecrypt).toHaveBeenCalledTimes(1);
    expect(mockNavigate.replace).toHaveBeenCalledTimes(1);
  });

  test('a completed login never navigates twice, even if tapped again', async () => {
    mockAppStatus.isAppFocused = false; // control the flow purely via taps
    const renderer = mount();

    await tap(renderer);
    expect(mockNavigate.replace).toHaveBeenCalledTimes(1);

    // didNavigate guard: a second tap after success is a no-op.
    await tap(renderer);
    expect(mockNavigate.replace).toHaveBeenCalledTimes(1);
    expect(mockDecrypt).toHaveBeenCalledTimes(1);
  });
});

// ---------------------------------------------------------------------------
// Retry escalation + reset
// ---------------------------------------------------------------------------

describe('BiometricsLogin - retry handling', () => {
  const removeButton = renderer =>
    renderer.root
      .findAllByProps({ testID: 'remove-biometric-wallet' })
      .find(n => typeof n.props.onPress === 'function');

  test('keeps prompting on repeated failures and never auto-navigates to reset', async () => {
    mockAppStatus.isAppFocused = false; // manual control, no auto retries
    mockDecrypt.mockResolvedValue(false); // every attempt fails
    const renderer = mount();

    for (let i = 0; i < 6; i++) await tap(renderer);

    // Every tap launches a fresh prompt — no short-circuit, no forced dead end.
    expect(mockDecrypt).toHaveBeenCalledTimes(6);
    expect(mockNavigate.navigate).not.toHaveBeenCalled();
  });

  test('after >4 failures a trash icon appears that routes to wallet removal', async () => {
    mockAppStatus.isAppFocused = false;
    mockDecrypt.mockResolvedValue(false);
    const renderer = mount();

    await tap(renderer); // 1
    await tap(renderer); // 2
    await tap(renderer); // 3
    await tap(renderer); // 4
    expect(removeButton(renderer)).toBeUndefined(); // not yet

    await tap(renderer); // 5th attempt crosses > 4
    const btn = removeButton(renderer);
    expect(btn).toBeTruthy();

    await act(async () => {
      btn.props.onPress();
    });
    expect(mockNavigate.navigate).toHaveBeenCalledWith(
      'CustomHalfModal',
      expect.objectContaining({
        wantedContent: 'walletReset',
        title: 'adminLogin.pinPage.biometricsResetTitle',
      }),
    );
  });

  test('background/foreground churn does not reset the counter (the infinite-loop bug)', async () => {
    mockAppStatus.isAppFocused = false; // start not-focused: no auto-trigger
    mockDecrypt.mockResolvedValue(false);
    const renderer = mount();

    await tap(renderer); // 1
    await tap(renderer); // 2
    await tap(renderer); // 3
    await tap(renderer); // 4
    expect(removeButton(renderer)).toBeUndefined();

    // Foregrounding neither prompts again nor wipes the counter, so the next
    // tap crosses the threshold and reveals the trash.
    mockAppStatus.isAppFocused = true;
    await rerender(renderer);
    await fireAutoTrigger();
    expect(mockDecrypt).toHaveBeenCalledTimes(4);
    await tap(renderer);

    expect(mockDecrypt).toHaveBeenCalledTimes(5);
    expect(removeButton(renderer)).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------
// Legacy migration path (JSON pinHash)
// ---------------------------------------------------------------------------

const LEGACY_MNEMONIC =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';

describe('BiometricsLogin - legacy migration', () => {
  beforeEach(() => {
    // A JSON-array pinHash marks a legacy account that needs migration.
    // A real BIP39 seed: the isPlaintextSeed guard runs validateMnemonic, so
    // the migration branch only fires for an actual plaintext seed.
    mockRetrieveData.mockImplementation(async key => {
      if (key === 'pinHash') return { didWork: true, value: '[1,2,3,4]' };
      if (key === 'encryptedMnemonic')
        return { didWork: true, value: LEGACY_MNEMONIC };
      return { didWork: true, value: null };
    });
  });

  test('migrates and logs in without calling the biometric decrypt path', async () => {
    const renderer = mount();
    await tap(renderer);

    expect(mockLoginSecuritySwitch).toHaveBeenCalledWith(
      LEGACY_MNEMONIC,
      '',
      'biometric',
    );
    expect(mockDecrypt).not.toHaveBeenCalled();
    expect(mockSetAccountMnemonic).toHaveBeenCalledWith(LEGACY_MNEMONIC);
    expect(mockNavigate.replace).toHaveBeenCalledWith(
      'ConnectingToNodeLoadingScreen',
      { expectedMnemonicHash: 'HASHED' },
    );
  });

  // A cancelled prompt also reads as failure, with the seed untouched.
  test('a failed migration only offers removal after repeated failures', async () => {
    mockLoginSecuritySwitch.mockResolvedValue(false);
    mockAppStatus.isAppFocused = false;
    const renderer = mount();
    const trash = () =>
      renderer.root.findAllByProps({ testID: 'remove-biometric-wallet' });
    for (let i = 0; i < 4; i++) await tap(renderer);
    expect(trash()).toHaveLength(0);
    await tap(renderer);
    expect(trash().length).toBeGreaterThan(0);
    expect(mockNavigate.navigate).not.toHaveBeenCalled();
    expect(mockNavigate.replace).not.toHaveBeenCalled();
  });
});

describe('BiometricsLogin - failing reads', () => {
  const failOn = (failKey, pinHash) =>
    mockRetrieveData.mockImplementation(async key => {
      if (key === failKey) return { didWork: false, value: false };
      if (key === 'pinHash') return { didWork: true, value: pinHash };
      return { didWork: true, value: LEGACY_MNEMONIC };
    });

  test('an encrypted seed logs in even when pinHash cannot be read', async () => {
    mockRetrieveData.mockImplementation(async key =>
      key === 'pinHash'
        ? { didWork: false, value: false }
        : { didWork: true, value: 'ENCRYPTED' },
    );
    mockAppStatus.isAppFocused = false;
    await tap(mount());
    expect(mockSetAccountMnemonic).toHaveBeenCalledWith('seed words');
  });

  test('an unreadable seed migrates nothing and can be retried', async () => {
    failOn('encryptedMnemonic', '[1,2,3,4]');
    mockDecrypt.mockResolvedValue(null);
    mockAppStatus.isAppFocused = false;
    const renderer = mount();
    await tap(renderer);
    expect(mockStoreData).not.toHaveBeenCalled();
    expect(mockLoginSecuritySwitch).not.toHaveBeenCalled();
    expect(mockNavigate.navigate).not.toHaveBeenCalled();
    expect(button(renderer).props.disabled).toBe(false);
  });

  test('a plaintext seed migrates whatever pinHash holds', async () => {
    failOn(null, 'pin-secured');
    mockAppStatus.isAppFocused = false;
    await tap(mount());
    expect(mockLoginSecuritySwitch).toHaveBeenCalledWith(
      LEGACY_MNEMONIC,
      '',
      'biometric',
    );
  });

  test('an unconfirmed migration never offers to reset the wallet', async () => {
    failOn(null, '[1,2,3,4]');
    mockLoginSecuritySwitch.mockResolvedValue(null);
    mockAppStatus.isAppFocused = false;
    const renderer = mount();
    await tap(renderer);
    expect(mockNavigate.navigate).not.toHaveBeenCalled();
  });
});
