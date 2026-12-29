/* eslint-env jest */
// PinPage navigation tests:
//  - Onboarding (createAccount/keySetup/pin): after the keychain write
//    succeeds, PinPage writes didViewSeedPhrase and resets into the loading
//    screen with shouldWipeLocalData (the wipe itself now runs on the loading
//    screen, not here). A keychain-write failure routes to ErrorScreen and
//    never navigates on.
//  - Login resume (components/admin/loginComponents/pinPage): the
//    needsToBeMigrated branch must dispatch by exact format — encrypted
//    (v2/v3/EvpKDF) values go down the decrypt path (never re-encrypted as a
//    seed), plaintext seeds require the sha256 raw-PIN gate (B1) before the
//    handleLoginSecuritySwitch migration. Keychain glitches / garbage show an
//    error and never count as a wrong PIN (ONB-F23).

import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';

const mockNavigate = {
  navigate: jest.fn(),
  reset: jest.fn(),
  replace: jest.fn(),
  goBack: jest.fn(),
};
const mockStoreMnemonic = jest.fn();
const mockSetLocalStorageItem = jest.fn();
const mockGetLocalStorageItem = jest.fn();
const mockRetrieveData = jest.fn();
const mockFactoryReset = jest.fn();
const mockPrivateKeyFromSeedWords = jest.fn();
const mockInitializeFirebase = jest.fn();
const mockDecryptWithPin = jest.fn();
const mockLoginSecuritySwitch = jest.fn();
const mockSetAccountMnemonic = jest.fn();

jest.mock('../app/constants', () => ({
  TYPE: jest.requireActual('../app/constants/theme').TYPE,
  CENTER: {},
  COLORS: { primary: '#000', darkModeText: '#fff', lightModeText: '#000' },
  FONT: {},
  ICONS: {},
  SIZES: { xLarge: 30, large: 20, medium: 16, small: 12 },
  LOGIN_SECUITY_MODE_KEY: 'LOGIN_SECURITY_MODE',
  PERSISTED_LOGIN_COUNT_KEY: 'PERSISTED_LOGIN_COUNT_KEY',
  RANDOM_LOGIN_KEYBOARD_LAYOUT_KEY: 'RANDOM_KEYBOARD_LAYOUT_KEY',
}));

jest.mock('../app/functions/CustomElements', () => ({
  GlobalThemeView: ({ children }) => children,
  ThemeText: () => null,
}));

jest.mock('../app/functions/CustomElements/key', () => ({
  __esModule: true,
  default: props => {
    const R = require('react');
    return R.createElement('MockKey', props);
  },
}));

jest.mock('../app/functions/CustomElements/pinDot', () => ({
  __esModule: true,
  default: () => null,
}));

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => mockNavigate,
  useFocusEffect: jest.fn(),
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: key => key }),
}));

jest.mock('../context-store/keys', () => ({
  useKeysContext: () => ({
    accountMnemoinc: 'seed words',
    setAccountMnemonic: (...args) => mockSetAccountMnemonic(...args),
  }),
}));

jest.mock('../app/functions', () => ({
  setLocalStorageItem: (...args) => mockSetLocalStorageItem(...args),
  getLocalStorageItem: (...args) => mockGetLocalStorageItem(...args),
  retrieveData: (...args) => mockRetrieveData(...args),
}));

// Real detection helpers + mocked crypto entry points. requireActual needs the
// module graph (secureStore/localStorage/crashlytics/expo-secure-store) stubbed.
jest.mock('../app/functions/secureStore', () => ({
  MIGRATION_FLAG: 'secureStoreMigrationComplete',
  SECURE_MIGRATION_V2_FLAG: 'secureStoreMigrationV2Complete',
  storeData: jest.fn(),
  retrieveData: jest.fn(),
  deleteItem: jest.fn(),
}));

jest.mock('../app/functions/localStorage', () => ({
  setLocalStorageItem: (...args) => mockSetLocalStorageItem(...args),
  getLocalStorageItem: (...args) => mockGetLocalStorageItem(...args),
  readLocalStorageItem: (...args) => mockGetLocalStorageItem(...args),
  removeLocalStorageItem: jest.fn(),
}));

jest.mock('../app/functions/crashlyticsLogs', () => ({
  crashlyticsLogReport: jest.fn(),
}));

jest.mock('expo-secure-store', () => ({ deleteItemAsync: jest.fn() }));

