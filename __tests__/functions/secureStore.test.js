/* eslint-env jest */
// Focused unit tests for the onboarding-wipe keychain work:
//  - wipeStaleWalletKeychain: the scrub must delete every stale previous-wallet
//    secure-store item (NWC seed + connection data, biometric key, login-security
//    mode, and legacy pre-migration pin/mnemonic under both keychain services)
//    while always keeping the freshly written pinHash + encryptedMnemonic AND
//    the wipe re-arm marker. Custody accounts live in AsyncStorage (localStorage),
//    so the keychain scrub correctly leaves them alone.
//  - arm/is/disarmWipeInProgress: the keychain-backed wipeInProgress marker that
//    re-arms a failed/killed wipe on the next launch. Must survive the scrub,
//    fail closed when unreadable, and disarm must verify the delete really
//    happened (iOS deleteItemAsync ignores the SecItemDelete status).

jest.mock('expo-secure-store', () => ({
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 'AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY',
  deleteItemAsync: jest.fn(async () => true),
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => true),
}));

jest.mock('../../app/functions/localStorage', () => ({
  getLocalStorageItem: jest.fn(async () => null),
  removeAllLocalData: jest.fn(async () => true),
  setLocalStorageItem: jest.fn(async () => true),
}));

jest.mock('../../app/functions/crashlyticsLogs', () => ({
  crashlyticsLogReport: jest.fn(),
  crashlyticsRecordErrorReport: jest.fn(),
}));

const {
  wipeStaleWalletKeychain,
  armWipeInProgress,
  isWipeInProgress,
  disarmWipeInProgress,
  WIPE_IN_PROGRESS_KEY,
} = require('../../app/functions/secureStore');
const {
  deleteItemAsync,
  getItemAsync,
  setItemAsync,
} = require('expo-secure-store');
const {
  BIOMETRIC_KEY,
  LOGIN_SECURITY_MODE_TYPE_KEY,
  NWC_SECURE_STORE_KEY,
  NWC_SECURE_STORE_MNEMOINC,
} = require('../../app/constants');

const SHARED_KEYCHAIN_SERVICE = '38WX44YTA6.com.blitzwallet.SharedKeychain';

describe('wipeStaleWalletKeychain', () => {
  afterAll(() => getItemAsync.mockImplementation(async () => null));

  beforeEach(() => {
    jest.clearAllMocks();
    getItemAsync.mockImplementation(async () => null);
  });

  test('deletes every stale key and never pinHash or encryptedMnemonic', async () => {
    await expect(wipeStaleWalletKeychain()).resolves.toBe(true);

    const keychainOptions = expect.objectContaining({
      keychainService: SHARED_KEYCHAIN_SERVICE,
    });

    expect(deleteItemAsync).toHaveBeenCalledTimes(8);
    for (const key of [
      BIOMETRIC_KEY,
      LOGIN_SECURITY_MODE_TYPE_KEY,
      NWC_SECURE_STORE_MNEMOINC,
      NWC_SECURE_STORE_KEY,
    ]) {
      expect(deleteItemAsync).toHaveBeenCalledWith(key, keychainOptions);
    }
    // Legacy pre-migration entries under both the default service and the
    // shared keychain service (V1 migration + V2 migration).
    expect(deleteItemAsync).toHaveBeenCalledWith('pin');
    expect(deleteItemAsync).toHaveBeenCalledWith('mnemonic');
    expect(deleteItemAsync).toHaveBeenCalledWith('pin', keychainOptions);
    expect(deleteItemAsync).toHaveBeenCalledWith('mnemonic', keychainOptions);

    const deletedKeys = deleteItemAsync.mock.calls.map(([key]) => key);
    expect(deletedKeys).not.toContain('pinHash');
    expect(deletedKeys).not.toContain('encryptedMnemonic');
    // The wipe re-arm marker must survive the scrub: a failure AFTER the scrub
    // (re-init, process kill) still needs it armed for the next launch.
    expect(deletedKeys).not.toContain(WIPE_IN_PROGRESS_KEY);
  });

  // An unfinished wipe re-runs on a later launch, when the wallet may have been
  // switched to biometrics or security off: deleting these would lock it forever.
  test.each([
    [
      'locked with biometrics',
      JSON.stringify({ v: 3, ct: 'x', login: 'biometric' }),
      true,
    ],
    [
      'v3 that does not say what locks it',
      JSON.stringify({ v: 3, ct: 'x' }),
      true,
    ],
    ['CryptoJS that does not say what locks it', 'U2FsdGVkX1abc', true],
    ['in plaintext (security off)', 'abandon ability able', true],
    [
      'locked with a PIN',
      JSON.stringify({ v: 3, ct: 'x', login: 'pin' }),
      false,
    ],
    [
      'locked with a passkey',
      JSON.stringify({ v: 3, ct: 'x', kdf: 'webauthn-prf' }),
      false,
    ],
  ])('a seed %s: biometric key and login mode', async (_, seed, keeps) => {
    getItemAsync.mockImplementation(async key =>
      key === 'encryptedMnemonic' ? seed : null,
    );
    await expect(wipeStaleWalletKeychain()).resolves.toBe(true);
    const deleted = deleteItemAsync.mock.calls.map(([key]) => key);
    expect(deleted.includes(BIOMETRIC_KEY)).toBe(!keeps);
    expect(deleted.includes(LOGIN_SECURITY_MODE_TYPE_KEY)).toBe(!keeps);
    expect(deleted).toContain(NWC_SECURE_STORE_KEY);
  });

  test('an unreadable seed deletes nothing, so the wipe is retried', async () => {
    getItemAsync.mockRejectedValue(new Error('keychain locked'));
    await expect(wipeStaleWalletKeychain()).resolves.toBe(false);
    expect(deleteItemAsync).not.toHaveBeenCalled();
  });

  test('returns false when a deleteItemAsync call rejects', async () => {
    deleteItemAsync.mockRejectedValueOnce(new Error('keychain unavailable'));

    await expect(wipeStaleWalletKeychain()).resolves.toBe(false);
  });
});

