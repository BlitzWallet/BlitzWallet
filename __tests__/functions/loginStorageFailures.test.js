// Mock the native module before any imports using Node.js crypto as a drop-in.
// The argon2 mock mirrors real argon2id in the one way that matters for KDF
// correctness: a different m/t/p parameter set yields a different key, with
// `passes` also driving the PBKDF2 iteration count. The legacy-param (no m/t/p)
// fallback therefore only decrypts if production actually derives with the
// legacy params — a wrong fallback produces a wrong key and a GCM/padding
// failure.
jest.mock('react-native-quick-crypto', () => {
  // 'crypto' is aliased → react-native-quick-crypto by Babel; 'node:crypto' bypasses that alias
  const nodeCrypto = require('node:crypto');
  // Must stay in sync with forgeKDF() below so forged ciphertexts decrypt.
  const deriveKey = (password, salt, params) =>
    nodeCrypto.pbkdf2Sync(
      password,
      Buffer.concat([
        salt,
        Buffer.from(
          `argon2id|m=${params.memory}|t=${params.passes}|p=${params.parallelism}`,
        ),
      ]),
      params.passes,
      32,
      'sha256',
    );
  return {
    __esModule: true,
    default: {
      randomBytes: n => nodeCrypto.randomBytes(n),
      createCipheriv: (...args) => nodeCrypto.createCipheriv(...args),
      createDecipheriv: (...args) => nodeCrypto.createDecipheriv(...args),
    },
    argon2: (_variant, opts, cb) => {
      const msg =
        typeof opts.message === 'string'
          ? Buffer.from(opts.message, 'utf8')
          : opts.message;
      cb(
        null,
        deriveKey(msg, opts.nonce, {
          memory: opts.memory,
          passes: opts.passes,
          parallelism: opts.parallelism,
        }),
      );
    },
  };
});

jest.mock('../../app/functions/secureStore', () => ({
  MIGRATION_FLAG: 'secureStoreMigrationComplete',
  SECURE_MIGRATION_V2_FLAG: 'secureStoreMigrationV2Complete',
  storeData: jest.fn(),
  retrieveData: jest.fn(),
  deleteItem: jest.fn(),
  runPinAndMnemoicMigration: jest.fn(),
  runSecureStoreMigrationV2: jest.fn(),
}));

jest.mock('expo-secure-store', () => ({ deleteItemAsync: jest.fn() }));

jest.mock('../../app/functions/localStorage', () => ({
  removeLocalStorageItem: jest.fn(),
  setLocalStorageItem: jest.fn(),
  readLocalStorageItem: jest.fn(),
}));

jest.mock('../../app/functions/hash', () => ({
  __esModule: true,
  default: str => `hash(${str})`,
}));

jest.mock('../../app/functions/crashlyticsLogs', () => ({
  crashlyticsLogReport: jest.fn(),
}));

jest.mock('../../app/constants', () => ({
  BIOMETRIC_KEY: 'biometricEncryptionKey',
  LOGIN_SECUITY_MODE_KEY: 'LOGIN_SECURITY_MODE',
  LOGIN_SECURITY_MODE_TYPE_KEY: 'LOGIN_SECURITY_MODE_TYPE',
}));

// Every storage read behind the lock screen and a method switch, failing.
const { storeData, retrieveData } = require('../../app/functions/secureStore');
const { readLocalStorageItem } = require('../../app/functions/localStorage');
const {
  readLoginState,
  resolveLoginSettings,
  storeMnemonicWithPinSecurity,
  encryptAndStoreMnemonicWithBiometrics,
  handleLoginSecuritySwitch,
} = require('../../app/functions/handleMnemonic');

const MNEMONIC =
  'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const PIN = [1, 2, 3, 4];
const TYPE_KEY = 'LOGIN_SECURITY_MODE_TYPE';
const BIO_KEY = 'biometricEncryptionKey';
const PIN_MODE = {
  isSecurityEnabled: true,
  isPinEnabled: true,
  isBiometricEnabled: false,
};
const BIOMETRIC_MODE = {
  isSecurityEnabled: true,
  isPinEnabled: false,
  isBiometricEnabled: true,
};

let store;
let failReads;
let failWrites;

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'log').mockImplementation(() => {});
  store = new Map();
  failReads = new Map(); // key -> how many reads fail
  failWrites = new Set();
  storeData.mockImplementation(async (key, value) => {
    if (failWrites.has(key)) return false;
    store.set(key, value);
    return true;
  });
  retrieveData.mockImplementation(async key => {
    const left = failReads.get(key) || 0;
    if (left) {
      failReads.set(key, left - 1);
      return { didWork: false, value: false };
    }
    return { didWork: true, value: store.get(key) ?? null };
  });
  readLocalStorageItem.mockResolvedValue(null);
});

const unlabelled = () => {
  const { login, ...rest } = JSON.parse(store.get('encryptedMnemonic'));
  return JSON.stringify(rest);
};

