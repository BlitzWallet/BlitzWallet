import {
  getLocalStorageItem,
  removeAllLocalData,
  setLocalStorageItem,
} from './localStorage';
import { crashlyticsLogReport } from './crashlyticsLogs';
import {
  LOGIN_SECURITY_MODE_TYPE_KEY,
  NWC_SECURE_STORE_KEY,
  NWC_SECURE_STORE_MNEMOINC,
} from '../constants';
import { BIOMETRIC_KEY } from '../constants';
import {
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
  deleteItemAsync,
  getItemAsync,
  setItemAsync,
} from 'expo-secure-store';

// Any encrypted seed, whatever its version: CryptoJS (EvpKDF) ciphertext or a
// JSON envelope. Encrypted means onboarding finished, so it is always newer
// than a plaintext seed left behind by an old build.
function isEncryptedSeed(value) {
  if (typeof value !== 'string') return false;
  if (value.startsWith('U2FsdGVkX1')) return true;
  try {
    const p = JSON.parse(value);
    return typeof p?.v === 'number' && typeof p.ct === 'string';
  } catch {
    return false;
  }
}
const keychainService = '38WX44YTA6.com.blitzwallet.SharedKeychain';
export const MIGRATION_FLAG = 'secureStoreMigrationComplete';
export const SECURE_MIGRATION_V2_FLAG = 'secureStoreMigrationV2Complete';
export const WIPE_IN_PROGRESS_KEY = 'wipeInProgress';

const KEYCHAIN_OPTION = {
  keychainService: keychainService,
  keychainAccessible: AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
};

async function storeData(key, value, options = {}) {
  try {
    crashlyticsLogReport('Starting store data to secure store function');
    await setItemAsync(key, value, {
      ...KEYCHAIN_OPTION,
      ...options,
    });
    return true;
  } catch (error) {
    console.log(error, 'SECURE STORE ERROR');
    return false;
  }
}

async function retrieveData(key, options = {}) {
  try {
    crashlyticsLogReport('Starting retrive data from secure store function');

    const value = await getItemAsync(key, {
      ...KEYCHAIN_OPTION,
      ...options,
    });

    return { didWork: true, value };
  } catch (error) {
    console.log('Error storing data to secure store', error);
    return { didWork: false, value: false };
  }
}

async function terminateAccount() {
  try {
    crashlyticsLogReport('Starting termiate data from secure store function');

    await deleteItemAsync('pin');
    await deleteItemAsync('mnemonic');
    await deleteItemAsync('pin', KEYCHAIN_OPTION);
    await deleteItemAsync('mnemonic', KEYCHAIN_OPTION);
    await deleteItemAsync('pinHash', KEYCHAIN_OPTION);
    await deleteItemAsync('encryptedMnemonic', KEYCHAIN_OPTION);
    await deleteItemAsync(BIOMETRIC_KEY, KEYCHAIN_OPTION);
    await deleteItemAsync(LOGIN_SECURITY_MODE_TYPE_KEY, KEYCHAIN_OPTION);
    await deleteItemAsync(NWC_SECURE_STORE_MNEMOINC, KEYCHAIN_OPTION);
    await deleteItemAsync(NWC_SECURE_STORE_KEY, KEYCHAIN_OPTION);

    const didRemove = await removeAllLocalData();
    if (!didRemove) throw Error('not able to remove local storage data');

    return true;
  } catch (error) {
    return false;
  }
}

// True only when the seed itself proves that neither the biometric key nor the
// login mode is needed to open it. Onboarding always stores such a seed.
function isOpenedWithoutLoginKeys(seed) {
  if (!seed) return true;
  try {
    const { login, kdf } = JSON.parse(seed);
    return login === 'pin' || kdf === 'webauthn-prf';
  } catch {
    return false;
  }
}

