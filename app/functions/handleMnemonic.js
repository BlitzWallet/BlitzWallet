import { validateMnemonic } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english';
import { AES, Utf8 } from 'crypto-es';
import crypto, { argon2 as argon2KDF } from 'react-native-quick-crypto';
import {
  BIOMETRIC_KEY,
  LOGIN_SECUITY_MODE_KEY,
  LOGIN_SECURITY_MODE_TYPE_KEY,
} from '../constants';
import {
  deleteItem,
  MIGRATION_FLAG,
  retrieveData,
  SECURE_MIGRATION_V2_FLAG,
  storeData,
} from './secureStore';
import * as SecureStorage from 'expo-secure-store';
import {
  readLocalStorageItem,
  removeLocalStorageItem,
  setLocalStorageItem,
} from './localStorage';
import { decryptGCM, encryptGCM, isGcmV3, parseKdfParams } from './gcmEnvelope';
import { crashlyticsLogReport } from './crashlyticsLogs';
import sha256Hash from './hash';

const ARGON2_SALT_BYTES = 16;
const ARGON2_KEY_LEN = 32;
const ARGON2_PARAMS = { memory: 19456, passes: 2, parallelism: 1 }; // OWASP baseline (was 16384)
// Binds the v3 mnemonic envelope to this storage context so it can't be
// replayed into another field (mirrors custodyAccountsCrypto's AAD).
export const MNEMONIC_AAD = Buffer.from('blitz.encryptedMnemonic.v3', 'utf8');
// Login-critical KDF bounds: a tampered m/t/p must not be able to make login
// allocate unbounded Argon2 memory (OOM at cold start bricks login) or pick
// degenerate parameters. Ceiling sized for low-end devices (legit params are
// 19456 KiB, so 64 MiB leaves ample margin).
const MNEMONIC_KDF_BOUNDS = { minMemoryKiB: 8 * 1024, maxMemoryKiB: 64 * 1024 };
// Non-secret marker written to `pinHash`. Not JSON, so `needsToBeMigrated`
// (JSON.parse succeeds ⇒ raw-PIN artifact) stays false for PIN-secured users.
export const PIN_MARKER = 'pin-secured';

function argon2Async(password, salt, params) {
  return new Promise((resolve, reject) =>
    argon2KDF(
      'argon2id',
      {
        message: password,
        nonce: salt,
        tagLength: ARGON2_KEY_LEN,
        ...params,
      },
      (err, key) => (err ? reject(err) : resolve(key)),
    ),
  );
}

async function retryRead(key, isDone) {
  let result;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if (attempt) await new Promise(resolve => setTimeout(resolve, 100));
    result = await retrieveData(key);
    if (isDone(result)) break;
  }
  return result;
}

// Reads a value back after writing it. The read-back, not the write's own
// result, decides whether a switch happened: a write can report an error after
// landing. A read error or empty result is retried. `didWork: false` afterwards
// means the outcome is unknown, never that the write failed.
export function readBack(key) {
  return retryRead(key, result => result.didWork && !!result.value);
}

// For reads where "nothing stored" is a real answer. Throws when the value
// cannot be read, so a failure is never taken for absence.
async function readStored(key) {
  const result = await retryRead(key, r => r.didWork);
  if (!result.didWork) throw new Error(`Unable to read ${key}`);
  return result.value;
}

// `login` ('pin' | 'biometric') records in the envelope itself which method
// opens it, so the single encryptedMnemonic write is what switches methods and
// the lock screen can never ask for a different one (resolveLoginSettings).
// Not secret and not authenticated: it only picks which lock screen to show.
async function encryptMnemonicV3(mnemonic, secret, login) {
  const salt = crypto.randomBytes(ARGON2_SALT_BYTES).toString('hex');
  const keyBuf = await argon2Async(
    secret,
    Buffer.from(salt, 'hex'),
    ARGON2_PARAMS,
  );
  const envelope = encryptGCM(
    mnemonic,
    { key: keyBuf, salt, params: ARGON2_PARAMS },
    MNEMONIC_AAD,
  );
  return JSON.stringify({ ...JSON.parse(envelope), login });
}

