// Web shim for expo-secure-store: an IndexedDB key/value store.
// Only ciphertext, pinHash and mode flags are ever stored here — the mnemonic
// is already password-encrypted (Argon2id -> AES) before it reaches storage.
const DB_NAME = 'blitz-secure-store';
const STORE = 'kv';

export const AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY =
  'afterFirstUnlockThisDeviceOnly';
export const WHEN_UNLOCKED = 'whenUnlocked';

let dbPromise = null;
function getDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    // Never keep a failed or closed connection: the next call must reopen, or
    // every later read fails until the page is reloaded.
    req.onsuccess = () => {
      req.result.onclose = () => (dbPromise = null);
      req.result.onversionchange = () => {
        dbPromise = null;
        req.result.close();
      };
      resolve(req.result);
    };
    req.onerror = () => {
      dbPromise = null;
      reject(req.error);
    };
  });
  // Best-effort: ask the browser not to evict this origin's storage.
  if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
  return dbPromise;
}

// A connection can die without firing `onclose`, and then throws as soon as it
// is used: drop it and reopen once.
function tx(mode, fn) {
  return runTx(mode, fn).catch(err => {
    if (
      err?.name !== 'InvalidStateError' &&
      err?.message !== 'InvalidStateError'
    )
      throw err;
    dbPromise = null;
    return runTx(mode, fn);
  });
}

function runTx(mode, fn) {
  return getDB().then(
    db =>
      new Promise((resolve, reject) => {
        // Strict: `complete` only fires once the write is flushed to disk.
        // Callers (legacy migration) delete other seed copies right after.
        // Engines that don't support the option ignore it.
        const t = db.transaction(
          STORE,
          mode,
          mode === 'readwrite' ? { durability: 'strict' } : undefined,
        );
        const store = t.objectStore(STORE);
        const request = fn(store);
        t.oncomplete = () => resolve(request?.result ?? null);
        t.onerror = () => reject(t.error);
        t.onabort = () =>
          reject(
            t.error || new DOMException('Transaction aborted', 'AbortError'),
          );
      }),
  );
}

export async function setItemAsync(key, value) {
  await tx('readwrite', s => s.put(value, key));
}

export async function getItemAsync(key) {
  const v = await tx('readonly', s => s.get(key));
  return v == null ? null : v;
}

export async function deleteItemAsync(key) {
  await tx('readwrite', s => s.delete(key));
}

export async function isAvailableAsync() {
  return typeof indexedDB !== 'undefined';
}

export default {
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
  WHEN_UNLOCKED,
  setItemAsync,
  getItemAsync,
  deleteItemAsync,
  isAvailableAsync,
};