jest.mock('../app/functions/handleMnemonic', () => {
  const actual = jest.requireActual('../app/functions/handleMnemonic');
  return {
    ...actual,
    storeMnemonicWithPinSecurity: (...args) => mockStoreMnemonic(...args),
    decryptMnemonicWithPin: (...args) => mockDecryptWithPin(...args),
    handleLoginSecuritySwitch: (...args) => mockLoginSecuritySwitch(...args),
  };
});

jest.mock('../app/functions/factoryResetWallet', () => ({
  __esModule: true,
  default: (...args) => mockFactoryReset(...args),
}));

jest.mock('react-native-restart-newarch', () => ({
  __esModule: true,
  default: { restart: jest.fn() },
}));

jest.mock('../app/functions/nostrCompatability', () => ({
  privateKeyFromSeedWords: (...args) => mockPrivateKeyFromSeedWords(...args),
}));

jest.mock('nostr-tools', () => ({ getPublicKey: () => 'pubkey' }));

jest.mock('../db/initializeFirebase', () => ({
  initializeFirebase: (...args) => mockInitializeFirebase(...args),
}));

jest.mock('../app/functions/hash', () => ({
  __esModule: true,
  default: str => `HASH(${str})`,
}));

// Web-only components and passkey storage are not loaded by native tests.
jest.mock('../app/components/admin/loginComponents/passwordCreateForm', () => ({
  __esModule: true,
  default: () => null,
}));

jest.mock('../app/functions/CustomElements/button', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('../app/functions/passkeyMnemonic', () => ({}));
jest.mock('../app/functions/CustomElements/redesign/IconButton', () => ({
  __esModule: true,
  default: props => require('react').createElement('MockIconButton', props),
}));

jest.mock('../context-store/theme', () => {
  const tokens = require('../app/constants/themes').MODES.light;
  return {
    useGlobalThemeContext: () => ({
      theme: false,
      darkModeType: false,
      tokens,
    }),
    useTheme: () => ({ theme: false, darkModeType: false, tokens }),
  };
});

jest.mock('../context-store/appStatus', () => ({
  useAppStatus: () => ({ screenDimensions: { width: 400, height: 800 } }),
}));

jest.mock('../app/hooks/themeColors', () => ({
  __esModule: true,
  default: () => ({ backgroundOffset: '#111', backgroundColor: '#222' }),
}));

jest.mock('../app/functions/customNavigation', () => ({
  keyboardGoBack: jest.fn(async () => {}),
}));

jest.mock('expo-image', () => ({
  Image: () => null,
}));

// Redesign chrome pulls in native-only modules (expo-linear-gradient).
jest.mock('../app/functions/CustomElements/redesign/TopBar', () => ({
  __esModule: true,
  default: () => null,
}));

jest.mock('expo-secure-store', () => ({
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 1,
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => {}),
  deleteItemAsync: jest.fn(async () => {}),
}));

jest.mock('expo-local-authentication', () => ({
  hasHardwareAsync: jest.fn(async () => false),
  isEnrolledAsync: jest.fn(async () => false),
  supportedAuthenticationTypesAsync: jest.fn(async () => []),
  authenticateAsync: jest.fn(async () => ({ success: false })),
}));

const OnboardingPinPage =
  require('../app/screens/createAccount/keySetup/pin').default;
const LoginPinPage =
  require('../app/components/admin/loginComponents/pinPage').default;

const MNEMONIC =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';

let currentRenderer;

function mount(Component, params = {}) {
  act(() => {
    currentRenderer = ReactTestRenderer.create(
      <Component route={{ params }} />,
    );
  });
  return currentRenderer;
}

// Enter one digit through the most recent key component (fresh addPin closure).
function enterDigit(num) {
  const keys = currentRenderer.root.findAllByType('MockKey');
  const key = keys.find(k => k.props.num === num);
  act(() => {
    key.props.addPin(num);
  });
}

async function enterPin(digits) {
  for (const digit of digits) {
    enterDigit(digit);
    await act(async () => {});
  }
}