// Both envelope decrypts return false when the cipher rejects the key (wrong
// secret), and throw only when the secret was never tested (bad KDF params,
// Argon2 failure such as out-of-memory).
async function decryptMnemonicV3(envelope, secret) {
  const env = JSON.parse(envelope);
  const params = parseKdfParams(env, MNEMONIC_KDF_BOUNDS);
  const keyBuf = await argon2Async(
    secret,
    Buffer.from(env.salt, 'hex'),
    params,
  );
  try {
    return decryptGCM(envelope, keyBuf, MNEMONIC_AAD);
  } catch {
    return false;
  }
}

async function decryptMnemonicArgon2(cipherText, pinString) {
  const { salt, iv, ct } = JSON.parse(cipherText);
  // m/t/p are attacker-influenced on a v2 read too: bound them exactly like v3
  // (absent ⇒ legacy 16384 fallback — the backward-compat hinge).
  const params = parseKdfParams(JSON.parse(cipherText), MNEMONIC_KDF_BOUNDS);
  const keyBuf = await argon2Async(pinString, Buffer.from(salt, 'hex'), params);
  try {
    const decipher = crypto.createDecipheriv(
      'aes-256-cbc',
      keyBuf,
      Buffer.from(iv, 'hex'),
    );
    return Buffer.concat([
      decipher.update(Buffer.from(ct, 'base64')),
      decipher.final(),
    ]).toString('utf8');
  } catch {
    return false;
  }
}

// Decrypts any format: the seed, false when the secret is wrong, null when the
// value is not something a secret opens. Builds up to v0.7.14 could encrypt an
// already encrypted seed again under the same secret, so what comes out may
// need opening once more. Callers must still validateMnemonic the result.
async function decryptWithSecret(value, secret) {
  let result;
  if (isV3MnemonicFormat(value)) {
    result = await decryptMnemonicV3(value, secret);
  } else if (isArgon2Format(value)) {
    result = await decryptMnemonicArgon2(value, secret);
  } else if (isLegacyEvpKDF(value)) {
    result = decryptMnemonic(value, secret);
  } else {
    return null;
  }
  return isEncryptedMnemonicFormat(result)
    ? decryptWithSecret(result, secret)
    : result;
}

export function isArgon2Format(cipherText) {
  try {
    const p = JSON.parse(cipherText);
    return (
      p?.v === 2 &&
      typeof p.salt === 'string' &&
      typeof p.iv === 'string' &&
      typeof p.ct === 'string'
    );
  } catch {
    return false;
  }
}

export function isV3MnemonicFormat(value) {
  return isGcmV3(value);
}

// Web wallet locked by a passkey (passkeyMnemonic.js). isGcmV3 defaults to
// kdf 'argon2id', so isV3MnemonicFormat never matches this envelope and the
// password path never runs Argon2 on it.
export function isPasskeyMnemonicFormat(value) {
  return isGcmV3(value, 'aes-256-gcm', 'webauthn-prf');
}

export function isLegacyEvpKDF(value) {
  return typeof value === 'string' && value.startsWith('U2FsdGVkX1');
}

export function isEncryptedMnemonicFormat(value) {
  return (
    isV3MnemonicFormat(value) ||
    isArgon2Format(value) ||
    isLegacyEvpKDF(value) ||
    isPasskeyMnemonicFormat(value)
  );
}

// The method the stored seed itself proves, or null when only the settings and
// mode type hint at it. No build ever wrote a v2 envelope for biometrics.
function envelopeLogin(value) {
  if (isArgon2Format(value)) return 'pin';
  return envelopeLabel(value);
}

function envelopeLabel(value) {
  if (!isV3MnemonicFormat(value)) return null;
  const { login } = JSON.parse(value);
  return login === 'pin' || login === 'biometric' ? login : null;
}

// SHA-256 of the PIN that guards a plaintext seed, from either form old builds
// saved: the raw PIN array or its hash. null when `pinHash` verifies nothing
// (PIN_MARKER).
export function storedPinDigest(pinHash) {
  if (/^[0-9a-f]{64}$/.test(pinHash)) return pinHash;
  try {
    return Array.isArray(JSON.parse(pinHash)) ? sha256Hash(pinHash) : null;
  } catch {
    return null;
  }
}