describe('readLoginState', () => {
  const dropSettings = () =>
    readLocalStorageItem.mockRejectedValue(new Error('disk'));

  it('throws when the seed stays unreadable, never reporting no wallet', async () => {
    failReads.set('encryptedMnemonic', Infinity);
    await expect(readLoginState()).rejects.toThrow();
  });

  it.each([
    ['mode type', () => failReads.set(TYPE_KEY, Infinity)],
    ['settings', dropSettings],
  ])('a labelled envelope opens without the %s', async (_, drop) => {
    await storeMnemonicWithPinSecurity(MNEMONIC, PIN);
    drop();
    expect((await readLoginState()).settings).toEqual(PIN_MODE);
  });

  it('a plaintext seed needs the settings: security may be off', async () => {
    store.set('encryptedMnemonic', MNEMONIC);
    dropSettings();
    await expect(readLoginState()).rejects.toThrow();
  });

  it('an unlabelled envelope needs one of the two hints', async () => {
    await storeMnemonicWithPinSecurity(MNEMONIC, PIN);
    store.set('encryptedMnemonic', unlabelled());
    dropSettings();
    store.set(TYPE_KEY, 'pin');
    expect((await readLoginState()).settings).toEqual(PIN_MODE);
    failReads.set(TYPE_KEY, Infinity);
    await expect(readLoginState()).rejects.toThrow();
  });

  it('an unlabelled envelope with no settings needs the mode type', async () => {
    await storeMnemonicWithPinSecurity(MNEMONIC, PIN);
    store.set('encryptedMnemonic', unlabelled());
    failReads.set(TYPE_KEY, Infinity);
    await expect(readLoginState()).rejects.toThrow();
  });

  it.each(['encryptedMnemonic', TYPE_KEY])(
    'retries one failed %s read',
    async key => {
      await storeMnemonicWithPinSecurity(MNEMONIC, PIN);
      failReads.set(key, 1);
      expect((await readLoginState()).settings).toEqual(PIN_MODE);
    },
  );

  it('reports no wallet only after a successful empty read', async () => {
    expect((await readLoginState()).mnemonic).toBeNull();
  });

  it('a missing seed is no wallet, even with its marker left behind', async () => {
    store.set('pinHash', 'pin-secured');
    expect((await readLoginState()).hasWallet).toBe(false);
  });

  it('corrects stale settings from the envelope label', async () => {
    await encryptAndStoreMnemonicWithBiometrics(MNEMONIC);
    readLocalStorageItem.mockResolvedValue(JSON.stringify(PIN_MODE));
    const state = await readLoginState();
    expect(state.settings).toEqual(BIOMETRIC_MODE);
    expect(state.storedSettings).toEqual(PIN_MODE);
  });

  it('uses the stored mode type for an envelope from the older build', async () => {
    // The old build was cut short after writing the mode type: settings stale.
    await encryptAndStoreMnemonicWithBiometrics(MNEMONIC);
    store.set('encryptedMnemonic', unlabelled());
    store.set(TYPE_KEY, 'biometric');
    readLocalStorageItem.mockResolvedValue(JSON.stringify(PIN_MODE));
    expect((await readLoginState()).settings).toEqual(BIOMETRIC_MODE);
  });

  it('ignores the mode type when the envelope is labelled', () => {
    return storeMnemonicWithPinSecurity(MNEMONIC, PIN).then(() =>
      expect(
        resolveLoginSettings(
          PIN_MODE,
          store.get('encryptedMnemonic'),
          'biometric',
        ),
      ).toBe(PIN_MODE),
    );
  });
});

// Builds before June 2025 saved a seed when the welcome screen opened, before
// any PIN existed. A PIN lock over it could never be opened.
describe('readLoginState hasWallet', () => {
  const settings = value =>
    readLocalStorageItem.mockResolvedValue(JSON.stringify(value));

  it('is false with nothing stored', async () => {
    expect((await readLoginState()).hasWallet).toBe(false);
  });

  it('is false for a plaintext seed that never got a PIN', async () => {
    store.set('encryptedMnemonic', MNEMONIC);
    expect((await readLoginState()).hasWallet).toBe(false);
  });

  it('is true for a plaintext seed with its PIN', async () => {
    store.set('encryptedMnemonic', MNEMONIC);
    store.set('pinHash', JSON.stringify(PIN));
    expect((await readLoginState()).hasWallet).toBe(true);
  });

  it('throws when the PIN of a plaintext seed cannot be read', async () => {
    store.set('encryptedMnemonic', MNEMONIC);
    failReads.set('pinHash', Infinity);
    await expect(readLoginState()).rejects.toThrow();
  });

  it.each([
    ['security off', { ...PIN_MODE, isSecurityEnabled: false }],
    ['biometrics', BIOMETRIC_MODE],
  ])('is true for a plaintext seed with %s and no PIN', async (_, mode) => {
    store.set('encryptedMnemonic', MNEMONIC);
    settings(mode);
    expect((await readLoginState()).hasWallet).toBe(true);
  });

  it.each([
    ['lost', () => store.delete('pinHash')],
    ['unreadable', () => failReads.set('pinHash', Infinity)],
  ])('is true for an encrypted seed with a %s pinHash', async (_, drop) => {
    await storeMnemonicWithPinSecurity(MNEMONIC, PIN);
    drop();
    expect((await readLoginState()).hasWallet).toBe(true);
  });

  it('is true for a value in an unknown format', async () => {
    store.set('encryptedMnemonic', '{"v":9}');
    expect((await readLoginState()).hasWallet).toBe(true);
  });
});

