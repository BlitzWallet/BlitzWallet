/* eslint-env jest */
// Every login storage combination any past build could leave, opened with the
// real migrations, readLoginState and lock screens. Only the device is faked.
//
// What each stored value has meant over time:
//  - encryptedMnemonic: plaintext seed (2024 on, and "security off" until Aug
//    2026), CryptoJS (June 2025 on, PIN or biometrics), v2 (May 2026 on, PIN
//    only), v3 without a `login` label (Aug to Dec 2026, either), labelled v3.
//  - pinHash: the raw PIN, then its SHA-256, then a marker that verifies nothing.
//  - mode type and settings: written after the seed, so either can be stale,
//    and both can agree on the wrong method.
import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';

const mockDevice = {
  keychain: new Map(),
  local: new Map(),
  isPromptCancelled: false,
  prompts: 0,
  isKdfBroken: false,
  // (op, key) => how that keychain call goes wrong, if it does.
  fault: null,
};

jest.mock('expo-secure-store', () => {
  const id = (key, options) => `${options?.keychainService || 'app'}|${key}`;
  const run = (op, key, land) => {
    const fault = mockDevice.fault?.(op, key);
    if (fault === 'fails') throw new Error('keychain');
    // A write that reports success without storing, or a read of nothing.
    if (fault === 'does nothing') return null;
    const result = land();
    if (fault === 'fails after landing') throw new Error('keychain');
    return result;
  };
  return {
    AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 1,
    getItemAsync: async (key, options) =>
      run('read', key, () => {
        const value = mockDevice.keychain.get(id(key, options)) ?? null;
        if (key === 'biometricEncryptionKey' && value) {
          mockDevice.prompts += 1;
          if (mockDevice.isPromptCancelled) throw new Error('cancelled');
        }
        return value;
      }),
    setItemAsync: async (key, value, options) =>
      run('write', key, () => {
        mockDevice.keychain.set(id(key, options), value);
      }),
    deleteItemAsync: async (key, options) => {
      mockDevice.keychain.delete(id(key, options));
    },
  };
});
jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: async key => mockDevice.local.get(key) ?? null,
    setItem: async (key, value) => {
      mockDevice.local.set(key, value);
    },
    removeItem: async key => {
      mockDevice.local.delete(key);
    },
    getAllKeys: async () => [...mockDevice.local.keys()],
  },
}));
jest.mock('react-native-quick-crypto', () => {
  const nodeCrypto = require('node:crypto');
  return {
    ...nodeCrypto,
    __esModule: true,
    default: nodeCrypto,
    argon2: (_variant, { message, nonce, memory, passes }, cb) =>
      mockDevice.isKdfBroken
        ? cb(new Error('out of memory'))
        : cb(
            null,
            nodeCrypto.pbkdf2Sync(
              message,
              Buffer.concat([nonce, Buffer.from(`${memory}|${passes}`)]),
              2,
              32,
              'sha256',
            ),
          ),
  };
});
jest.mock('../app/functions/crashlyticsLogs', () => ({
  crashlyticsLogReport: () => {},
  crashlyticsRecordErrorReport: () => {},
}));
jest.mock('../app/constants', () => ({
  TYPE: jest.requireActual('../app/constants/theme').TYPE,
  CENTER: {},
  ICONS: {},
  MAX_WEB_CONTENT_WIDTH: 500,
  BIOMETRIC_KEY: 'biometricEncryptionKey',
  LOGIN_SECUITY_MODE_KEY: 'LOGIN_SECURITY_MODE',
  LOGIN_SECURITY_MODE_TYPE_KEY: 'LOGIN_SECURITY_MODE_TYPE',
  LOCK_SCREEN_PROFILE_KEY: 'LOCK_SCREEN_PROFILE',
  PERSISTED_LOGIN_COUNT_KEY: 'PERSISTED_LOGIN_COUNT_KEY',
  RANDOM_LOGIN_KEYBOARD_LAYOUT_KEY: 'RANDOM_LAYOUT',
  NWC_SECURE_STORE_KEY: 'NWC_KEY',
  NWC_SECURE_STORE_MNEMOINC: 'NWC_SEED',
}));
jest.mock('../app/functions', () => ({
  ...jest.requireActual('../app/functions/localStorage'),
  ...jest.requireActual('../app/functions/secureStore'),
}));