// The stored login settings, corrected to the method that actually locks the
// seed: a switch that failed or was killed after its ciphertext write leaves
// them on the old method, where every correct PIN would count as wrong.
// Without proof in the envelope this is a best guess (see isMethodUncertain):
// the mode type first, which older builds saved before the settings.
// Returns `settings` itself when there is nothing to correct.
export function resolveLoginSettings(settings, encryptedMnemonic, modeType) {
  if (!isEncryptedMnemonicFormat(encryptedMnemonic)) {
    // Turning security off stored the seed in plaintext and then this mode type.
    // It outlives a reinstall, which the settings do not.
    return encryptedMnemonic &&
      modeType === 'plain' &&
      settings.isSecurityEnabled
      ? { ...settings, isSecurityEnabled: false }
      : settings;
  }
  if (isPasskeyMnemonicFormat(encryptedMnemonic)) return settings;
  const hint =
    modeType === 'pin' || modeType === 'biometric'
      ? modeType
      : settings.isBiometricEnabled
      ? 'biometric'
      : 'pin';
  const isBiometricEnabled =
    (envelopeLogin(encryptedMnemonic) ?? hint) === 'biometric';
  if (
    settings.isSecurityEnabled &&
    !!settings.isBiometricEnabled === isBiometricEnabled
  )
    return settings;
  return {
    isSecurityEnabled: true,
    isPinEnabled: !isBiometricEnabled,
    isBiometricEnabled,
  };
}

// Everything that decides which screen opens the wallet. Throws when something
// needed to decide cannot be read: guessing would show onboarding over an
// existing seed, or the wrong lock screen. A failed read of something the
// envelope already answers must not keep the user out.
export async function readLoginState() {
  const mnemonic = await readStored('encryptedMnemonic');
  const [mode, raw] = await Promise.allSettled([
    readStored(LOGIN_SECURITY_MODE_TYPE_KEY),
    readLocalStorageItem(LOGIN_SECUITY_MODE_KEY),
  ]);
  const modeType = mode.status === 'fulfilled' ? mode.value : null;

  // Unparseable settings are replaced by the defaults.
  let storedSettings = null;
  if (raw.status === 'fulfilled') {
    try {
      storedSettings = JSON.parse(raw.value);
    } catch {
      console.log('Corrupt stored security settings, using defaults');
    }
  }

  const answeredByEnvelope =
    !mnemonic || isPasskeyMnemonicFormat(mnemonic) || !!envelopeLogin(mnemonic);
  if (!answeredByEnvelope) {
    // A plaintext seed may have security off, which only the settings record.
    const hasModeHint = isV3MnemonicFormat(mnemonic) && !!modeType;
    if (raw.status === 'rejected' && !hasModeHint) throw raw.reason;
    if (!storedSettings && mode.status === 'rejected') throw mode.reason;
  }

  const settings = resolveLoginSettings(
    storedSettings ?? {
      isSecurityEnabled: true,
      isPinEnabled: modeType !== 'biometric',
      isBiometricEnabled: modeType === 'biometric',
    },
    mnemonic,
    modeType,
  );

  // Builds before June 2025 saved a seed before any PIN existed. Behind a PIN
  // lock it could never be opened, so an abandoned one is not a wallet. Every
  // other seed is, even when its pinHash marker was lost.
  const needsPin =
    settings.isSecurityEnabled &&
    !settings.isBiometricEnabled &&
    validateMnemonic(mnemonic || '', wordlist);
  const pinHash = needsPin ? await readStored('pinHash') : null;
  const hasWallet = !!mnemonic && (!needsPin || !!pinHash);

  // The lock screen then offers both methods. Without a `login` label the
  // settings and mode type prove nothing, even when they agree: a cut-short
  // switch, a deleted wallet or a June 2025 build left both on the wrong method.
  // The first unlock adds the label. A plaintext seed whose PIN can no longer be
  // checked can only be opened by locking it with biometrics.
  const isMethodUncertain = needsPin
    ? !!pinHash && !storedPinDigest(pinHash)
    : isEncryptedMnemonicFormat(mnemonic) &&
      !isPasskeyMnemonicFormat(mnemonic) &&
      !envelopeLogin(mnemonic);

  return {
    mnemonic,
    hasWallet,
    settings,
    storedSettings,
    isMethodUncertain,
  };
}