async function flush() {
  for (let i = 0; i < 8; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

const CREATE_PIN = [1, 2, 3, 4];
const CONFIRM_PIN = [1, 2, 3, 4];

describe('PinPage onboarding navigation', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockStoreMnemonic.mockResolvedValue(true);
    mockSetLocalStorageItem.mockResolvedValue(true);
    mockPrivateKeyFromSeedWords.mockResolvedValue('privkey');
    mockInitializeFirebase.mockResolvedValue(undefined);
  });

  afterEach(() => {
    if (currentRenderer) {
      act(() => currentRenderer.unmount());
      currentRenderer = null;
    }
  });

  test('create: writes didViewSeedPhrase false then resets with shouldWipeLocalData', async () => {
    mount(OnboardingPinPage);
    await enterPin(CREATE_PIN);
    await enterPin(CONFIRM_PIN);
    await flush();

    expect(mockStoreMnemonic).toHaveBeenCalledTimes(1);
    expect(mockSetLocalStorageItem).toHaveBeenCalledWith(
      'didViewSeedPhrase',
      'false',
    );
    expect(mockNavigate.navigate).not.toHaveBeenCalled();
    expect(mockNavigate.reset).toHaveBeenCalledWith({
      index: 0,
      routes: [
        {
          name: 'ConnectingToNodeLoadingScreen',
          params: {
            shouldWipeLocalData: true,
            expectedMnemonicHash: 'HASH(seed words)',
          },
        },
      ],
    });
  });

  test('restore onboarding writes didViewSeedPhrase true', async () => {
    mount(OnboardingPinPage, { didRestoreWallet: true });
    await enterPin(CREATE_PIN);
    await enterPin(CONFIRM_PIN);
    await flush();

    expect(mockSetLocalStorageItem).toHaveBeenCalledWith(
      'didViewSeedPhrase',
      'true',
    );
    expect(mockNavigate.reset).toHaveBeenCalledTimes(1);
  });

  test('a second PIN entry during the keychain write cannot re-enter the flow', async () => {
    let resolveStore;
    mockStoreMnemonic.mockImplementation(
      () => new Promise(resolve => (resolveStore = resolve)),
    );

    mount(OnboardingPinPage);
    await enterPin(CREATE_PIN);
    await enterPin(CONFIRM_PIN);

    // While the keychain write is still in flight, enter another full PIN.
    await enterPin(CREATE_PIN);

    await act(async () => {
      resolveStore(true);
      await Promise.resolve();
    });
    await flush();

    expect(mockStoreMnemonic).toHaveBeenCalledTimes(1);
    expect(mockNavigate.reset).toHaveBeenCalledTimes(1);
  });

  test('a keychain-write failure routes to ErrorScreen and never navigates on', async () => {
    mockStoreMnemonic.mockResolvedValue(false);

    mount(OnboardingPinPage);
    await enterPin(CREATE_PIN);
    await enterPin(CONFIRM_PIN);
    await flush();

    expect(mockNavigate.navigate).toHaveBeenCalledWith(
      'ErrorScreen',
      expect.objectContaining({
        errorMessage: 'createAccount.keySetup.pin.savePinError',
      }),
    );
    expect(mockSetLocalStorageItem).not.toHaveBeenCalled();
    expect(mockNavigate.reset).not.toHaveBeenCalled();
  });
});