async function wipeStaleWalletKeychain() {
  // Deletes the previous wallet's secure-store items during onboarding wipe.
  // Keeps pinHash + encryptedMnemonic — the PIN page just wrote them for the
  // NEW wallet (handleMnemonic.js storeMnemonicWithPinSecurity). Everything
  // else is stale previous-wallet data at wipe-time. deleteItemAsync is a no-op
  // for absent keys, so this is safe on a first-ever install.
  try {
    // An unfinished wipe re-runs on a later launch, when the seed may need them.
    const seed = await getItemAsync('encryptedMnemonic', KEYCHAIN_OPTION);
    const staleLoginKeys = isOpenedWithoutLoginKeys(seed)
      ? [BIOMETRIC_KEY, LOGIN_SECURITY_MODE_TYPE_KEY]
      : [];
    await Promise.all([
      ...staleLoginKeys.map(key => deleteItemAsync(key, KEYCHAIN_OPTION)),
      deleteItemAsync(NWC_SECURE_STORE_MNEMOINC, KEYCHAIN_OPTION),
      deleteItemAsync(NWC_SECURE_STORE_KEY, KEYCHAIN_OPTION),
      // Legacy pre-migration entries: default service (V1) + KEYCHAIN_OPTION (V2).
      // Removing them stops a re-armed startup migration from clobbering the new
      // encryptedMnemonic/pinHash (Finding 2).
      deleteItemAsync('pin'),
      deleteItemAsync('mnemonic'),
      deleteItemAsync('pin', KEYCHAIN_OPTION),
      deleteItemAsync('mnemonic', KEYCHAIN_OPTION),
    ]);
    return true;
  } catch (error) {
    console.log('wipeStaleWalletKeychain error', error);
    return false;
  }
}

// Re-arm marker for wipeLocalWalletData. Lives in the keychain (not
// AsyncStorage) so it survives removeAllLocalData clearing every AsyncStorage
// key mid-wipe. If the wipe fails or the process is killed before it
// disarms, the next launch re-runs the wipe instead of skipping it because
// route.params.shouldWipeLocalData is gone.
async function armWipeInProgress() {
  try {
    await setItemAsync(WIPE_IN_PROGRESS_KEY, 'true', KEYCHAIN_OPTION);
    return true;
  } catch (error) {
    // Best-effort: proceed unarmed (current behavior) rather than block the wipe.
    console.log('armWipeInProgress error', error);
    return false;
  }
}

async function isWipeInProgress() {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const value = await getItemAsync(WIPE_IN_PROGRESS_KEY, KEYCHAIN_OPTION);
      return value !== null;
    } catch (error) {
      console.log('isWipeInProgress error', error);
    }
  }
  // Still unreadable: don't block, and don't wipe local data on a guess.
  return false;
}

async function disarmWipeInProgress() {
  try {
    await deleteItemAsync(WIPE_IN_PROGRESS_KEY, KEYCHAIN_OPTION);
    // deleteItemAsync on iOS ignores the SecItemDelete status, so verify the
    // marker is really gone; a surviving marker would re-wipe the new wallet's
    // local data on the next launch.
    const stillThere = await getItemAsync(
      WIPE_IN_PROGRESS_KEY,
      KEYCHAIN_OPTION,
    );
    return stillThere === null;
  } catch (error) {
    console.log('disarmWipeInProgress error', error);
    return false;
  }
}

async function deleteItem(key) {
  try {
    crashlyticsLogReport('Starting delte item from secure store function');
    await deleteItemAsync(key, KEYCHAIN_OPTION);

    return true;
  } catch (error) {
    console.log('Error deleating item in secure store', error);
    return false;
  }
}

async function runPinAndMnemoicMigration() {
  try {
    const hasMigrated = await getLocalStorageItem(MIGRATION_FLAG);
    if (hasMigrated === 'true') {
      crashlyticsLogReport('SecureStore migration already completed');
      return true;
    }

    crashlyticsLogReport('Running SecureStore migration');

    const [oldPin, oldMnemonic] = await Promise.all([
      getItemAsync('pin'),
      getItemAsync('mnemonic'),
    ]);

    if (oldPin || oldMnemonic) {
      // Never overwrite an encrypted wallet: the legacy plaintext may be a
      // different, abandoned seed. Skip the copy but still clean up the stale
      // legacy source afterwards.
      // An unread destination may hold a newer envelope: never copy over it.
      const existing = await retrieveData('encryptedMnemonic');
      if (!existing.didWork) {
        throw new Error('Unable to read encryptedMnemonic; will retry');
      }
      const hasEncryptedDestination = isEncryptedSeed(existing.value);
      const shouldCopyMnemonic = !!oldMnemonic && !hasEncryptedDestination;

      const pinStored = oldPin ? await storeData('pinHash', oldPin) : true;
      const mnemonicStored = shouldCopyMnemonic
        ? await storeData('encryptedMnemonic', oldMnemonic)
        : true;
      // Only delete the legacy source-of-truth once the copy is confirmed
      // written; storeData swallows errors and returns false. If we deleted on
      // a failed write we'd destroy the only seed copy with no retry.
      if (!pinStored || !mnemonicStored) {
        throw new Error('SecureStore migration write failed; will retry');
      }
      // Readback-verify before deleting the source: write→verify→delete.
      if (oldPin) {
        const rb = await retrieveData('pinHash');
        if (!rb.didWork || rb.value !== oldPin) {
          throw new Error(
            'SecureStore migration pinHash readback failed; will retry',
          );
        }
      }
      if (shouldCopyMnemonic) {
        const rb = await retrieveData('encryptedMnemonic');
        if (!rb.didWork || rb.value !== oldMnemonic) {
          throw new Error(
            'SecureStore migration encryptedMnemonic readback failed; will retry',
          );
        }
      }
      if (oldPin) await deleteItemAsync('pin');
      // Delete the legacy mnemonic source whether we copied it or skipped it
      // due to an existing encrypted destination (stale survivor cleanup).
      if (oldMnemonic) await deleteItemAsync('mnemonic');
    }

    await setLocalStorageItem(MIGRATION_FLAG, 'true');
    crashlyticsLogReport('SecureStore migration completed successfully');
    return true;
  } catch (error) {
    console.log('SECURE STORE MIGRATION ERROR:', error);
    return false;
  }
}