// Detected envelope version for the §8 decrypt-failure breadcrumb, letting
// support distinguish a genuine wrong secret from a downgrade (older build
// reading a v3 envelope) or a mode-switch crash artifact.
function detectEnvelopeVersion(value) {
  if (typeof value !== 'string' || !value) return 'unknown';
  if (isV3MnemonicFormat(value)) return 'v3';
  if (isArgon2Format(value)) return 'v2';
  if (isLegacyEvpKDF(value)) return 'evpkdf';
  if (validateMnemonic(value, wordlist)) return 'plaintext';
  return 'unknown';
}

// Awaited, CAS-guarded migration to the v3 envelope. Only overwrite
// `encryptedMnemonic` if it still equals the ciphertext we decrypted: without
// this, a migration in flight from login can land after (and clobber) a
// concurrent PIN change → the new PIN can't decrypt → lockout. Never throws to
// the caller — a failed write is logged and retried on the next login.
async function migrateMnemonicToV3(decrypted, secret, staleValue, login) {
  try {
    crashlyticsLogReport('v3 mnemonic migration start');
    const v3 = await encryptMnemonicV3(decrypted, secret, login);
    const current = await retrieveData('encryptedMnemonic');
    if (!current.didWork || current.value !== staleValue) {
      crashlyticsLogReport('v3 mnemonic migration skipped-concurrent-change');
      return;
    }
    await storeData('encryptedMnemonic', v3);
    const readback = await retrieveData('encryptedMnemonic');
    if (readback.didWork && readback.value === v3) {
      crashlyticsLogReport('v3 mnemonic migration migrated');
    } else {
      crashlyticsLogReport('v3 mnemonic migration write-failed');
    }
  } catch (err) {
    console.log(
      'v3 mnemonic migration write failed, will retry next login',
      err,
    );
    crashlyticsLogReport('v3 mnemonic migration write-failed');
  }
}

export async function generateAndStoreEncryptionKeyForMnemoinc() {
  try {
    const existingKey = await retrieveData(BIOMETRIC_KEY);
    // didWork:false is a READ ERROR (locked keychain, cancelled prompt,
    // invalidated biometric key) — not "not set up". expo-secure-store
    // resolves null for an absent key, so absence arrives as didWork:true +
    // empty value. Regenerating on an error would overwrite a possibly-good
    // key and orphan any existing encryptedMnemonic ciphertext under it
    // (permanent lockout when biometrics is the only login mode), so fail
    // closed and let the caller retry later.
    if (!existingKey.didWork) return false;
    if (existingKey.value) return existingKey.value;

    const key = crypto.randomBytes(32).toString('hex');

    const response = await storeData(BIOMETRIC_KEY, key, {
      requireAuthentication: true,
    });
    if (!response) throw new Error('Error saving with biometric');

    // Never lock the seed under a key that has not been proven readable.
    const saved = await retrieveData(BIOMETRIC_KEY);
    if (!saved.didWork || saved.value !== key)
      throw new Error('Unable to read back the biometric key');

    return key;
  } catch (err) {
    console.log('Error generating and storing encription key', err);
    return false;
  }
}

// true: stored and verified. false: the old value is still in place. null: the
// write could not be read back, so either may be in force.
export async function encryptAndStoreMnemonicWithBiometrics(mnemonic) {
  try {
    if (!validateMnemonic(mnemonic, wordlist)) return false;
    const key = await generateAndStoreEncryptionKeyForMnemoinc();
    if (!key) throw new Error('Unable to get encription key');

    // Refuse to clobber an encryptedMnemonic holding a DIFFERENT valid
    // plaintext seed — overwriting it would destroy the only copy of that
    // wallet's seed. Same-seed plaintext must stay allowed so a crashed
    // migration (marker missing) can resume via handleLoginSecuritySwitch.
    const existing = await retrieveData('encryptedMnemonic');
    if (!existing.didWork) throw new Error('Unable to read encryptedMnemonic');
    if (
      existing.value &&
      validateMnemonic(existing.value, wordlist) &&
      existing.value !== mnemonic
    ) {
      throw new Error(
        'Refusing to overwrite encryptedMnemonic holding a different seed',
      );
    }

    const cipherText = await encryptMnemonicV3(mnemonic, key, 'biometric');

    await storeData('encryptedMnemonic', cipherText);
    const readback = await readBack('encryptedMnemonic');
    if (!readback.didWork) return null;
    return readback.value === cipherText;
  } catch (err) {
    console.log('encrpt mnemoinc with biometric error', err);
    return false;
  }
}

