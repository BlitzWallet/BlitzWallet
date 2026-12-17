import { getLocalStorageItem, setLocalStorageItem } from '../localStorage';
import {
  deleteLeadlessSwapGroups,
  deleteTxLinkGroup,
  getAllSparkTransactions,
  getLinkedLegIds,
  insertTxLinks,
  mergeTokenIdDuplicates,
  promoteTxLink,
} from './transactions';

// Link module for the activity list: which stored txs are "legs" of a user
// action (a swap, a conversion, ...) and which row is the "lead" that renders.
// Legs are always stored; the SQLite tx_links table decides whether they render
// (hidden unless the action failed). The in-memory set answers synchronous
// "is this a swap leg?" checks: toasts, the new-payment dot, swap monitors.
let flashnetInternalTransferIds = new Set();

// Breez token payment ids are "{txHash}:{vout}"; ids are stored as the bare hash.
export const baseId = id => (typeof id === 'string' ? id.split(':')[0] : id);

const LEGACY_HIDDEN_KEY = 'savedFlashnetTransferIds';
const MIGRATED_KEY = 'txLinksMigrated_v1';
const TOKEN_DUPES_MERGED_KEY = 'tokenIdDupesMerged_v1';

export function getFlashnetTransfers() {
  return flashnetInternalTransferIds;
}

export function isFlashnetTransfer(txid) {
  return flashnetInternalTransferIds.has(baseId(txid));
}

// Records that `lead` (if known) is the row the user performed and `legs` are
// the plumbing rows that belong to it. The leg set is updated synchronously,
// before any await, so ingest drops the leg even when it arrives immediately
// after this call. Never throws.
export function linkTxs({ groupId, kind, lead = null, legs = [] }) {
  const group = baseId(groupId);
  const legIds = (legs || []).filter(Boolean).map(baseId);
  for (const id of legIds) flashnetInternalTransferIds.add(id);
  if (!group || !kind) return Promise.resolve();

  const rows = [];
  if (lead) {
    rows.push({ sparkID: baseId(lead), groupId: group, kind, role: 'lead' });
  }
  for (const id of legIds) {
    rows.push({ sparkID: id, groupId: group, kind, role: 'leg' });
  }

  return Promise.all(rows.map(row => promoteTxLink(row))).then(
    () => undefined,
    error => {
      console.warn('linkTxs failed:', error);
    },
  );
}

// The action failed before its lead row was written: drop the group's links so
// its legs render and the user can see where the money went. The in-memory set
// keeps the ids so they still don't toast or count as new outside payments.
export function unlinkTxs(groupId) {
  const group = baseId(groupId);
  if (!group) return Promise.resolve();
  return deleteTxLinkGroup(group).then(
    () => undefined,
    error => {
      console.warn('unlinkTxs failed:', error);
    },
  );
}

// Legacy-only: a leg with no lead, hidden for good. New flows use linkTxs with
// a lead so a failure can surface the legs.
export function setFlashnetTransfer(txid) {
  return linkTxs({ groupId: baseId(txid), kind: 'hidden', legs: [txid] });
}

async function readLegacyHiddenIds() {
  try {
    const raw = await getLocalStorageItem(LEGACY_HIDDEN_KEY);
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return Array.isArray(parsed) ? parsed.filter(Boolean) : [];
  } catch {
    return [];
  }
}

