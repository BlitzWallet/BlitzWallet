// Payment-app operations on this device, per account. Money is always
// recoverable without this file: the Base key comes from the seed, and open
// sales are listed by owner address (see discover in peerEngine).
import { getLocalStorageItem, setLocalStorageItem } from '../localStorage';

const VERSION = 1;
// Finished operations kept for history.
const MAX_FINISHED = 100;
const storageKey = publicKey => `PEER_OPERATIONS_${publicKey}`;

export const FINISHED_PHASES = ['delivered', 'returned', 'failed'];
export const isFinished = op => FINISHED_PHASES.includes(op.phase);

export async function loadOperations(publicKey) {
  const raw = await getLocalStorageItem(storageKey(publicKey));
  if (!raw) return { operations: [], scanned: false };
  try {
    const parsed = JSON.parse(raw);
    if (parsed?.v === VERSION && Array.isArray(parsed.operations)) {
      return { operations: parsed.operations, scanned: !!parsed.scanned };
    }
  } catch {
    // Fall through: unreadable data triggers a fresh scan of the chain.
  }
  return { operations: [], scanned: false };
}

/** Throws when it cannot persist: callers must then not move money. */
export async function saveOperations(publicKey, { operations, scanned }) {
  const finished = operations.filter(isFinished).slice(0, MAX_FINISHED);
  const kept = operations.filter(
    op => !isFinished(op) || finished.includes(op),
  );
  const ok = await setLocalStorageItem(
    storageKey(publicKey),
    JSON.stringify({ v: VERSION, scanned, operations: kept }),
  );
  if (!ok) throw new Error('Could not save the payment on this device');
}