const mockHost = name => ({
  __esModule: true,
  default: props => require('react').createElement(name, props),
});
jest.mock('../app/functions/CustomElements', () => ({
  GlobalThemeView: ({ children }) => children,
  ThemeText: () => null,
}));
jest.mock('../app/functions/CustomElements/key', () => mockHost('MockKey'));
jest.mock('../app/functions/CustomElements/button', () =>
  mockHost('MockButton'),
);
jest.mock('../app/functions/CustomElements/redesign/IconButton', () =>
  mockHost('MockTrash'),
);
jest.mock('../app/functions/CustomElements/redesign/TextButton', () =>
  mockHost('MockSwitch'),
);
jest.mock('../app/components/admin/loginComponents/passwordPage', () =>
  mockHost('MockPassword'),
);
jest.mock('../app/components/admin/loginComponents/passkeyPage', () =>
  mockHost('MockPasskey'),
);
jest.mock('expo-image', () => ({ Image: () => null }));
const mockNavigation = { navigate: jest.fn(), replace: jest.fn() };
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => mockNavigation,
  useIsFocused: () => false,
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: key => key }),
}));
const mockSetSeed = jest.fn();
jest.mock('../context-store/keys', () => ({
  useKeysContext: () => ({ setAccountMnemonic: mockSetSeed }),
}));
const mockWipe = jest.fn(async () => true);
jest.mock('../app/functions/factoryResetWallet', () => ({
  __esModule: true,
  default: () => mockWipe(),
}));
jest.mock('react-native-restart-newarch', () => ({
  __esModule: true,
  default: { restart: () => {} },
}));
jest.mock('../context-store/theme', () => {
  const { tokens } = { tokens: {} };
  return {
    useGlobalThemeContext: () => ({ tokens }),
    useTheme: () => ({ tokens }),
  };
});
jest.mock('../context-store/appStatus', () => ({
  useAppStatus: () => ({ appState: 'active', isAppFocused: false }),
}));
jest.mock('../app/functions/webTintColor', () => ({ tintStyle: () => ({}) }));
jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: require('react-native').View },
  FadeIn: { duration: () => undefined },
  useSharedValue: value => ({ value }),
  useAnimatedStyle: fn => fn(),
  withTiming: value => value,
  withSequence: value => value,
}));
jest.mock('../app/constants/motion', () => ({
  useReducedMotion: () => true,
  enterAnim: () => undefined,
}));

const {
  decryptMnemonicWithBiometrics,
  encryptMnemonic,
  encryptAndStoreMnemonicWithBiometrics,
  handleLoginSecuritySwitch,
  isEncryptedMnemonicFormat,
  readLoginState,
  storeMnemonicWithPinSecurity,
} = require('../app/functions/handleMnemonic');
const {
  runPinAndMnemoicMigration,
  runSecureStoreMigrationV2,
} = require('../app/functions/secureStore');
const sha256Hash = require('../app/functions/hash').default;
const AdminLogin = require('../app/screens/inAccount/login').default;

const SEED =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const PIN = [1, 2, 3, 4];
const WRONG_PIN = [9, 9, 9, 9];
const BIO_SECRET = 'ab'.repeat(32);
const SERVICE = '38WX44YTA6.com.blitzwallet.SharedKeychain|';
const SETTINGS_KEY = 'LOGIN_SECURITY_MODE';
const settingsOf = (isSecurityEnabled, isPinEnabled, isBiometricEnabled) =>
  JSON.stringify({ isSecurityEnabled, isPinEnabled, isBiometricEnabled });
const PIN_ON = settingsOf(true, true, false);
const BIOMETRIC_ON = settingsOf(true, false, true);
const SECURITY_OFF = settingsOf(false, true, false);

// v2: AES-256-CBC under the same KDF, with the older memory cost.
function forgeV2(secret, contents = SEED) {
  const nodeCrypto = require('node:crypto');
  const salt = nodeCrypto.randomBytes(16);
  const iv = nodeCrypto.randomBytes(16);
  const key = nodeCrypto.pbkdf2Sync(
    secret,
    Buffer.concat([salt, Buffer.from('16384|2')]),
    2,
    32,
    'sha256',
  );
  const cipher = nodeCrypto.createCipheriv('aes-256-cbc', key, iv);
  return JSON.stringify({
    v: 2,
    salt: salt.toString('hex'),
    iv: iv.toString('hex'),
    ct: Buffer.concat([cipher.update(contents), cipher.final()]).toString(
      'base64',
    ),
  });
}
const withoutLabel = envelope => {
  const { login, ...rest } = JSON.parse(envelope);
  return JSON.stringify(rest);
};