// Tri-state return contract: the mnemonic string on success; null on a
// transient storage/auth/KDF failure (safe to retry later); false on a
// definitive failure (no biometric key stored, no ciphertext stored, wrong
// key or corrupt envelope). Callers must never treat either falsy value as
// "biometrics not enrolled" and re-run the setup path — that rotates
// BIOMETRIC_KEY and orphans this ciphertext (seed loss).
export async function decryptMnemonicWithBiometrics() {
  try {
    const key = await retrieveData(BIOMETRIC_KEY);

    if (!key.didWork) return null;
    const cipherText = await retrieveData('encryptedMnemonic');

    if (!cipherText.didWork) return null;
    if (!cipherText.value || !key.value) return false;

    const value = cipherText.value;
    const decrypted = await decryptWithSecret(value, key.value);

    // Decrypt-to-verify: crypto-es never validates PKCS7 padding, so a wrong
    // key on a legacy ciphertext can return truthy garbage; validateMnemonic
    // gates every format so corrupt-storage devices fail closed instead of
    // logging into a silent empty garbage-seed wallet.
    if (decrypted && validateMnemonic(decrypted, wordlist)) {
      if (!envelopeLabel(value)) {
        await migrateMnemonicToV3(decrypted, key.value, value, 'biometric');
      }
      return decrypted;
    }
    return false;
  } catch (err) {
    // The key was never tested (KDF failed): not evidence that it is wrong.
    console.log('decrypt mnemoinc with biometric error', err);
    return null;
  }
}

/**
 * stores mnemoinc with pin encription
/**
 * @param {Object} mnemionc - String of mnemoinc
 * @param {Object} pin - array of pin
 * @returns {Promise<boolean|null>} true: stored and verified. false: the old
 * value is still in place. null: the write could not be read back, so either
 * PIN may be in force.
 */
export async function storeMnemonicWithPinSecurity(mnemonic, pin) {
  try {
    if (!validateMnemonic(mnemonic, wordlist)) return false;
    const encrypted = await encryptMnemonicV3(
      mnemonic,
      JSON.stringify(pin),
      'pin',
    );
    // Ciphertext first, marker last: a crash between the two writes must never
    // leave the marker set over a stale ciphertext (that would send a correct
    // PIN down the decrypt path, fail, and count as wrong → lockout). With this
    // order a lost marker just self-heals on the next login. No PIN verifier is
    // stored — the Argon2+AES ciphertext already verifies the PIN (wrong PIN ⇒
    // GCM tag failure). PIN_MARKER only keeps needsToBeMigrated false.
    await storeData('encryptedMnemonic', encrypted);
    const readback = await readBack('encryptedMnemonic');
    if (!readback.didWork) return null;
    if (readback.value !== encrypted) return false;
    // The new PIN is now in force, so nothing below may report failure. A lost
    // marker self-heals on the next login.
    await storeData('pinHash', PIN_MARKER);
    return true;
  } catch (err) {
    console.log('error encrypting mnemonic with pin', err);
    return false;
  }
}
/**
 * decrypt mnemoinc with pin
/**
 * @param {Object} pin - String of pin
 * @returns {Promise<string|false|null>} Tri-state, like
 * decryptMnemonicWithBiometrics: the mnemonic on success; false when the PIN
 * was tested and is wrong; null when it could not be tested (storage read
 * failed, nothing or an unknown format stored, KDF failed). Only false may
 * count toward the wrong-PIN wipe.
 */