describe('wipe re-arm marker (wipeInProgress)', () => {
  const keychainOptions = expect.objectContaining({
    keychainService: SHARED_KEYCHAIN_SERVICE,
  });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('armWipeInProgress writes the marker to the shared keychain', async () => {
    await expect(armWipeInProgress()).resolves.toBe(true);
    expect(setItemAsync).toHaveBeenCalledWith(
      WIPE_IN_PROGRESS_KEY,
      'true',
      keychainOptions,
    );
  });

  test('armWipeInProgress returns false when the keychain write fails', async () => {
    setItemAsync.mockRejectedValueOnce(new Error('keychain unavailable'));

    await expect(armWipeInProgress()).resolves.toBe(false);
  });

  test('isWipeInProgress returns true while the marker is present', async () => {
    getItemAsync.mockResolvedValueOnce('true');

    await expect(isWipeInProgress()).resolves.toBe(true);
  });

  test('isWipeInProgress returns false when the marker is absent', async () => {
    getItemAsync.mockResolvedValueOnce(null);

    await expect(isWipeInProgress()).resolves.toBe(false);
  });

  test('isWipeInProgress non blocking when the keychain read throws', async () => {
    getItemAsync.mockRejectedValue(new Error('device locked'));

    await expect(isWipeInProgress()).resolves.toBe(false);
    getItemAsync.mockResolvedValue(null);
  });

  test('isWipeInProgress retries a failed marker read', async () => {
    getItemAsync
      .mockRejectedValueOnce(new Error('device locked'))
      .mockResolvedValueOnce('true');

    await expect(isWipeInProgress()).resolves.toBe(true);
  });

  test('disarmWipeInProgress deletes the marker and verifies removal', async () => {
    getItemAsync.mockResolvedValueOnce(null);

    await expect(disarmWipeInProgress()).resolves.toBe(true);
    expect(deleteItemAsync).toHaveBeenCalledWith(
      WIPE_IN_PROGRESS_KEY,
      keychainOptions,
    );
    expect(getItemAsync).toHaveBeenCalledWith(
      WIPE_IN_PROGRESS_KEY,
      keychainOptions,
    );
  });

  test('disarmWipeInProgress returns false when the marker survives the delete', async () => {
    // deleteItemAsync on iOS resolves even when SecItemDelete failed, so the
    // verification read still sees the marker: the wipe must report failure.
    getItemAsync.mockResolvedValueOnce('true');

    await expect(disarmWipeInProgress()).resolves.toBe(false);
  });

  test('disarmWipeInProgress returns false when the delete rejects', async () => {
    deleteItemAsync.mockRejectedValueOnce(new Error('keychain unavailable'));

    await expect(disarmWipeInProgress()).resolves.toBe(false);
  });

  test('disarmWipeInProgress returns false when the verification read throws', async () => {
    getItemAsync.mockRejectedValueOnce(new Error('device locked'));

    await expect(disarmWipeInProgress()).resolves.toBe(false);
  });
});

