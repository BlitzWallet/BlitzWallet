import {
  getLocalStorageItem,
  setLocalStorageItem,
} from '../localStorage';

// Module-level store shared by every useAccumulationAddresses() instance.
// Addresses live on this device only (per account); never written to Firestore.
const storageKey = publicKey => `ACCUMULATION_ADDRESSES_${publicKey}`;

let state = { publicKey: null, addresses: [], loaded: false };
let loadingFor = null;
let loading = null;
let persistChain = Promise.resolve();
const listeners = new Set();

const setState = next => {
  state = next;
  listeners.forEach(fn => fn());
};

export const subscribe = fn => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

export const getSnapshot = () => state;

export async function loadAccumulationAddresses(publicKey) {
  if (!publicKey) return;
  if (state.publicKey === publicKey) {
    if (state.loaded) return;
    if (loadingFor === publicKey) return loading;
  }
  loading = readAddresses(publicKey);
  return loading;
}

async function readAddresses(publicKey) {
  loadingFor = publicKey;
  setState({ publicKey, addresses: [], loaded: false });
  let list = [];
  try {
    const parsed = JSON.parse(await getLocalStorageItem(storageKey(publicKey)));
    if (Array.isArray(parsed)) list = parsed;
  } catch {
    list = [];
  }
  if (loadingFor !== publicKey) return; // account changed meanwhile
  loadingFor = null;
  setState({ publicKey, addresses: list, loaded: true });
}

export async function updateAccumulationAddresses(publicKey, updater) {
  if (!state.loaded || state.publicKey !== publicKey) return false;
  const next = updater(state.addresses);
  if (next === state.addresses) return true;
  setState({ publicKey, addresses: next, loaded: true });
  const write = persistChain.then(() =>
    setLocalStorageItem(storageKey(publicKey), JSON.stringify(next)),
  );
  persistChain = write.catch(() => {});
  try {
    return !!(await write);
  } catch {
    return false;
  }
}

export const mergeLegacyAddresses = (local, legacy) => {
  const known = new Set(local.map(a => a?.accumulationAddressId));
  const added = [];
  (Array.isArray(legacy) ? legacy : []).forEach(entry => {
    if (
      !entry?.accumulationAddressId ||
      !entry?.depositAddress ||
      known.has(entry.accumulationAddressId)
    )
      return;
    known.add(entry.accumulationAddressId);
    added.push({ ...entry, kind: 'legacy' });
  });
  return added.length ? [...local, ...added] : local;
};

export const upsertAddress = (list, entry) =>
  list.some(a => a.accumulationAddressId === entry.accumulationAddressId)
    ? list.map(a =>
        a.accumulationAddressId === entry.accumulationAddressId ? entry : a,
      )
    : [...list, entry];