async function runSecureStoreMigrationV2() {
  try {
    const hasMigrated = await getLocalStorageItem(SECURE_MIGRATION_V2_FLAG);
    if (hasMigrated === 'true') {
      crashlyticsLogReport('V2 SecureStore migration already completed');
      return true;
    }

    crashlyticsLogReport('Running V2 SecureStore migration');

    // Get unencrypted PIN and mnemonic (possibly migrated from old V1 already)
    const [plainPin, plainMnemonic] = await Promise.all([
      getItemAsync('pin', KEYCHAIN_OPTION),
      getItemAsync('mnemonic', KEYCHAIN_OPTION),
    ]);

    if (plainPin || plainMnemonic) {
      // An unread destination may hold a newer envelope: never copy over it.
      const existing = await retrieveData('encryptedMnemonic');
      if (!existing.didWork) {
        throw new Error('Unable to read encryptedMnemonic; will retry');
      }
      let hasNewerWallet = isEncryptedSeed(existing.value);
      if (!hasNewerWallet && existing.value && !plainPin) {
        // A seed without a PIN is an abandoned setup. Security off keeps the real
        // seed in plaintext, but that wallet always has a pinHash.
        const pinHash = await retrieveData('pinHash');
        if (!pinHash.didWork) {
          throw new Error('Unable to read pinHash; will retry');
        }
        hasNewerWallet = !!pinHash.value;
      }
      const shouldCopyMnemonic = !!plainMnemonic && !hasNewerWallet;
      const shouldCopyPin = !!plainPin;

      const pinStored = shouldCopyPin
        ? await storeData('pinHash', plainPin)
        : true;
      const mnemonicStored = shouldCopyMnemonic
        ? await storeData('encryptedMnemonic', plainMnemonic)
        : true;

      // Only delete once the copy is confirmed written (storeData returns false
      // on failure); otherwise a failed write would destroy the only seed copy.
      if (!pinStored || !mnemonicStored) {
        throw new Error('V2 SecureStore migration write failed; will retry');
      }

      if (shouldCopyPin) {
        const rb = await retrieveData('pinHash');
        if (!rb.didWork || rb.value !== plainPin) {
          throw new Error(
            'V2 SecureStore migration pinHash readback failed; will retry',
          );
        }
      }
      if (shouldCopyMnemonic) {
        const rb = await retrieveData('encryptedMnemonic');
        if (!rb.didWork || rb.value !== plainMnemonic) {
          throw new Error(
            'V2 SecureStore migration encryptedMnemonic readback failed; will retry',
          );
        }
      }

      // Delete old unencrypted values — lone survivors too, and skipped
      // mnemonics (stale survivor cleanup). Only delete what existed.
      if (plainPin) await deleteItem('pin');
      if (plainMnemonic) await deleteItem('mnemonic');
    }

    await setLocalStorageItem(SECURE_MIGRATION_V2_FLAG, 'true');
    crashlyticsLogReport('V2 SecureStore migration completed');
    return true;
  } catch (error) {
    console.log('SecureStore Migration V2 Error:', error);
    return false;
  }
}

export {
  retrieveData,
  storeData,
  terminateAccount,
  wipeStaleWalletKeychain,
  armWipeInProgress,
  isWipeInProgress,
  disarmWipeInProgress,
  deleteItem,
  runPinAndMnemoicMigration,
  runSecureStoreMigrationV2,
};