const seeds = {};
beforeAll(async () => {
  const stored = () => mockDevice.keychain.get(`${SERVICE}encryptedMnemonic`);
  const pinJson = JSON.stringify(PIN);
  jest.spyOn(console, 'log').mockImplementation(() => {});
  mockDevice.keychain.set(`${SERVICE}biometricEncryptionKey`, BIO_SECRET);
  await storeMnemonicWithPinSecurity(SEED, PIN);
  const pinV3 = stored();
  await encryptAndStoreMnemonicWithBiometrics(SEED);
  const biometricV3 = stored();
  Object.assign(seeds, {
    plaintext: [SEED, null],
    'CryptoJS, PIN': [encryptMnemonic(SEED, pinJson), 'pin'],
    'CryptoJS, biometric': [encryptMnemonic(SEED, BIO_SECRET), 'biometric'],
    'v2, PIN': [forgeV2(pinJson), 'pin'],
    'unlabelled v3, PIN': [withoutLabel(pinV3), 'pin'],
    'unlabelled v3, biometric': [withoutLabel(biometricV3), 'biometric'],
    'labelled v3, PIN': [pinV3, 'pin'],
    'labelled v3, biometric': [biometricV3, 'biometric'],
    // Builds up to v0.7.14 took a raw PIN in pinHash as proof of a plaintext
    // seed, and encrypted an already encrypted one again under the same secret.
    'CryptoJS twice, biometric': [
      encryptMnemonic(encryptMnemonic(SEED, BIO_SECRET), BIO_SECRET),
      'biometric',
    ],
    'v2 over CryptoJS, PIN': [
      forgeV2(pinJson, encryptMnemonic(SEED, pinJson)),
      'pin',
    ],
  });
});

beforeEach(() => {
  jest.spyOn(console, 'log').mockImplementation(() => {});
  // Retry delays run at once. The lock screen's 10 s read limit must not:
  // clearTimeout can't cancel an immediate, so it would fire after the read.
  const realSetTimeout = global.setTimeout;
  jest
    .spyOn(global, 'setTimeout')
    .mockImplementation((fn, ms, ...args) =>
      ms >= 10000
        ? realSetTimeout(fn, ms, ...args)
        : setImmediate(fn, ...args),
    );
});
afterEach(() => jest.restoreAllMocks());

function install({ seed, pinHash, mode, settings, hasBiometricKey }) {
  mockDevice.keychain.clear();
  mockDevice.local.clear();
  Object.assign(mockDevice, {
    isPromptCancelled: false,
    isKdfBroken: false,
    prompts: 0,
    fault: null,
  });
  mockWipe.mockClear();
  const [value, method] = seeds[seed];
  const put = (key, stored) =>
    stored && mockDevice.keychain.set(SERVICE + key, stored);
  put('encryptedMnemonic', value);
  put('pinHash', pinHash);
  put('LOGIN_SECURITY_MODE_TYPE', mode);
  if (method === 'biometric' || hasBiometricKey)
    put('biometricEncryptionKey', BIO_SECRET);
  if (settings) mockDevice.local.set(SETTINGS_KEY, settings);
}

const settle = () =>
  act(async () => {
    for (let i = 0; i < 12; i += 1)
      await new Promise(resolve => setImmediate(resolve));
  });

// The same steps as initWallet and HomeComponent in App.tsx.
async function launch() {
  mockSetSeed.mockClear();
  await runPinAndMnemoicMigration();
  await runSecureStoreMigrationV2();
  const state = await readLoginState();
  if (!state.hasWallet) return { route: 'onboarding' };
  if (state.settings !== state.storedSettings && !state.isMethodUncertain)
    mockDevice.local.set(SETTINGS_KEY, JSON.stringify(state.settings));
  if (!state.settings.isSecurityEnabled)
    return {
      route: isEncryptedMnemonicFormat(state.mnemonic) ? 'stuck' : 'open',
    };

  let renderer;
  await act(async () => {
    renderer = ReactTestRenderer.create(<AdminLogin route={{ params: {} }} />);
  });
  await settle();
  const all = type => renderer.root.findAll(node => node.type === type);
  return {
    route: 'locked',
    screen: () => (all('MockKey').length ? 'pin' : 'biometric'),
    offersOther: () => all('MockSwitch').length === 1,
    typePin: async pin => {
      for (const digit of pin)
        await act(async () =>
          all('MockKey')
            .find(node => node.props.num === digit)
            .props.addPin(digit),
        );
      await settle();
    },
    useBiometrics: async () => {
      await act(async () => all('MockButton')[0].props.actionFunction());
      await settle();
    },
    switchMethod: async () => {
      await act(async () => all('MockSwitch')[0].props.onPress());
      await settle();
    },
    isOpen: () => mockSetSeed.mock.calls[0]?.[0] === SEED,
    close: () => act(async () => renderer.unmount()),
  };
}

