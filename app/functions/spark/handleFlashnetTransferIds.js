import { getLocalStorageItem, setLocalStorageItem } from '../localStorage';
import { getUserSwapHistory } from './flashnet';
import {
  getAllSparkTransactions,
  getLinkedLegIds,
  insertTxLinks,
  promoteTxLink,
} from './transactions';

// Link module for the activity list: which stored txs are "legs" of a user
// action (a swap, a conversion, ...) and which row is the "lead" that renders.
// The in-memory set answers the synchronous ingest question ("is this a known
// leg? drop it"); the SQLite tx_links table answers the render question.
let flashnetInternalTransferIds = new Set();

// Breez token payment ids are "{txHash}:{vout}"; ids are stored as the bare hash.
export const baseId = id => (typeof id === 'string' ? id.split(':')[0] : id);

const LEGACY_HIDDEN_KEY = 'savedFlashnetTransferIds';
const MIGRATED_KEY = 'txLinksMigrated_v1';
const RELINK_PAGE_SIZE = 50;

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

// Kept for the flows with no visible lead (bulk sends, refunds): the id only
// has to disappear from the lists.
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
    Math.abs(Number(a.details.time) - Number(b.details.time)) <=
    SWAP_WINDOW_MS;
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

// Flashnet's own swap history is the durable record: rebuild links from it on
// every restore/reinstall, and once for existing installs.
export function linksFromSwapHistory(swaps = []) {
  const links = [];
  for (const swap of swaps || []) {
    const lead = baseId(swap?.outboundTransferId);
    const leg = baseId(swap?.inboundTransferId);
    if (!lead || !leg) continue;
    links.push({ sparkID: lead, groupId: lead, kind: 'swap', role: 'lead' });
    links.push({ sparkID: leg, groupId: lead, kind: 'swap', role: 'leg' });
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

async function loadLinksFromDb() {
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

// Must be awaited before the first ingest pass: isFlashnetTransfer is
// synchronous and would otherwise read an empty set on a cold start.
export function ensureLinksLoaded() {
  if (!linksLoadedPromise) {
    linksLoadedPromise = loadLinksFromDb().catch(error => {
      console.warn('ensureLinksLoaded failed:', error);
      linksLoadedPromise = null; // let the next pass retry
    });
  }
  return linksLoadedPromise;
}

// Pages Flashnet's swap history and links each swap (lead = payout leg, leg =
// funding leg). Runs once per account; INSERT OR IGNORE so existing installs
// are unaffected and old race-loser legs get fixed too.
export async function relinkFromFlashnetHistoryOnce(mnemonic, identityPubKey) {
  if (!mnemonic || !identityPubKey) return;
  const flagKey = `flashnetRelinked:${identityPubKey}`;

  try {
    if (await getLocalStorageItem(flagKey)) return;

    // ponytail: hard cap of 100 pages (5k swaps) guards against an API that
    // ignores offset; raise it if a real wallet ever exceeds that.
    for (
      let offset = 0;
      offset < RELINK_PAGE_SIZE * 100;
      offset += RELINK_PAGE_SIZE
    ) {
      const page = await getUserSwapHistory(
        mnemonic,
        RELINK_PAGE_SIZE,
        offset || undefined,
      );
      if (!page?.didWork) return; // don't set the flag on failure

      const swaps = page.swaps || [];
      const links = linksFromSwapHistory(swaps);
      if (links.length) {
        await insertTxLinks(links);
        for (const link of links) {
          if (link.role === 'leg') {
            flashnetInternalTransferIds.add(baseId(link.sparkID));
          }
        }
      }
      if (swaps.length < RELINK_PAGE_SIZE) break;
    }

    await setLocalStorageItem(flagKey, 'true');
  } catch (error) {
    console.warn('Flashnet swap re-link failed:', error);
  }
}