export async function decryptMnemonicWithPin(pin) {
  let version = 'unknown';
  try {
    const cipherText = await retrieveData('encryptedMnemonic');
    if (!cipherText.didWork) return null;

    const value = cipherText.value;
    version = detectEnvelopeVersion(value);
    const decrypted = await decryptWithSecret(value, pin);
    if (decrypted === null) return null;

    // Decrypt-to-verify: a wrong PIN yields a wrong key, which fails the GCM
    // tag (v3) or AES/PKCS7 padding (v2) ⇒ false.
    // validateMnemonic closes the remaining wrong-key-yet-valid-padding gap on
    // legacy formats and MUST gate the migration too: re-encrypting garbage
    // would overwrite the real ciphertext and lock the wallet out permanently.
    if (decrypted && validateMnemonic(decrypted, wordlist)) {
      if (!envelopeLabel(value)) {
        // Legacy v2/EvpKDF, or v3 from before the `login` label — migrate to
        // the authenticated v3 envelope that records its method.
        await migrateMnemonicToV3(decrypted, pin, value, 'pin');
      }
      // Best-effort scrub of any stale raw-PIN sha256 oracle; must not sink a
      // valid login (B2).
      storeData('pinHash', PIN_MARKER).catch(err =>
        console.log('pin marker write failed', err),
      );
      return decrypted;
    }
    crashlyticsLogReport(
      `mnemonic decrypt failed (envelope version: ${version})`,
    );
    return false;
  } catch (err) {
    console.log('decrypt mnemonic with pin error', err);
    crashlyticsLogReport(
      `mnemonic decrypt failed (envelope version: ${version})`,
    );
    return null;
  }
}

/**
 * Pay to a Liquid address using the most efficient available payment method
/**
 * @param {Object} mnemoinc - String of mnemoinc
 * @param {Object} pin - String of pin
 * @param {string} storageType - String of storage type (pin, biometric)
 * @returns {Promise<boolean|null>} true: switched. false: not switched. null:
 * unknown (see storeMnemonicWithPinSecurity).
 */
export async function handleLoginSecuritySwitch(mnemoinc, pin, storageType) {
  try {
    // Explicit branches only: an unknown/typo'd storageType must return false,
    // never silently encrypt under the biometric key.
    if (storageType === 'pin') {
      const response = await storeMnemonicWithPinSecurity(mnemoinc, pin);
      if (response === null) return null;
      if (!response) throw new Error('Unable to save pin with encription');
    } else if (storageType === 'biometric') {
      const response = await encryptAndStoreMnemonicWithBiometrics(mnemoinc);
      if (response === null) return null;
      if (!response) throw new Error('Unable to save mnemoinc with biometrics');
    } else {
      return false;
    }
    // Best effort: the seed is already locked with the new method, so this must
    // not turn the switch into a failure. Only a fallback for envelopes without
    // a `login` label.
    await storeData(LOGIN_SECURITY_MODE_TYPE_KEY, storageType);
    return true;
  } catch (error) {
    console.log('SecureStore Migration Error:', error);
    return false;
  }
}

export function decryptMnemonic(cipherText, pin) {
  try {
    const bytes = AES.decrypt(cipherText, pin);
    return bytes.toString(Utf8);
  } catch (err) {
    console.log('error decrypting mnemoinc', err);
    return false;
  }
}

export function encryptMnemonic(mnemonic, pin) {
  try {
    return AES.encrypt(mnemonic, pin).toString();
  } catch (err) {
    console.log('error encripting mnemonic', err);
  }
}

export async function resetTest() {
  deleteItem('pinHash');
  deleteItem('encryptedMnemonic');
  SecureStorage.deleteItemAsync('pin');
  SecureStorage.deleteItemAsync('mnemonic');
  removeLocalStorageItem(SECURE_MIGRATION_V2_FLAG);
  removeLocalStorageItem(MIGRATION_FLAG);
  setLocalStorageItem(
    LOGIN_SECUITY_MODE_KEY,
    JSON.stringify({
      isSecurityEnabled: true,
      isPinEnabled: true,
      isBiometricEnabled: false,
    }),
  );
}