// The owner tries the screen shown up to 3 times, then the other method if it
// is offered.
async function unlock() {
  const app = await launch();
  if (app.route !== 'locked') return app.route;
  const attempt = () =>
    app.screen() === 'pin' ? app.typePin(PIN) : app.useBiometrics();
  for (let i = 0; i < 3 && !app.isOpen(); i += 1) {
    if (app.offersOther()) return 'offered the other method too early';
    await attempt();
  }
  let how = app.screen();
  if (!app.isOpen() && app.offersOther()) {
    await app.switchMethod();
    await attempt();
    how = `${app.screen()} after switching`;
  }
  const result = app.isOpen() ? how : `locked out on ${app.screen()}`;
  await app.close();
  return result;
}

const PIN_HASHES = {
  none: null,
  raw: JSON.stringify(PIN),
  'SHA-256': sha256Hash(JSON.stringify(PIN)),
  marker: 'pin-secured',
};
const MODES = [null, 'pin', 'biometric', 'plain'];
const ALL_SETTINGS = [null, 'null', '{broken'];
for (const on of [true, false])
  for (const pin of [true, false])
    for (const biometric of [true, false])
      ALL_SETTINGS.push(settingsOf(on, pin, biometric));

function* everyCombination() {
  for (const [pinHash, hash] of Object.entries(PIN_HASHES))
    for (const mode of MODES)
      for (const settings of ALL_SETTINGS)
        yield {
          pinHash: hash,
          mode,
          settings,
          name: { pinHash, mode, settings },
        };
}

// Each test walks many stored combinations: slow on a busy machine.
jest.setTimeout(60000);

describe('every stored combination', () => {
  test.each([
    'CryptoJS, PIN',
    'CryptoJS, biometric',
    'v2, PIN',
    'unlabelled v3, PIN',
    'unlabelled v3, biometric',
    'labelled v3, PIN',
    'labelled v3, biometric',
    'CryptoJS twice, biometric',
    'v2 over CryptoJS, PIN',
  ])('%s: opens, then opens directly from then on', async seed => {
    const [, method] = seeds[seed];
    const failures = [];
    for (const { name, ...stored } of everyCombination()) {
      install({ seed, ...stored });
      const first = await unlock();
      const second = await unlock();
      if (!first.startsWith(method) || second !== method)
        failures.push({ ...name, first, second });
    }
    expect(failures).toEqual([]);
  });

  test('plaintext: opens unless it never had a PIN', async () => {
    const failures = [];
    for (const { name, ...stored } of everyCombination()) {
      install({ seed: 'plaintext', ...stored });
      const settings = (() => {
        try {
          return JSON.parse(stored.settings);
        } catch {
          return null;
        }
      })();
      const isOff =
        stored.mode === 'plain' || settings?.isSecurityEnabled === false;
      const isBiometric = settings
        ? settings.isBiometricEnabled
        : stored.mode === 'biometric';
      const expected = isOff
        ? 'open'
        : isBiometric
        ? 'biometric'
        : { none: 'onboarding', marker: 'biometric after switching' }[
            name.pinHash
          ] ?? 'pin';
      const first = await unlock();
      if (first !== expected) failures.push({ ...name, first, expected });
    }
    expect(failures).toEqual([]);
  });
});