// Without the `login` label nothing stored proves which method locks the seed:
// a cut-short switch or a deleted wallet can leave the settings and the mode
// type agreeing on the wrong one.
describe('readLoginState isMethodUncertain', () => {
  const read = async (envelope, settings, modeType) => {
    store.set('encryptedMnemonic', envelope);
    if (modeType) store.set('LOGIN_SECURITY_MODE_TYPE', modeType);
    readLocalStorageItem.mockResolvedValue(JSON.stringify(settings));
    return (await readLoginState()).isMethodUncertain;
  };
  const envelope = async withLabel => {
    await storeMnemonicWithPinSecurity(MNEMONIC, PIN);
    const { login, ...rest } = JSON.parse(store.get('encryptedMnemonic'));
    return JSON.stringify(withLabel ? { ...rest, login } : rest);
  };

  it.each([
    ['PIN settings, biometric mode', PIN_MODE, 'biometric'],
    ['biometric settings, PIN mode', BIOMETRIC_MODE, 'pin'],
    ['matching PIN', PIN_MODE, 'pin'],
    ['matching biometrics', BIOMETRIC_MODE, 'biometric'],
    ['no stored mode', PIN_MODE, null],
  ])('unlabelled envelope, %s', async (_, settings, mode) => {
    expect(await read(await envelope(false), settings, mode)).toBe(true);
  });

  it('is false for a labelled envelope, whatever the settings say', async () => {
    expect(await read(await envelope(true), BIOMETRIC_MODE, 'biometric')).toBe(
      false,
    );
  });
});

describe('PIN write', () => {
  it('returns null, not false, when the write cannot be read back', async () => {
    failReads.set('encryptedMnemonic', Infinity);
    expect(await storeMnemonicWithPinSecurity(MNEMONIC, PIN)).toBeNull();
    expect(await handleLoginSecuritySwitch(MNEMONIC, PIN, 'pin')).toBeNull();
  });

  it('returns false when the write is verifiably absent', async () => {
    failWrites.add('encryptedMnemonic');
    expect(await storeMnemonicWithPinSecurity(MNEMONIC, PIN)).toBe(false);
  });

  it.each([
    ['unwritable', () => failWrites.add('pinHash')],
    ['unreadable', () => failReads.set('pinHash', Infinity)],
  ])('succeeds with an %s pinHash once the seed is verified', async (_, f) => {
    f();
    expect(await storeMnemonicWithPinSecurity(MNEMONIC, PIN)).toBe(true);
  });
});

describe('biometric write', () => {
  it('never overwrites when the existing seed cannot be read', async () => {
    store.set('encryptedMnemonic', MNEMONIC);
    store.set(BIO_KEY, 'key');
    failReads.set('encryptedMnemonic', 1);
    expect(await encryptAndStoreMnemonicWithBiometrics(MNEMONIC)).toBe(false);
    expect(store.get('encryptedMnemonic')).toBe(MNEMONIC);
  });

  it('never locks the seed under a key it could not read back', async () => {
    store.set('encryptedMnemonic', 'old');
    storeData.mockImplementation(async (key, value) => {
      store.set(key, value);
      if (key === BIO_KEY) failReads.set(BIO_KEY, Infinity);
      return true;
    });
    expect(await encryptAndStoreMnemonicWithBiometrics(MNEMONIC)).toBe(false);
    expect(store.get('encryptedMnemonic')).toBe('old');
  });

  it('returns null when the ciphertext cannot be read back', async () => {
    store.set(BIO_KEY, 'key');
    storeData.mockImplementation(async (key, value) => {
      store.set(key, value);
      if (key === 'encryptedMnemonic')
        failReads.set('encryptedMnemonic', Infinity);
      return true;
    });
    expect(await encryptAndStoreMnemonicWithBiometrics(MNEMONIC)).toBeNull();
  });

  it.each(['', null, 'not a seed'])('refuses to store %p', async value => {
    store.set('encryptedMnemonic', 'old');
    expect(await encryptAndStoreMnemonicWithBiometrics(value)).toBe(false);
    expect(store.get('encryptedMnemonic')).toBe('old');
  });
});