describe('Login PinPage resume branch (needsToBeMigrated)', () => {
  const SECURITY_SETTINGS = JSON.stringify({
    isSecurityEnabled: true,
    isPinEnabled: true,
    isBiometricEnabled: false,
  });
  const RAW_PIN_JSON = '[1,2,3,4]';

  function forgeCiphertext(version) {
    if (version === 'v3') {
      return JSON.stringify({
        v: 3,
        alg: 'aes-256-gcm',
        kdf: 'argon2id',
        salt: '00'.repeat(16),
        m: 19456,
        t: 2,
        p: 1,
        iv: Buffer.alloc(12).toString('base64'),
        tag: Buffer.alloc(16).toString('base64'),
        ct: Buffer.from('ciphertext').toString('base64'),
      });
    }
    if (version === 'v2') {
      return JSON.stringify({
        v: 2,
        salt: '00'.repeat(16),
        iv: Buffer.alloc(16).toString('hex'),
        ct: Buffer.from('ciphertext').toString('base64'),
      });
    }
    return 'U2FsdGVkX1+c2ltdWxhdGVkLWxlZ2FjeS1jaXBoZXJ0ZXh0';
  }

  function installLoginState({
    encryptedMnemonic,
    pinHash = RAW_PIN_JSON,
    attempts = 0,
  }) {
    mockGetLocalStorageItem.mockImplementation(key => {
      if (key === 'LOGIN_SECURITY_MODE')
        return Promise.resolve(SECURITY_SETTINGS);
      if (key === 'RANDOM_KEYBOARD_LAYOUT_KEY') return Promise.resolve('false');
      if (key === 'PERSISTED_LOGIN_COUNT_KEY')
        return Promise.resolve(String(attempts));
      return Promise.resolve(null);
    });
    mockRetrieveData.mockImplementation(key => {
      if (key === 'pinHash')
        return Promise.resolve({ didWork: true, value: pinHash });
      if (key === 'encryptedMnemonic')
        return Promise.resolve({ didWork: true, value: encryptedMnemonic });
      return Promise.resolve({ didWork: false, value: null });
    });
  }

  beforeEach(() => {
    jest.clearAllMocks();
    mockSetLocalStorageItem.mockResolvedValue(true);
    mockDecryptWithPin.mockReset();
    mockLoginSecuritySwitch.mockReset();
  });

  afterEach(() => {
    if (currentRenderer) {
      act(() => currentRenderer.unmount());
      currentRenderer = null;
    }
  });

  it.each(['v2', 'v3', 'evpkdf'])(
    '%s ciphertext takes the decrypt path (no re-encrypt-as-seed)',
    async version => {
      installLoginState({ encryptedMnemonic: forgeCiphertext(version) });
      mockDecryptWithPin.mockResolvedValue(MNEMONIC);
      mount(LoginPinPage);
      await flush();
      await enterPin(CREATE_PIN);
      await flush();

      expect(mockDecryptWithPin).toHaveBeenCalledWith(
        JSON.stringify(CREATE_PIN),
      );
      expect(mockLoginSecuritySwitch).not.toHaveBeenCalled();
      expect(mockSetAccountMnemonic).toHaveBeenCalledWith(MNEMONIC);
      expect(mockNavigate.replace).toHaveBeenCalledWith(
        'ConnectingToNodeLoadingScreen',
        { expectedMnemonicHash: `HASH(${MNEMONIC})` },
      );
    },
  );

  it('ciphertext that fails to decrypt falls through to handleWrongPin', async () => {
    installLoginState({ encryptedMnemonic: forgeCiphertext('v3') });
    mockDecryptWithPin.mockResolvedValue(false);
    mount(LoginPinPage);
    await flush();
    await enterPin(CREATE_PIN);
    await flush();

    expect(mockDecryptWithPin).toHaveBeenCalled();
    expect(mockLoginSecuritySwitch).not.toHaveBeenCalled();
    expect(mockSetAccountMnemonic).not.toHaveBeenCalled();
    expect(mockSetLocalStorageItem).toHaveBeenCalledWith(
      'PERSISTED_LOGIN_COUNT_KEY',
      JSON.stringify(1),
    );
  });

  it('plaintext seed + correct PIN takes the handleLoginSecuritySwitch path', async () => {
    installLoginState({ encryptedMnemonic: MNEMONIC });
    mockLoginSecuritySwitch.mockResolvedValue(true);
    mount(LoginPinPage);
    await flush();
    await enterPin(CREATE_PIN);
    await flush();

    expect(mockDecryptWithPin).not.toHaveBeenCalled();
    expect(mockLoginSecuritySwitch).toHaveBeenCalledWith(
      MNEMONIC,
      CREATE_PIN,
      'pin',
    );
    expect(mockSetAccountMnemonic).toHaveBeenCalledWith(MNEMONIC);
    expect(mockNavigate.replace).toHaveBeenCalledWith(
      'ConnectingToNodeLoadingScreen',
      { expectedMnemonicHash: `HASH(${MNEMONIC})` },
    );
  });

  it('B1: plaintext seed + wrong PIN goes to handleWrongPin, never the security switch', async () => {
    installLoginState({ encryptedMnemonic: MNEMONIC });
    mount(LoginPinPage);
    await flush();
    await enterPin([9, 9, 9, 9]);
    await flush();

    expect(mockDecryptWithPin).not.toHaveBeenCalled();
    // The sha256 raw-PIN gate failed — the seed must NOT be re-encrypted under
    // the attacker's PIN.
    expect(mockLoginSecuritySwitch).not.toHaveBeenCalled();
    expect(mockSetAccountMnemonic).not.toHaveBeenCalled();
    expect(mockNavigate.replace).not.toHaveBeenCalled();
    expect(mockSetLocalStorageItem).toHaveBeenCalledWith(
      'PERSISTED_LOGIN_COUNT_KEY',
      JSON.stringify(1),
    );
  });

  // ONB-F23: at 7 attempts one more counted attempt factory-resets, so these
  // prove a PIN that could not be checked is neither counted nor a wipe.
  function expectNotCounted() {
    expect(mockFactoryReset).not.toHaveBeenCalled();
    expect(mockSetLocalStorageItem).not.toHaveBeenCalled();
    expect(mockSetAccountMnemonic).not.toHaveBeenCalled();
    expect(mockLoginSecuritySwitch).not.toHaveBeenCalled();
    expect(mockNavigate.navigate).toHaveBeenCalledTimes(1);
    expect(mockNavigate.navigate).toHaveBeenCalledWith('ErrorScreen', {
      errorMessage: 'adminLogin.passwordPage.storageError',
    });
  }

  async function tryPin(pin = CREATE_PIN) {
    await enterPin(pin);
    await flush();
  }

  it('a PIN tried after the wallet moved to biometrics is not counted', async () => {
    installLoginState({
      encryptedMnemonic: forgeCiphertext('v3'),
      pinHash: 'pin-secured',
      attempts: 7,
    });
    mockDecryptWithPin.mockResolvedValue(false);
    const didLoginMethodChange = jest.fn(async () => true);
    act(() => {
      currentRenderer = ReactTestRenderer.create(
        <LoginPinPage didLoginMethodChange={didLoginMethodChange} />,
      );
    });
    await flush();
    await tryPin();
    expect(didLoginMethodChange).toHaveBeenCalledTimes(1);
    expect(mockFactoryReset).not.toHaveBeenCalled();
    expect(mockSetLocalStorageItem).not.toHaveBeenCalled();
  });

  it('the 8th wrong PIN still resets the wallet', async () => {
    installLoginState({
      encryptedMnemonic: forgeCiphertext('v3'),
      pinHash: 'pin-secured',
      attempts: 7,
    });
    mockDecryptWithPin.mockResolvedValue(false);
    mount(LoginPinPage);
    await flush();
    await tryPin();
    expect(mockFactoryReset).toHaveBeenCalledTimes(1);
  });

  it.each(['pin-secured', RAW_PIN_JSON])(
    'an unreadable seed is never counted, and a retry logs in (pinHash %s)',
    async pinHash => {
      installLoginState({
        encryptedMnemonic: forgeCiphertext('v3'),
        pinHash,
        attempts: 7,
      });
      mockDecryptWithPin.mockResolvedValueOnce(null);
      mount(LoginPinPage);
      await flush();
      await tryPin();
      expectNotCounted();

      mockDecryptWithPin.mockResolvedValue(MNEMONIC);
      await tryPin();
      expect(mockSetAccountMnemonic).toHaveBeenCalledWith(MNEMONIC);
    },
  );

  it('keychain didWork:false during migration is never counted', async () => {
    installLoginState({ attempts: 7 });
    mockRetrieveData.mockImplementation(async key =>
      key === 'pinHash'
        ? { didWork: true, value: RAW_PIN_JSON }
        : { didWork: false, value: false },
    );
    mount(LoginPinPage);
    await flush();
    await tryPin();
    expect(mockDecryptWithPin).not.toHaveBeenCalled();
    expectNotCounted();
  });

  it('a garbage stored value is never counted', async () => {
    installLoginState({
      encryptedMnemonic: 'not a mnemonic or envelope',
      attempts: 7,
    });
    mount(LoginPinPage);
    await flush();
    await tryPin();
    expectNotCounted();
  });

  it('plaintext seed + unreadable pinHash is never counted, and a retry logs in', async () => {
    installLoginState({ encryptedMnemonic: MNEMONIC, attempts: 7 });
    let pinReadable = false;
    mockRetrieveData.mockImplementation(async key => {
      if (key !== 'pinHash') return { didWork: true, value: MNEMONIC };
      return pinReadable
        ? { didWork: true, value: RAW_PIN_JSON }
        : { didWork: false, value: false };
    });
    mockLoginSecuritySwitch.mockResolvedValue(true);
    mount(LoginPinPage);
    await flush();
    await tryPin();
    expectNotCounted();

    pinReadable = true;
    await tryPin();
    expect(mockSetAccountMnemonic).toHaveBeenCalledWith(MNEMONIC);
  });

  it('a stale biometric setting never makes the PIN pad ignore entries', async () => {
    installLoginState({
      encryptedMnemonic: forgeCiphertext('v3'),
      pinHash: 'pin-secured',
    });
    const read = mockGetLocalStorageItem.getMockImplementation();
    mockGetLocalStorageItem.mockImplementation(key =>
      key === 'LOGIN_SECURITY_MODE'
        ? Promise.resolve(JSON.stringify({ isBiometricEnabled: true }))
        : read(key),
    );
    mockDecryptWithPin.mockResolvedValue(MNEMONIC);
    mount(LoginPinPage);
    await flush();
    await tryPin();
    expect(mockSetAccountMnemonic).toHaveBeenCalledWith(MNEMONIC);
  });

  it('an encrypted seed logs in even when pinHash cannot be read', async () => {
    installLoginState({ encryptedMnemonic: forgeCiphertext('v3') });
    mockRetrieveData.mockImplementation(async key =>
      key === 'pinHash'
        ? { didWork: false, value: false }
        : { didWork: true, value: forgeCiphertext('v3') },
    );
    mockDecryptWithPin.mockResolvedValue(MNEMONIC);
    mount(LoginPinPage);
    await flush();
    await tryPin();
    expect(mockSetAccountMnemonic).toHaveBeenCalledWith(MNEMONIC);
  });

  it('an unreadable attempt counter is not treated as zero attempts', async () => {
    installLoginState({ encryptedMnemonic: forgeCiphertext('v3') });
    const read = mockGetLocalStorageItem.getMockImplementation();
    mockGetLocalStorageItem.mockImplementation(key =>
      key === 'PERSISTED_LOGIN_COUNT_KEY'
        ? Promise.reject(new Error('unreadable'))
        : read(key),
    );
    mockDecryptWithPin.mockResolvedValue(false);
    mount(LoginPinPage);
    await flush();
    await tryPin();
    expect(mockDecryptWithPin).not.toHaveBeenCalled();
    expect(mockSetLocalStorageItem).not.toHaveBeenCalled();
  });

  it('a non-numeric attempt counter counts from zero instead of NaN', async () => {
    installLoginState({
      encryptedMnemonic: forgeCiphertext('v3'),
      attempts: '{}',
    });
    mockDecryptWithPin.mockResolvedValue(false);
    mount(LoginPinPage);
    await flush();
    await tryPin();
    expect(mockSetLocalStorageItem).toHaveBeenCalledWith(
      'PERSISTED_LOGIN_COUNT_KEY',
      '1',
    );
  });

  it('a corrupt attempt counter does not lock out the right PIN', async () => {
    installLoginState({
      encryptedMnemonic: forgeCiphertext('v3'),
      attempts: 'abc',
    });
    mockDecryptWithPin.mockResolvedValue(MNEMONIC);
    mount(LoginPinPage);
    await flush();
    await tryPin();
    expect(mockSetAccountMnemonic).toHaveBeenCalledWith(MNEMONIC);
  });

  it('a successful but empty seed read is never counted', async () => {
    installLoginState({ encryptedMnemonic: null, attempts: 7 });
    mount(LoginPinPage);
    await flush();
    await tryPin();
    expectNotCounted();
  });

  describe('reset option for unreadable wallet data', () => {
    const resetIcons = () =>
      currentRenderer.root.findAllByType('MockIconButton');

    async function mountUnreadable() {
      installLoginState({
        encryptedMnemonic: forgeCiphertext('v3'),
        pinHash: 'pin-secured',
      });
      mockDecryptWithPin.mockResolvedValue(null);
      mount(LoginPinPage);
      await flush();
    }

    it('appears on the 3rd failure and deletes only after confirming', async () => {
      await mountUnreadable();
      await tryPin();
      await tryPin();
      expect(resetIcons()).toHaveLength(0);
      await tryPin();
      expect(resetIcons()).toHaveLength(1);

      act(() => resetIcons()[0].props.onPress());
      const [screen, params] = mockNavigate.navigate.mock.calls.at(-1);
      expect(screen).toBe('CustomHalfModal');
      expect(params).toMatchObject({
        wantedContent: 'walletReset',
        title: 'adminLogin.pinPage.unreadableResetTitle',
        message: 'adminLogin.resetSheet.message',
      });
      expect(mockFactoryReset).not.toHaveBeenCalled();

      mockFactoryReset.mockResolvedValue(true);
      await act(async () => params.confirmFunction());
      expect(mockFactoryReset).toHaveBeenCalledTimes(1);
      expect(
        require('react-native-restart-newarch').default.restart,
      ).toHaveBeenCalledTimes(1);
    });

    it('goes away once a PIN can be checked again', async () => {
      await mountUnreadable();
      await tryPin();
      await tryPin();
      await tryPin();
      expect(resetIcons()).toHaveLength(1);

      mockDecryptWithPin.mockResolvedValue(false);
      await tryPin();
      expect(resetIcons()).toHaveLength(0);
    });
  });
});