describe('the wrong-PIN wipe', () => {
  const persistedCount = () =>
    Number(mockDevice.local.get('PERSISTED_LOGIN_COUNT_KEY') || 0);
  const typeWrongPins = async (app, times) => {
    for (let i = 0; i < times; i += 1) await app.typePin(WRONG_PIN);
  };

  test.each(['CryptoJS, biometric', 'unlabelled v3, biometric'])(
    '%s behind a PIN screen: the 8th PIN opens it with biometrics',
    async seed => {
      install({ seed, settings: PIN_ON, mode: 'pin' });
      const app = await launch();
      await typeWrongPins(app, 7);
      expect(app.isOpen()).toBe(false);
      expect(mockDevice.prompts).toBe(0);
      await typeWrongPins(app, 1);
      expect(app.isOpen()).toBe(true);
      expect(mockWipe).not.toHaveBeenCalled();
      await app.close();
    },
  );

  test.each([
    ['CryptoJS, PIN', false],
    ['CryptoJS, PIN', true],
    ['v2, PIN', true],
    ['unlabelled v3, PIN', false],
    ['unlabelled v3, PIN', true],
    ['labelled v3, PIN', true],
  ])(
    '%s (leftover biometric key: %s): the 8th wrong PIN still wipes',
    async (seed, hasBiometricKey) => {
      install({ seed, settings: PIN_ON, mode: 'pin', hasBiometricKey });
      const app = await launch();
      await typeWrongPins(app, 7);
      expect(mockWipe).not.toHaveBeenCalled();
      await typeWrongPins(app, 1);
      expect(mockWipe).toHaveBeenCalledTimes(1);
      await app.close();
    },
  );

  test('a wallet whose method is known never prompts for biometrics', async () => {
    install({
      seed: 'labelled v3, PIN',
      settings: PIN_ON,
      hasBiometricKey: true,
    });
    const app = await launch();
    await typeWrongPins(app, 8);
    expect(mockDevice.prompts).toBe(0);
    await app.close();
  });

  test('the other method is still offered after a restart', async () => {
    install({ seed: 'unlabelled v3, biometric', settings: PIN_ON });
    let app = await launch();
    await typeWrongPins(app, 2);
    expect(app.offersOther()).toBe(false);
    await typeWrongPins(app, 1);
    expect(app.offersOther()).toBe(true);
    await app.close();

    app = await launch();
    expect(app.offersOther()).toBe(true);
    await app.close();
  });

  test('cancelling the prompt keeps the wallet but gives no more PIN guesses', async () => {
    install({
      seed: 'unlabelled v3, PIN',
      settings: PIN_ON,
      hasBiometricKey: true,
    });
    mockDevice.isPromptCancelled = true;
    let app = await launch();
    await typeWrongPins(app, 8);
    expect(persistedCount()).toBe(8);
    await app.typePin(PIN);
    expect(app.isOpen()).toBe(false);
    await app.close();

    // Nor after a restart.
    app = await launch();
    await app.typePin(PIN);
    expect(app.isOpen()).toBe(false);
    expect(mockWipe).not.toHaveBeenCalled();
    await app.close();
  });

  test('the last guess is used up before the prompt, so killing the app wins none back', async () => {
    install({
      seed: 'unlabelled v3, biometric',
      settings: PIN_ON,
    });
    const app = await launch();
    await typeWrongPins(app, 7);
    let countAtPrompt;
    const get = mockDevice.keychain.get.bind(mockDevice.keychain);
    jest.spyOn(mockDevice.keychain, 'get').mockImplementation(key => {
      if (key.endsWith('biometricEncryptionKey'))
        countAtPrompt = persistedCount();
      return get(key);
    });
    await typeWrongPins(app, 1);
    expect(countAtPrompt).toBe(8);
    await app.close();
  });

  test('a seed whose KDF failed is untested, never a reason to wipe', async () => {
    install({ seed: 'unlabelled v3, biometric' });
    mockDevice.isKdfBroken = true;
    expect(await decryptMnemonicWithBiometrics()).toBeNull();
  });

  test('a wrong PIN on a plaintext seed counts against its SHA-256', async () => {
    install({
      seed: 'plaintext',
      settings: PIN_ON,
      pinHash: PIN_HASHES['SHA-256'],
    });
    const app = await launch();
    await app.typePin(WRONG_PIN);
    expect(app.isOpen()).toBe(false);
    expect(persistedCount()).toBe(1);
    await app.close();
  });
});

describe('states from ordinary use, no crash involved', () => {
  test.each([
    [
      'June 2025: biometrics turned on, seed still locked by the PIN',
      { seed: 'CryptoJS, PIN', settings: BIOMETRIC_ON },
      'pin after switching',
    ],
    [
      'June 2025: security turned off, seed still locked by the PIN',
      { seed: 'CryptoJS, PIN', settings: SECURITY_OFF },
      'pin',
    ],
    [
      'July to Dec 2025: new PIN wallet after deleting a biometric one',
      { seed: 'v2, PIN', settings: BIOMETRIC_ON, mode: 'biometric' },
      'pin',
    ],
    [
      'security off, then reinstalled on iOS',
      { seed: 'plaintext', mode: 'plain', pinHash: 'pin-secured' },
      'open',
    ],
    [
      'the same after a build that saved default settings over it',
      {
        seed: 'plaintext',
        mode: 'plain',
        pinHash: 'pin-secured',
        settings: PIN_ON,
      },
      'open',
    ],
  ])('%s', async (_, stored, expected) => {
    install(stored);
    expect(await unlock()).toBe(expected);
  });
});