// A legacy copy must never run on an unread destination, and a failed
// migration must be reported so startup does not show onboarding over it.
describe('legacy migrations with failing reads', () => {
  const {
    runPinAndMnemoicMigration,
    runSecureStoreMigrationV2,
  } = require('../../app/functions/secureStore');

  beforeEach(() => {
    jest.clearAllMocks();
    getItemAsync.mockReset();
    getItemAsync.mockImplementation(async () => null);
  });

  describe.each([
    ['V1', runPinAndMnemoicMigration],
    ['V2', runSecureStoreMigrationV2],
  ])('%s', (_, run) => {
    test('reports failure when the legacy source cannot be read', async () => {
      getItemAsync.mockRejectedValue(new Error('locked'));
      await expect(run()).resolves.toBe(false);
    });

    test('never copies over a destination it could not read', async () => {
      getItemAsync.mockImplementation(async key => {
        if (key === 'encryptedMnemonic') throw new Error('locked');
        return key === 'mnemonic' ? 'legacy seed' : null;
      });
      await expect(run()).resolves.toBe(false);
      expect(setItemAsync).not.toHaveBeenCalled();
      expect(deleteItemAsync).not.toHaveBeenCalled();
    });

    test('reports success when there is nothing to migrate', async () => {
      await expect(run()).resolves.toBe(true);
    });
  });
});

// Old builds saved a seed as soon as the welcome screen opened. An iOS
// reinstall keeps the keychain but loses the migration flags, so the copy can
// run again next to a real wallet.
describe('legacy migrations next to an existing wallet', () => {
  const {
    runPinAndMnemoicMigration,
    runSecureStoreMigrationV2,
  } = require('../../app/functions/secureStore');
  const fields = { salt: 'aa', iv: 'bb', ct: 'cc' };
  const ENCRYPTED = {
    evpkdf: 'U2FsdGVkX1+cmVhbCB3YWxsZXQ=',
    v2: JSON.stringify({ v: 2, ...fields }),
    v3: JSON.stringify({
      v: 3,
      alg: 'aes-256-gcm',
      kdf: 'argon2id',
      tag: 'dd',
      ...fields,
    }),
  };
  const id = (key, options) => `${options?.keychainService ?? 'app'}:${key}`;
  const destination = `${SHARED_KEYCHAIN_SERVICE}:encryptedMnemonic`;
  let store;

  beforeEach(() => {
    jest.clearAllMocks();
    store = new Map();
    getItemAsync.mockImplementation(
      async (key, options) => store.get(id(key, options)) ?? null,
    );
    setItemAsync.mockImplementation(async (key, value, options) => {
      store.set(id(key, options), value);
    });
    deleteItemAsync.mockImplementation(async (key, options) => {
      store.delete(id(key, options));
    });
  });

  afterAll(() => {
    getItemAsync.mockImplementation(async () => null);
    setItemAsync.mockImplementation(async () => true);
    deleteItemAsync.mockImplementation(async () => true);
  });

  describe.each([
    ['V1', runPinAndMnemoicMigration, 'app:mnemonic'],
    ['V2', runSecureStoreMigrationV2, `${SHARED_KEYCHAIN_SERVICE}:mnemonic`],
  ])('%s', (_, run, source) => {
    test.each(Object.keys(ENCRYPTED))(
      'a leftover seed never replaces a %s wallet',
      async format => {
        store.set(source, 'leftover seed');
        store.set(destination, ENCRYPTED[format]);
        await expect(run()).resolves.toBe(true);
        expect(store.get(destination)).toBe(ENCRYPTED[format]);
        expect(store.has(source)).toBe(false);
      },
    );

    test.each([null, '{"v":3', 'older plaintext seed'])(
      'still copies when the destination holds %p',
      async existing => {
        store.set(source, 'legacy seed');
        if (existing) store.set(destination, existing);
        await expect(run()).resolves.toBe(true);
        expect(store.get(destination)).toBe('legacy seed');
      },
    );
  });
});