// One-time rebuild of links from the pre-tx_links mechanisms: the legacy
// localStorage set, `ln_funding_id` auto-converts and manual swap pairs.
export function buildLegacyLinks({ rows = [], hiddenIds = [] } = {}) {
  const links = [];
  const claimed = new Set();
  const claim = link => {
    if (claimed.has(link.sparkID)) return;
    claimed.add(link.sparkID);
    links.push(link);
  };

  // 1. autoConvert: a row whose ln_funding_id points at exactly one row.
  const rowsByFundingId = new Map();
  for (const row of rows) {
    const fundingId = baseId(row?.details?.ln_funding_id);
    if (!fundingId) continue;
    if (!rowsByFundingId.has(fundingId)) rowsByFundingId.set(fundingId, []);
    rowsByFundingId.get(fundingId).push(row);
  }
  for (const [fundingId, matches] of rowsByFundingId) {
    if (matches.length !== 1) continue;
    const lead = matches[0];
    if (claimed.has(lead.sparkID) || claimed.has(fundingId)) continue;
    claim({
      sparkID: lead.sparkID,
      groupId: lead.sparkID,
      kind: 'autoConvert',
      role: 'lead',
    });
    claim({
      sparkID: fundingId,
      groupId: lead.sparkID,
      kind: 'autoConvert',
      role: 'leg',
    });
  }

  // 2. swap: one INCOMING and one OUTGOING row with the same saved price, at
  // most 5 s apart. Only pairs where each side has exactly one candidate,
  // because a wrong merge would hide a real payment.
  const SWAP_WINDOW_MS = 5000;
  const swapRows = rows.filter(row => {
    const d = row?.details;
    if (!d?.showSwapLabel) return false;
    if (d.ln_funding_id || d.sarFundingTx) return false;
    if (claimed.has(row.sparkID)) return false;
    if (d.direction !== 'INCOMING' && d.direction !== 'OUTGOING') return false;
    return Number.isFinite(Number(d.time));
  });
  const incomings = swapRows.filter(r => r.details.direction === 'INCOMING');
  const outgoings = swapRows.filter(r => r.details.direction === 'OUTGOING');
  const samePrice = (a, b) => {
    const price = Number(a.details.currentPriceAInB);
    return (
      Number.isFinite(price) &&
      price > 0 &&
      price === Number(b.details.currentPriceAInB)
    );
  };
  const closeInTime = (a, b) =>
    Math.abs(Number(a.details.time) - Number(b.details.time)) <= SWAP_WINDOW_MS;
  const matches = (a, b) => samePrice(a, b) && closeInTime(a, b);

  for (const inRow of incomings) {
    const outCandidates = outgoings.filter(out => matches(inRow, out));
    if (outCandidates.length !== 1) continue;
    const outRow = outCandidates[0];
    if (incomings.filter(inRow2 => matches(outRow, inRow2)).length !== 1) {
      continue;
    }
    if (claimed.has(inRow.sparkID) || claimed.has(outRow.sparkID)) continue;
    claim({
      sparkID: inRow.sparkID,
      groupId: inRow.sparkID,
      kind: 'swap',
      role: 'lead',
    });
    claim({
      sparkID: outRow.sparkID,
      groupId: inRow.sparkID,
      kind: 'swap',
      role: 'leg',
    });
  }

  // 3. Everything the legacy set hid and nothing else claimed.
  for (const rawId of hiddenIds) {
    const id = baseId(rawId);
    if (!id || claimed.has(id)) continue;
    claimed.add(id);
    links.push({ sparkID: id, groupId: id, kind: 'hidden', role: 'leg' });
  }

  return links;
}

async function migrateLegacyLinksOnce() {
  const done = await getLocalStorageItem(MIGRATED_KEY);
  if (done) return;

  const rows = await getAllSparkTransactions({});
  const hiddenIds = await readLegacyHiddenIds();
  // getAllSparkTransactions returns [] on a read error; don't record an empty
  // read as "migrated" while there is legacy state to pair against.
  if (!rows?.length && hiddenIds.length) {
    throw new Error('tx_links migration: no rows read, retry next launch');
  }
  const parsedRows = (rows || []).map(row => {
    if (!row?.details || typeof row.details !== 'string') return row;
    try {
      return { ...row, details: JSON.parse(row.details) };
    } catch {
      return { ...row, details: {} };
    }
  });

  const links = buildLegacyLinks({
    rows: parsedRows,
    hiddenIds,
  });
  if (!(await insertTxLinks(links))) {
    throw new Error('tx_links migration: insert failed');
  }
  await setLocalStorageItem(MIGRATED_KEY, 'true');
  console.log(`[tx_links] migrated ${links.length} legacy links`);
}

async function mergeTokenIdDuplicatesOnce() {
  if (await getLocalStorageItem(TOKEN_DUPES_MERGED_KEY)) return;
  const merged = await mergeTokenIdDuplicates();
  if (merged < 0) return; // read/write error: retry next cold start
  await setLocalStorageItem(TOKEN_DUPES_MERGED_KEY, 'true');
  console.log(`[tx_links] merged ${merged} token id duplicates`);
}

async function loadLinksFromDb() {
  // Cold start: no pay-with-swap / gift-swap can be mid-flight yet, so a group
  // that still has no lead was interrupted and its legs must show.
  await deleteLeadlessSwapGroups();
  await mergeTokenIdDuplicatesOnce().catch(error =>
    console.warn('token id merge failed:', error),
  );
  try {
    await migrateLegacyLinksOnce();
  } catch (error) {
    // Flag stays unset, so the next cold start retries.
    console.warn('tx_links migration failed:', error);
  }

  const [linkedIds, legacyIds] = await Promise.all([
    getLinkedLegIds(),
    readLegacyHiddenIds(),
  ]);
  // ponytail: the legacy key is a one-release fallback read; drop it once
  // tx_links has shipped.
  for (const id of [...linkedIds, ...legacyIds]) {
    const base = baseId(id);
    if (base) flashnetInternalTransferIds.add(base);
  }
}

let linksLoadedPromise = null;

// Loads stored leg ids (and migrates the legacy set) so the synchronous
// isFlashnetTransfer checks are right after a cold start.
export function ensureLinksLoaded() {
  if (!linksLoadedPromise) {
    linksLoadedPromise = loadLinksFromDb().catch(error => {
      console.warn('ensureLinksLoaded failed:', error);
      linksLoadedPromise = null; // let the next pass retry
    });
  }
  return linksLoadedPromise;
}