// Until June 2025 the seed was saved a screen before the PIN, so quitting there
// left a seed with no PIN. An iOS reinstall runs the migration again.
describe('a seed left by an abandoned setup', () => {
  const ABANDONED =
    'legal winner thank year wave sausage worth useful legal winner thank yellow';
  const abandon = () =>
    mockDevice.keychain.set(`${SERVICE}mnemonic`, ABANDONED);
  const stored = () => mockDevice.keychain.get(`${SERVICE}encryptedMnemonic`);

  test.each(['raw', 'SHA-256'])(
    'never replaces a wallet with security off (%s PIN)',
    async pinHash => {
      install({
        seed: 'plaintext',
        mode: 'plain',
        pinHash: PIN_HASHES[pinHash],
      });
      abandon();
      expect(await unlock()).toBe('open');
      expect(stored()).toBe(SEED);
      expect(mockDevice.keychain.has(`${SERVICE}mnemonic`)).toBe(false);
    },
  );

  test('still gives way to a complete old wallet', async () => {
    install({ seed: 'plaintext' });
    mockDevice.keychain.set(`${SERVICE}encryptedMnemonic`, ABANDONED);
    mockDevice.keychain.set(`${SERVICE}mnemonic`, SEED);
    mockDevice.keychain.set(`${SERVICE}pin`, PIN_HASHES.raw);
    expect(await unlock()).toBe('pin');
  });
});

// One keychain call at a time goes wrong while the seed is being re-locked.
// Whatever happens, the wallet must open after a restart.
describe('a keychain fault while moving to biometrics', () => {
  const FAULTS = {
    read: ['fails', 'does nothing'],
    write: ['fails', 'fails after landing', 'does nothing'],
  };

  // Runs `action` from the state `setup` leaves, once per call it makes and way
  // that call can fail, then `check`s what is left.
  async function withEveryFault(setup, action, check) {
    const calls = [];
    await setup();
    mockDevice.fault = (op, key) => {
      calls.push([op, key]);
    };
    await action();
    for (const [index, [op, key]] of calls.entries())
      for (const fault of FAULTS[op]) {
        await setup();
        let count = 0;
        mockDevice.fault = () => (count++ === index ? fault : null);
        const result = await action();
        mockDevice.fault = null;
        await check(result, `${op} ${key} #${index} ${fault}`);
      }
    return calls.map(call => call.join(' '));
  }

  // SETA-F34: a failed seed read used to mark the migration as done.
  test.each(Object.keys(PIN_HASHES))(
    'an old plaintext wallet still migrates later (%s pinHash)',
    async pinHash => {
      const failures = [];
      let app;
      const calls = await withEveryFault(
        async () => {
          install({
            seed: 'plaintext',
            settings: BIOMETRIC_ON,
            pinHash: PIN_HASHES[pinHash],
          });
          app = await launch();
        },
        async () => {
          await app.useBiometrics();
          await app.close();
        },
        async (_, name) => {
          const next = await unlock();
          if (next !== 'biometric') failures.push({ name, next });
        },
      );
      expect(failures).toEqual([]);
      expect(calls).toContain('read encryptedMnemonic');
      expect(calls).toContain('write biometricEncryptionKey');
    },
  );

  // SETA-F35: the seed used to be locked with a key that was never stored.
  test('switching from a PIN never strands the seed', async () => {
    const failures = [];
    const calls = await withEveryFault(
      () => install({ seed: 'labelled v3, PIN', settings: PIN_ON }),
      () => handleLoginSecuritySwitch(SEED, '', 'biometric'),
      async (result, name) => {
        const next = await unlock();
        const isKeyLost =
          name.startsWith('write biometricEncryptionKey') &&
          !name.endsWith('landing');
        if (
          !['pin', 'biometric'].includes(next) ||
          (result === true && next !== 'biometric') ||
          (isKeyLost && (result !== false || next !== 'pin'))
        )
          failures.push({ name, result, next });
      },
    );
    expect(failures).toEqual([]);
    expect(calls).toContain('write biometricEncryptionKey');
  });
});
