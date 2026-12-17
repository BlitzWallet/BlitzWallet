import EventEmitter from 'events';
import { handleEventEmitterPost } from '../handleEventEmitters';
import { createSelfHealingDatabase } from '../database/createSelfHealingDatabase';
import { USDB_TOKEN_ID } from '../../constants';
import {
  createSpendAndReplaceTable,
  SPEND_AND_REPLACE_TABLE,
} from './spendAndReplaceStorage';
import { labelSpendAndReplaceIncoming } from './spendAndReplaceCorrelation';
import { isFlashnetTransfer } from './handleFlashnetTransferIds';
import { buildSnapshotFiatValue, shouldReplaceFiatValue } from '../txFiatValue';
import { getCurrentMarketRate, SNAPSHOT_WINDOW_MS } from '../money';

export const SPARK_TRANSACTIONS_DATABASE_NAME = 'SPARK_INFORMATION_DATABASE';
export const SPARK_TRANSACTIONS_TABLE_NAME = 'SPARK_TRANSACTIONS';
export const TX_LINKS_TABLE_NAME = 'tx_links';
export const LIGHTNING_REQUEST_IDS_TABLE_NAME = 'LIGHTNING_REQUEST_IDS';
export const SPARK_REQUEST_IDS_TABLE_NAME = 'SPARK_REQUEST_IDS';
export const sparkTransactionsEventEmitter = new EventEmitter();
export const SPARK_TX_UPDATE_ENVENT_NAME = 'UPDATE_SPARK_STATE';

export const HANDLE_FLASHNET_AUTO_SWAP = 'HANDLE_FLASHNET_AUTO_SWAP';
export const flashnetAutoSwapsEventListener = new EventEmitter();

let bulkUpdateTransactionQueue = [];
let isProcessingBulkUpdate = false;

// Schema is created separately by initializeSparkDatabase(); no setup here.
const sparkTxDB = createSelfHealingDatabase({
  name: `${SPARK_TRANSACTIONS_DATABASE_NAME}.db`,
});
const sqlLiteDB = sparkTxDB.db;

export const isSparkTxDatabaseOpen = () => sparkTxDB.isOpen();

export const ensureSparkDatabaseReady = () => sparkTxDB.ensureReady();

export const getSparkDatabase = async () => {
  await ensureSparkDatabaseReady();
  return sqlLiteDB;
};

const isConcretePaymentType = paymentType =>
  Boolean(paymentType) && paymentType !== 'unknown';

const resolvePaymentTypeForUpdate = (
  incomingPaymentType,
  existingPaymentType,
) =>
  isConcretePaymentType(incomingPaymentType)
    ? incomingPaymentType
    : existingPaymentType;

const resolvePaymentStatusForUpdate = (
  incomingPaymentStatus,
  existingPaymentStatus,
  incomingPaymentType,
  incomingDetails,
) => {
  if (!incomingPaymentStatus) return existingPaymentStatus;

  const isPlaceholderLikeUpdate =
    incomingDetails?.isPlaceholder ||
    !isConcretePaymentType(incomingPaymentType);

  if (
    existingPaymentStatus === 'completed' &&
    incomingPaymentStatus === 'pending' &&
    isPlaceholderLikeUpdate
  ) {
    return existingPaymentStatus;
  }

  return incomingPaymentStatus;
};

const isMeaningfulDetailValue = (key, value, shouldUpdateDescription) =>
  (value !== '' && value !== null && value !== undefined && value !== 0) ||
  (key === 'description' && shouldUpdateDescription);

const withSnapshotFiatValue = details => {
  const fiatValue = buildSnapshotFiatValue(
    details,
    getCurrentMarketRate(),
    Date.now(),
  );
  return fiatValue ? { ...details, fiatValue } : details;
};

// Rows written before a usable market rate existed carry no fiatValue, and
// nothing rewrites them afterwards: snapshots are only taken on insert
// (paymentIngest skips existing rows). Fill those rows in once a fresh rate is
// available, while their payment time is still inside the snapshot window.
export const backfillSnapshotFiatValues = async ({
  accountId,
  rate,
  now = Date.now(),
}) => {
  if (!accountId) return 0;
  return runSerializedSparkDbWrite(async () => {
    try {
      await ensureSparkDatabaseReady();
      const rows = await sqlLiteDB.getAllAsync(
        `SELECT sparkID, details FROM ${SPARK_TRANSACTIONS_TABLE_NAME}
         WHERE accountId = ?
           AND json_valid(details)
           AND json_extract(details, '$.fiatValue') IS NULL
           AND json_extract(details, '$.isLRC20Payment') IS NULL
           AND json_extract(details, '$.time') BETWEEN ? AND ?
         ORDER BY json_extract(details, '$.time') DESC
         LIMIT 500`,
        [String(accountId), now - SNAPSHOT_WINDOW_MS, now + SNAPSHOT_WINDOW_MS],
      );
      if (!rows?.length) return 0;

      const updates = [];
      for (const row of rows) {
        let details;
        try {
          details = JSON.parse(row.details);
        } catch {
          continue;
        }
        const fiatValue = buildSnapshotFiatValue(details, rate, now);
        if (!fiatValue) continue;
        updates.push({
          sparkID: row.sparkID,
          details: JSON.stringify({ ...details, fiatValue }),
        });
      }
      if (!updates.length) return 0;

      await sqlLiteDB.execAsync('BEGIN TRANSACTION');
      for (const update of updates) {
        await sqlLiteDB.runAsync(
          `UPDATE ${SPARK_TRANSACTIONS_TABLE_NAME}
             SET details = ?
             WHERE sparkID = ? AND accountId = ?
               AND json_extract(details, '$.fiatValue') IS NULL`,
          [update.details, update.sparkID, String(accountId)],
        );
      }
      await sqlLiteDB.execAsync('COMMIT');

      handleEventEmitterPost(
        sparkTransactionsEventEmitter,
        SPARK_TX_UPDATE_ENVENT_NAME,
        'transactions',
      );
      return updates.length;
    } catch (error) {
      console.error('Error backfilling snapshot fiat values:', error);
      try {
        await sqlLiteDB.execAsync('ROLLBACK');
      } catch (rollbackError) {
        console.error('Error rolling back fiat backfill:', rollbackError);
      }
      return 0;
    }
  });
};

export const shouldUseIncomingDetailValue = (
  key,
  incomingValue,
  existingValue,
  shouldUpdateDescription,
) => {
  if (key === 'fiatValue') {
    return shouldReplaceFiatValue(incomingValue, existingValue);
  }

  if (key === 'fee') {
    const incomingFee = Number(incomingValue);
    const existingFee = Number(existingValue) || 0;
    return Number.isFinite(incomingFee) && incomingFee > existingFee;
  }

  return isMeaningfulDetailValue(key, incomingValue, shouldUpdateDescription);
};

export const insertSparkTransactionPlaceholders = async (
  transactions,
  updateType = 'transactions',
) => {
  if (!Array.isArray(transactions) || transactions.length === 0) return;

  const validTransactions = transactions.filter(tx => tx?.id && tx?.accountId);
  if (!validTransactions.length) return;

  return addToBulkUpdateQueue(async () => {
    try {
      await ensureSparkDatabaseReady();
      await sqlLiteDB.execAsync('BEGIN TRANSACTION');

      let insertedCount = 0;

      for (const tx of validTransactions) {
        const sparkID = tx.id;
        const accountId = tx.accountId;
        const result = await sqlLiteDB.runAsync(
          `INSERT INTO ${SPARK_TRANSACTIONS_TABLE_NAME}
             (sparkID, paymentStatus, paymentType, accountId, details)
           SELECT ?, ?, ?, ?, ?
           WHERE NOT EXISTS (
             SELECT 1 FROM ${SPARK_TRANSACTIONS_TABLE_NAME}
             WHERE sparkID = ? AND accountId = ?
           )`,
          [
            sparkID,
            tx.paymentStatus || 'pending',
            tx.paymentType || 'unknown',
            accountId,
            JSON.stringify({
              ...withSnapshotFiatValue(tx.details ?? {}),
              dateAddedToDb: Date.now(),
            }),
            sparkID,
            accountId,
          ],
        );

        console.log(result, 'result of insert placeholder transaction');
        insertedCount += result?.changes ?? 0;
      }

      await sqlLiteDB.execAsync('COMMIT');

      if (insertedCount > 0) {
        handleEventEmitterPost(
          sparkTransactionsEventEmitter,
          SPARK_TX_UPDATE_ENVENT_NAME,
          updateType,
        );
      }

      return true;
    } catch (error) {
      console.error('Error inserting placeholder transactions:', error);
      try {
        await sqlLiteDB.execAsync('ROLLBACK');
      } catch (rollbackError) {
        console.error(
          'Error rolling back placeholder transaction insert:',
          rollbackError,
        );
      }
      return false;
    }
  });
};

export const initializeSparkDatabase = async () => {
  try {
    await ensureSparkDatabaseReady();
    // Payment status: pending, completed, failed
    await sqlLiteDB.execAsync(`
      PRAGMA journal_mode = WAL;

      CREATE TABLE IF NOT EXISTS ${SPARK_TRANSACTIONS_TABLE_NAME} (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        sparkID TEXT NOT NULL,
        paymentStatus TEXT NOT NULL, 
        paymentType TEXT NOT NULL,
        accountId TEXT NOT NULL,
        details TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS ${TX_LINKS_TABLE_NAME} (
        sparkID TEXT PRIMARY KEY,
        groupId TEXT NOT NULL,
        kind TEXT NOT NULL,
        role TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_tx_links_group
      ON ${TX_LINKS_TABLE_NAME} (groupId);

      CREATE TABLE IF NOT EXISTS ${LIGHTNING_REQUEST_IDS_TABLE_NAME} (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        sparkID TEXT NOT NULL,
        amount INTEGER NOT NULL,
        expiration INTEGER NOT NULL,
        description TEXT NOT NULL,
        shouldNavigate INTEGER NOT NULL,
        details TEXT
      );

       CREATE TABLE IF NOT EXISTS ${SPARK_REQUEST_IDS_TABLE_NAME} (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        sparkID TEXT NOT NULL,
        description TEXT NOT NULL,
        sendersPubkey TEXT NOT NULL,
        details TEXT
      );

      CREATE TABLE IF NOT EXISTS account_balance_snapshots (
        identityPubKey TEXT PRIMARY KEY NOT NULL,
        balance        INTEGER NOT NULL DEFAULT 0,
        tokens         TEXT    NOT NULL DEFAULT '{}',
        updatedAt      INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS breez_send_intents (
        intent_id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL,
        rail TEXT NOT NULL,
        request_hash TEXT NOT NULL,
        amount TEXT NOT NULL,
        token_id TEXT,
        created_at INTEGER NOT NULL,
        state TEXT NOT NULL,
        payment_id TEXT,
        attempts INTEGER NOT NULL DEFAULT 0,
        last_error TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_breez_send_intents_account_state
      ON breez_send_intents (account_id, state);

      CREATE TABLE IF NOT EXISTS breez_bulk_groups (
        group_id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        asset TEXT NOT NULL,
        state TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS breez_bulk_items (
        group_id TEXT NOT NULL,
        item_index INTEGER NOT NULL,
        account_id TEXT NOT NULL,
        recipient TEXT NOT NULL,
        amount TEXT NOT NULL,
        token_id TEXT,
        idempotency_key TEXT NOT NULL UNIQUE,
        ref_id TEXT,
        state TEXT NOT NULL,
        payment_id TEXT,
        attempts INTEGER NOT NULL DEFAULT 0,
        last_error TEXT,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (group_id, item_index)
      );

      CREATE INDEX IF NOT EXISTS idx_spark_tx_lightning_invoice_address
      ON ${SPARK_TRANSACTIONS_TABLE_NAME} (
        paymentType,
        TRIM(json_extract(details, '$.address'))
      )
      WHERE paymentType = 'lightning' AND json_valid(details);

      CREATE INDEX IF NOT EXISTS idx_spark_tx_spark_id_account_id
      ON ${SPARK_TRANSACTIONS_TABLE_NAME} (sparkID, accountId);

      CREATE INDEX IF NOT EXISTS idx_spark_tx_lrc20_latest
      ON ${SPARK_TRANSACTIONS_TABLE_NAME} (
        accountId,
        paymentType,
        json_extract(details, '$.time')
      );
    `);

    const snapshotColumns = await sqlLiteDB.getAllAsync(
      'PRAGMA table_info(account_balance_snapshots)',
    );
    if (!snapshotColumns.some(col => col.name === 'verifiedAt')) {
      await sqlLiteDB.execAsync(
        'ALTER TABLE account_balance_snapshots ADD COLUMN verifiedAt INTEGER NOT NULL DEFAULT 0',
      );
    }

    // Shared connection so the spend-and-replace discovery JOIN works.
    await createSpendAndReplaceTable(sqlLiteDB);

    console.log('Opened spark transaction and contacts tables');
    return true;
  } catch (err) {
    console.log('Spark Database initialization failed:', err);
    return false;
  }
};
export const getSingleSparkTransaction = async sparkId => {
  if (!sparkId) {
    console.error('Invalid sparkId provided');
    return null;
  }

  try {
    await ensureSparkDatabaseReady();
    const rows = await sqlLiteDB.getAllAsync(
      `SELECT * FROM ${SPARK_TRANSACTIONS_TABLE_NAME} WHERE id = ?`,
      [sparkId],
    );

    if (!rows.length) {
      console.error('Lightning request not found for sparkID:', sparkId);
      return null;
    }

    const request = rows[0];
    if (request.details) {
      try {
        request.details = JSON.parse(request.details);
      } catch (error) {
        console.warn('Failed to parse request details JSON');
      }
    }

    return request;
  } catch (error) {
    console.error('Error fetching single lightning request:', error);
    return null;
  }
};

export const getSwapResultTransaction = async originalSparkId => {
  if (!originalSparkId) return null;
  try {
    await ensureSparkDatabaseReady();
    const rows = await sqlLiteDB.getAllAsync(
      `SELECT * FROM ${SPARK_TRANSACTIONS_TABLE_NAME}
       WHERE json_extract(details, '$.ln_funding_id') = ?`,
      [originalSparkId],
    );
    if (!rows?.length) return null;
    const row = rows[0];
    try {
      row.details = JSON.parse(row.details);
    } catch {}
    return row;
  } catch (err) {
    console.error('Error fetching swap result tx', err.message);
    return null;
  }
};
// Newest token payments, without Dollars. For the Tokens page, whose rows can be
// older than anything in the homepage projection.
export const getTokenSparkTransactions = async (accountId, limit = 100) => {
  try {
    await ensureSparkDatabaseReady();
    return await sqlLiteDB.getAllAsync(
      `SELECT * FROM ${SPARK_TRANSACTIONS_TABLE_NAME}
       WHERE accountId = ?
         AND json_extract(details, '$.isLRC20Payment') = 1
         AND json_extract(details, '$.LRC20Token') != ?
       ORDER BY json_extract(details, '$.time') DESC
       LIMIT ?`,
      [String(accountId), USDB_TOKEN_ID, limit],
    );
  } catch (error) {
    console.error('Error fetching token transactions:', error);
    return [];
  }
};

export const getSwapHistoryTransactions = async (
  accountId,
  limit,
  offset = 0,
) => {
  try {
    await ensureSparkDatabaseReady();
    return await sqlLiteDB.getAllAsync(
      `SELECT * FROM ${SPARK_TRANSACTIONS_TABLE_NAME}
       WHERE accountId = ?
         AND paymentStatus = 'completed'
         AND json_extract(details, '$.swapId') IS NOT NULL
         AND json_extract(details, '$.orchestraCompleted') = 1
       ORDER BY json_extract(details, '$.time') DESC
       LIMIT ? OFFSET ?`,
      [String(accountId), limit, offset],
    );
  } catch (error) {
    console.error('Error fetching swap history transactions:', error);
    return null;
  }
};

export const getAllSparkTransactions = async (options = {}) => {
  try {
    await ensureSparkDatabaseReady();
    const {
      limit = null,
      offset = null,
      accountId = null,
      startRange = null,
      endRange = null,
      idsOnly = false,
    } = options;

    let query = idsOnly
      ? `SELECT sparkID FROM ${SPARK_TRANSACTIONS_TABLE_NAME}`
      : `SELECT * FROM ${SPARK_TRANSACTIONS_TABLE_NAME}`;
    let params = [];

    if (accountId) {
      query += ` WHERE accountId = ?`;
      params.push(String(accountId));
    }

    // Sort by time in details JSON for both cases
    query += ` ORDER BY json_extract(details, '$.time') DESC`;

    if (startRange !== null && endRange !== null) {
      const rangeLimit = endRange - startRange + 1;
      query += ` LIMIT ? OFFSET ?`;
      params.push(rangeLimit, startRange);
    } else if (limit !== null && offset !== null) {
      query += ` LIMIT ? OFFSET ?`;
      params.push(limit, offset);
    } else if (limit !== null) {
      query += ` LIMIT ?`;
      params.push(limit);
    }

    const result = await sqlLiteDB.getAllAsync(query, params);

    return idsOnly ? result.map(row => row.sparkID) : result;
  } catch (error) {
    console.error('Error fetching transactions:', error);
    return [];
  }
};

export const hasPaidSparkLightningInvoice = async invoiceAddress => {
  const trimmedInvoiceAddress =
    typeof invoiceAddress === 'string' ? invoiceAddress.trim() : '';

  if (!trimmedInvoiceAddress) return false;

  try {
    await ensureSparkDatabaseReady();

    const result = await sqlLiteDB.getAllAsync(
      `SELECT 1 as found
       FROM ${SPARK_TRANSACTIONS_TABLE_NAME}
       WHERE paymentType = 'lightning'
       AND json_valid(details)
       AND TRIM(json_extract(details, '$.address')) = ?
       LIMIT 1`,
      [trimmedInvoiceAddress],
    );

    return result?.length > 0;
  } catch (error) {
    console.error('Error checking paid spark lightning invoice:', error);
    return false;
  }
};

export const getBitcoinPaymentsByTxid = async accountId => {
  const normalizedAccountId =
    accountId !== undefined && accountId !== null ? String(accountId) : '';

  if (!normalizedAccountId) return new Map();

  try {
    await ensureSparkDatabaseReady();

    const payments = await sqlLiteDB.getAllAsync(
      `SELECT *
       FROM ${SPARK_TRANSACTIONS_TABLE_NAME}
       WHERE accountId = ?
       AND paymentType = 'bitcoin'
       AND json_valid(details)
       AND TRIM(json_extract(details, '$.onChainTxid')) != ''`,
      [normalizedAccountId],
    );

    const TXID_RE = /^[0-9a-f]{64}$/i;
    const isTxidLike = id => TXID_RE.test(String(id || '').trim());
    const shouldPrefer = (candidate, existing) => {
      if (!existing) return true;
      if (
        existing.paymentStatus !== 'completed' &&
        candidate.paymentStatus === 'completed'
      )
        return true;
      if (
        existing.paymentStatus === candidate.paymentStatus &&
        isTxidLike(existing.sparkID) &&
        !isTxidLike(candidate.sparkID)
      )
        return true;
      return false;
    };

    const byTxid = new Map();
    for (const payment of payments) {
      try {
        const paymentDetails = JSON.parse(payment.details);
        if (!paymentDetails.onChainTxid) continue;
        const voutKey =
          paymentDetails.vout !== null && paymentDetails.vout !== undefined
            ? String(paymentDetails.vout)
            : '';
        const compositeKey = voutKey
          ? `${paymentDetails.onChainTxid}:${voutKey}`
          : paymentDetails.onChainTxid;
        const existingComposite = byTxid.get(compositeKey);
        if (shouldPrefer(payment, existingComposite)) {
          byTxid.set(compositeKey, payment);
        }
        const existingTxidOnly = byTxid.get(paymentDetails.onChainTxid);
        if (shouldPrefer(payment, existingTxidOnly)) {
          byTxid.set(paymentDetails.onChainTxid, payment);
        }
      } catch (error) {
        // skip rows with unparseable details
      }
    }
    return byTxid;
  } catch (error) {
    console.error('Error fetching bitcoin payments by txid:', error);
    return new Map();
  }
};

export const getSparkTransactionBySparkId = async (sparkID, accountId) => {
  const normalizedSparkID = typeof sparkID === 'string' ? sparkID.trim() : '';
  const normalizedAccountId =
    accountId !== undefined && accountId !== null ? String(accountId) : '';

  if (!normalizedSparkID || !normalizedAccountId) return null;

  try {
    await ensureSparkDatabaseReady();

    const rows = await sqlLiteDB.getAllAsync(
      `SELECT *
        FROM ${SPARK_TRANSACTIONS_TABLE_NAME}
        WHERE sparkID = ? AND accountId = ?
        LIMIT 1`,
      [normalizedSparkID, normalizedAccountId],
    );

    return rows?.[0] ?? null;
  } catch (error) {
    console.error('Error fetching spark transaction by sparkID:', error);
    return null;
  }
};

export const getBitcoinTransactionByOnChainTxid = async (
  onChainTxid,
  accountId,
  vout = null,
) => {
  const normalizedTxid =
    typeof onChainTxid === 'string' ? onChainTxid.trim() : '';
  const normalizedAccountId =
    accountId !== undefined && accountId !== null ? String(accountId) : '';

  if (!normalizedTxid || !normalizedAccountId) return null;

  try {
    await ensureSparkDatabaseReady();

    const hasVout = vout !== null && vout !== undefined;
    let query = `SELECT *
        FROM ${SPARK_TRANSACTIONS_TABLE_NAME}
        WHERE accountId = ?
        AND paymentType = 'bitcoin'
        AND json_valid(details)
        AND TRIM(json_extract(details, '$.onChainTxid')) = ?`;
    const params = [normalizedAccountId, normalizedTxid];
    if (hasVout) {
      query += ` AND CAST(json_extract(details, '$.vout') AS INTEGER) = ?`;
      params.push(Number(vout));
    }
    query += ` LIMIT 1`;

    const rows = await sqlLiteDB.getAllAsync(query, params);

    // Fallback for legacy rows that have no vout field: if we queried with vout
    // and found nothing, try txid-only. This preserves existing single-output
    // history while new multi-output rows (which store vout) remain distinct.
    if (hasVout && (!rows || rows.length === 0)) {
      const fallbackRows = await sqlLiteDB.getAllAsync(
        `SELECT *
        FROM ${SPARK_TRANSACTIONS_TABLE_NAME}
        WHERE accountId = ?
        AND paymentType = 'bitcoin'
        AND json_valid(details)
        AND TRIM(json_extract(details, '$.onChainTxid')) = ?
        AND json_extract(details, '$.vout') IS NULL
        LIMIT 1`,
        [normalizedAccountId, normalizedTxid],
      );
      return fallbackRows?.[0] ?? null;
    }

    return rows?.[0] ?? null;
  } catch (error) {
    console.error('Error fetching bitcoin transaction by onChainTxid:', error);
    return null;
  }
};

export const getLatestSavedLRC20TransactionId = async accountId => {
  const normalizedAccountId =
    accountId !== undefined && accountId !== null ? String(accountId) : '';

  if (!normalizedAccountId) return null;

  try {
    await ensureSparkDatabaseReady();

    const rows = await sqlLiteDB.getAllAsync(
      `SELECT sparkID
       FROM ${SPARK_TRANSACTIONS_TABLE_NAME}
       WHERE accountId = ?
       AND paymentType = 'spark'
       AND LENGTH(sparkID) >= 40
       ORDER BY json_extract(details, '$.time') DESC
       LIMIT 1`,
      [normalizedAccountId],
    );

    return rows?.[0]?.sparkID ?? null;
  } catch (error) {
    console.error('Error fetching latest saved LRC20 transaction ID:', error);
    return null;
  }
};

const DATE_OFFSETS = {
  '7d': 7 * 24 * 60 * 60 * 1000,
  '30d': 30 * 24 * 60 * 60 * 1000,
  '90d': 90 * 24 * 60 * 60 * 1000,
  '1y': 365 * 24 * 60 * 60 * 1000,
};

// SQL twin of isTwoSidedRow (filterTransactions.js): a side of a manual
// BTC<->USD swap (Buy/Sell) or of spend-and-replace (Funding/Replacement).
// Both sides always show in the list. Auto-convert's USDB row carries
// ln_funding_id and is a one-row payment action instead.
export const twoSidedRowSql = col => `(
  (json_extract(${col}, '$.showSwapLabel') = 1
    AND json_extract(${col}, '$.ln_funding_id') IS NULL)
  OR json_extract(${col}, '$.isSARIncoming') = 1
)`;

// Payment actions (pay-with-swap, gifts, auto-convert, ...) show one row: their
// swap legs never render on their own. The one exception is a failed action,
// so the user can see where the money went: a leg shows when its group's lead
// row is failed or missing (e.g. the auto-convert's USDB row was never
// written). A group with no lead yet (in flight, or legacy 'hidden') stays
// hidden; flows that fail before writing a lead call unlinkTxs so the legs
// show. Two-sided rows of manual swaps and spend-and-replace are never hidden;
// a payment action's swap deposit carries showSwapLabel too, so the exemption
// is keyed on the link kind, not the label alone. A restored wallet has no links or flags: it just
// shows every transfer.
// Joins compare the bare sparkID: swap/send writers key token rows by the bare
// tx hash, as Breez ingest does (sparkIdFor); mergeTokenIdDuplicates folds older
// "hash:vout" app rows into their bare row.
export const SUPPRESSED_IDS_SQL = `SELECT l.sparkID FROM ${TX_LINKS_TABLE_NAME} l
  LEFT JOIN ${SPARK_TRANSACTIONS_TABLE_NAME} self ON self.sparkID = l.sparkID
  WHERE l.role = 'leg'
    AND NOT (
      l.kind IN ('swap', 'sar')
      AND COALESCE(${twoSidedRowSql('self.details')}, 0)
    )
    AND NOT EXISTS (
      SELECT 1 FROM ${TX_LINKS_TABLE_NAME} lead
      LEFT JOIN ${SPARK_TRANSACTIONS_TABLE_NAME} t ON t.sparkID = lead.sparkID
      WHERE lead.groupId = l.groupId
        AND lead.role = 'lead'
        AND (t.sparkID IS NULL OR t.paymentStatus = 'failed')
    )`;

const TYPE_SQL = {
  Lightning: { clause: `paymentType = ?`, params: ['lightning'] },
  Bitcoin: { clause: `paymentType = ?`, params: ['bitcoin'] },
  Spark: { clause: `paymentType = ?`, params: ['spark'] },
  Contacts: {
    clause: `json_type(details, '$.sendingUUID') = 'text' AND TRIM(json_extract(details, '$.sendingUUID')) != ''`,
    params: [],
  },
  Gifts: { clause: `json_extract(details, '$.isGift') = 1`, params: [] },
  Swaps: {
    clause: `(json_extract(details, '$.showSwapLabel') = 1 OR (json_extract(details, '$.isLRC20Payment') = 1 AND json_extract(details, '$.direction') = 'OUTGOING' AND paymentType IN ('lightning', 'bitcoin'))) OR sparkID IN (SELECT sparkID FROM ${TX_LINKS_TABLE_NAME} WHERE role = 'lead')`,
    params: [],
  },
  Savings: { clause: `json_extract(details, '$.isSavings') = 1`, params: [] },
  Pools: { clause: `json_extract(details, '$.isPoolPayment') = 1`, params: [] },
};

const EXCLUDE_SAVINGS_TRANSFER_SQL = `
  COALESCE(json_extract(details, '$.isSavings'), 0) != 1
`;

/**
 * Pure function — builds a SQLite SELECT query and params array from a filter
 * object. No DB access; safe to unit-test.
 *
 * @param {{ directions: string[], dateRange: string|null, types: string[] }} filters
 * @param {string} accountId
 * @returns {{ query: string, params: Array }}
 */
export function buildFilterQuery(filters, accountId, now = Date.now()) {
  const {
    directions = [],
    dateRange = null,
    types = [],
    searchTerm = '',
  } = filters;
  const conditions = [`accountId = ?`];
  const params = [String(accountId)];

  if (directions.length > 0) {
    const dirMap = { sent: 'OUTGOING', received: 'INCOMING' };
    const dirValues = directions.map(d => dirMap[d]).filter(Boolean);
    if (dirValues.length > 0) {
      conditions.push(
        `json_extract(details, '$.direction') IN (${dirValues
          .map(() => '?')
          .join(',')})`,
      );
      params.push(...dirValues);
    }
  }

  if (dateRange && DATE_OFFSETS[dateRange]) {
    conditions.push(`json_extract(details, '$.time') >= ?`);
    params.push(now - DATE_OFFSETS[dateRange]);
  }

  if (types.length > 0) {
    const typeClauses = [];
    for (const type of types) {
      const expr = TYPE_SQL[type];
      if (expr) {
        typeClauses.push(`(${expr.clause})`);
        params.push(...expr.params);
      } else {
        console.warn(`buildFilterQuery: unknown type "${type}", ignoring`);
      }
    }
    if (typeClauses.length > 0) {
      conditions.push(`(${typeClauses.join(' OR ')})`);
    }
  }

  // ponytail: LIKE wildcards in user input (%/_) aren't escaped — fine for a
  // description search box; add ESCAPE only if it ever matters.
  const trimmedSearch = typeof searchTerm === 'string' ? searchTerm.trim() : '';
  if (trimmedSearch) {
    conditions.push(`LOWER(json_extract(details, '$.description')) LIKE ?`);
    params.push(`%${trimmedSearch.toLowerCase()}%`);
  }

  const query = `SELECT * FROM ${SPARK_TRANSACTIONS_TABLE_NAME}
    WHERE ${conditions.join(' AND ')}
    ORDER BY json_extract(details, '$.time') DESC`;

  return { query, params };
}

/**
 * Fetch transactions matching a combinable filter object.
 *
 * @param {{ directions: string[], dateRange: string|null, types: string[] }} filters
 * @param {{ accountId: string }} options
 * @returns {Promise<Object[]>}
 */
export const getFilteredTransactions = async (filters, options = {}) => {
  const { accountId } = options;
  const {
    directions = [],
    dateRange = null,
    types = [],
    searchTerm = '',
  } = filters;
  const hasActiveFilters =
    directions.length > 0 ||
    dateRange !== null ||
    types.length > 0 ||
    (typeof searchTerm === 'string' && searchTerm.trim().length > 0);

  if (!hasActiveFilters) {
    return getAllSparkTransactions({ accountId });
  }

  try {
    await ensureSparkDatabaseReady();
    const { query, params } = buildFilterQuery(filters, accountId);
    const result = await sqlLiteDB.getAllAsync(query, params);
    return result || [];
  } catch (error) {
    console.error(
      'Error in getFilteredTransactions:',
      JSON.stringify(filters),
      error,
    );
    return [];
  }
};

// Payments Blitz creates itself while moving money between screens/wallets. They
// are INCOMING rows but are not money arriving from outside the app, so the
// activity indicator must ignore them.
const INTERNAL_INCOMING_DETAIL_FLAGS = [
  'isGift',
  'isSavings',
  'isPoolPayment',
  'isAccountTransfer',
  'isSARIncoming',
  'isRootstockSwap',
  'isLiquidSwap',
  'isFlashnetStablecoin',
  'isBlitzContactPayment',
  'showSwapLabel',
];

const EXTERNAL_PAYMENT_TYPES = new Set(['spark', 'lightning', 'bitcoin']);

// Completed money that arrived from outside Blitz. Contact payments are left out
// on purpose: they already surface on the contacts tab.
export const isExternalIncomingPayment = tx => {
  if (!tx || tx.paymentStatus !== 'completed') return false;
  if (!EXTERNAL_PAYMENT_TYPES.has(tx.paymentType)) return false;
  // Hidden Flashnet swap legs are internal transfers even without a details flag.
  if (isFlashnetTransfer(tx.sparkID)) return false;

  let details;
  try {
    details =
      typeof tx.details === 'string' ? JSON.parse(tx.details) : tx.details;
  } catch {
    return false;
  }

  if (!details || details.direction !== 'INCOMING') return false;
  // Refunds from Blitz's own Spark identity are hidden from the activity list.
  if (
    process.env.SPARK_IDENTITY_PUBKEY &&
    details.senderIdentityPublicKey === process.env.SPARK_IDENTITY_PUBKEY
  )
    return false;
  if (details.sendingUUID) return false;
  return !INTERNAL_INCOMING_DETAIL_FLAGS.some(flag => details[flag]);
};

// Newest completed incoming rows read per check. The activity indicator compares
// the external ones against the set the user last saw, so a payment that
// completes late with an older timestamp still counts while it is in this window.
const EXTERNAL_INCOMING_WINDOW = 50;

// sparkIDs of recent external incoming payments, newest first. null on failure
// so callers never mistake a read error for "no payments".
export const getRecentExternalIncomingIds = async accountId => {
  if (!accountId) return null;

  try {
    await ensureSparkDatabaseReady();
    const rows = await sqlLiteDB.getAllAsync(
      `SELECT sparkID, paymentStatus, paymentType, details
       FROM ${SPARK_TRANSACTIONS_TABLE_NAME}
       WHERE accountId = ?
       AND paymentStatus = 'completed'
       AND paymentType IN ('spark', 'lightning', 'bitcoin')
       AND json_valid(details)
       AND json_extract(details, '$.direction') = 'INCOMING'
       ORDER BY json_extract(details, '$.time') DESC
       LIMIT ?`,
      [String(accountId), EXTERNAL_INCOMING_WINDOW],
    );

    return rows.filter(isExternalIncomingPayment).map(row => row.sparkID);
  } catch (error) {
    console.error('Error fetching external incoming payments:', error);
    return null;
  }
};

/**
 * Fetch completed transactions in a half-open [startTime, endTime) range.
 *
 * One query serves both directions and both assets, which is what the analytics
 * page needs: rows are split with getSatsFromTx / getDollarsFromTx, so a range
 * read is never duplicated per filter. `startTime`/`endTime` null means no
 * bound on that side (all time). Savings transfers are internal moves and are
 * excluded, exactly like the monthly read.
 *
 * @param {object} options
 * @param {string} options.accountId
 * @param {number|null} [options.startTime] - inclusive, ms
 * @param {number|null} [options.endTime] - exclusive, ms
 * @param {'INCOMING'|'OUTGOING'|null} [options.direction]
 * @param {'btc'|'usd'|null} [options.asset] - null keeps every asset
 * @returns {Promise<Object[]>}
 */
export const getTransactionsInRange = async ({
  accountId,
  startTime = null,
  endTime = null,
  direction = null,
  asset = null,
  limit = null,
} = {}) => {
  try {
    await ensureSparkDatabaseReady();
    const conditions = [`accountId = ?`, `paymentStatus = 'completed'`];
    const params = [String(accountId)];

    if (startTime !== null) {
      conditions.push(`json_extract(details, '$.time') >= ?`);
      params.push(startTime);
    }
    if (endTime !== null) {
      conditions.push(`json_extract(details, '$.time') < ?`);
      params.push(endTime);
    }
    if (direction) {
      conditions.push(`json_extract(details, '$.direction') = ?`);
      params.push(direction);
    }
    if (asset === 'usd') {
      conditions.push(`json_extract(details, '$.isLRC20Payment') = 1`);
      conditions.push(`json_extract(details, '$.LRC20Token') = ?`);
      params.push(USDB_TOKEN_ID);
    } else if (asset === 'btc') {
      conditions.push(`(
        json_extract(details, '$.isLRC20Payment') IS NULL
        OR json_extract(details, '$.isLRC20Payment') = 0
      )`);
    }

    conditions.push(EXCLUDE_SAVINGS_TRANSFER_SQL);

    // Activity-linked legs are plumbing, not spending: analytics must not count
    // a stored auto-convert funding leg. Manual swaps and spend-and-replace are
    // conversions between the user's own balances, not spending or income.
    conditions.push(`sparkID NOT IN (${SUPPRESSED_IDS_SQL})`);
    conditions.push(`NOT COALESCE(${twoSidedRowSql('details')}, 0)`);

    const query = `SELECT * FROM ${SPARK_TRANSACTIONS_TABLE_NAME}
      WHERE ${conditions.join(' AND ')}
      ORDER BY json_extract(details, '$.time') DESC${
        limit ? ` LIMIT ${Number(limit)}` : ''
      }`;
    return (await sqlLiteDB.getAllAsync(query, params)) || [];
  } catch (error) {
    console.error('Error in getTransactionsInRange:', error);
    return [];
  }
};

/**
 * Fetch all completed transactions for the current calendar month.
 *
 * @param {string} accountId
 * @param {'INCOMING'|'OUTGOING'|null} direction - filter by direction, or null for all
 * @returns {Promise<Object[]>}
 */
export const getMonthlyTransactions = async (
  accountId,
  direction = null,
  retriveUSDB,
) => {
  const now = new Date();
  return getTransactionsInRange({
    accountId,
    startTime: new Date(now.getFullYear(), now.getMonth(), 1).getTime(),
    endTime: new Date(now.getFullYear(), now.getMonth() + 1, 1).getTime(),
    direction,
    asset: retriveUSDB ? 'usd' : 'btc',
  });
};

export const getBulkPaymentGroupTransferIds = async accountId => {
  try {
    await ensureSparkDatabaseReady();

    const query = `
      SELECT sparkID, json_extract(details, '$.sparkTransferIds') as sparkTransferIds
      FROM ${SPARK_TRANSACTIONS_TABLE_NAME}
      WHERE accountId = ?
      AND json_extract(details, '$.isBulkPayment') = 1
    `;

    const rows = await sqlLiteDB.getAllAsync(query, [String(accountId)]);
    const transferIds = new Set();

    for (const row of rows) {
      // A USD bulk send is one token tx (row id = its hash) with an output per
      // recipient; ingest keys outputs 2+ as `${hash}:n` and hides them by hash.
      if (row.sparkID) transferIds.add(row.sparkID);
      try {
        const ids = JSON.parse(row.sparkTransferIds);
        if (Array.isArray(ids)) {
          for (const id of ids) {
            if (id) transferIds.add(id);
          }
        }
      } catch {
        continue;
      }
    }

    return transferIds;
  } catch (error) {
    console.error('Error fetching bulk payment group transfer IDs:', error);
    return new Set();
  }
};

export const getBulkSparkTransactions = async (sparkIDs, accountId = null) => {
  if (!sparkIDs || sparkIDs.length === 0) return new Map();

  try {
    await ensureSparkDatabaseReady();

    const placeholders = sparkIDs.map(() => '?').join(',');
    const query = accountId
      ? `
      SELECT * FROM ${SPARK_TRANSACTIONS_TABLE_NAME}
      WHERE accountId = ? AND sparkID IN (${placeholders})
    `
      : `
      SELECT * FROM ${SPARK_TRANSACTIONS_TABLE_NAME}
      WHERE sparkID IN (${placeholders})
    `;

    const params = accountId ? [accountId, ...sparkIDs] : sparkIDs;
    const results = await sqlLiteDB.getAllAsync(query, params);

    // Create a Map for O(1) lookups
    const txMap = new Map();
    for (const tx of results) {
      txMap.set(tx.sparkID, tx);
    }

    return txMap;
  } catch (error) {
    console.error('Error fetching bulk spark transactions:', error);
    return new Map();
  }
};

// Real incoming payments for the txids contacts say they sent. A contact
// message is only a claim; the wallet's own row is the proof. Token rows are
// keyed by txHash, so match the sender's id against the row id, its txHash and
// its Breez payment id. Returns Map(txid -> { amount, isToken, decimals, status }).
export const getReceivedContactPayments = async txids => {
  const map = new Map();
  if (!txids?.length) return map;
  try {
    await ensureSparkDatabaseReady();
    const ph = txids.map(() => '?').join(',');
    const rows = await sqlLiteDB.getAllAsync(
      `SELECT sparkID, paymentStatus, details FROM ${SPARK_TRANSACTIONS_TABLE_NAME}
       WHERE json_extract(details, '$.direction') = 'INCOMING'
       AND (sparkID IN (${ph})
         OR json_extract(details, '$.txHash') IN (${ph})
         OR json_extract(details, '$.breezPaymentId') IN (${ph}))`,
      [...txids, ...txids, ...txids],
    );
    const wanted = new Set(txids);
    for (const row of rows) {
      const d = JSON.parse(row.details);
      const payment = {
        amount: Number(d.amount) || 0,
        isToken: !!d.isLRC20Payment,
        decimals: Number(d.tokenMetadata?.decimals ?? 6),
        status: row.paymentStatus,
      };
      for (const key of [row.sparkID, d.txHash, d.breezPaymentId]) {
        if (key && wanted.has(key)) map.set(key, payment);
      }
    }
  } catch (error) {
    console.error('Error fetching received contact payments:', error);
  }
  return map;
};

export const deleteBulkSparkContactTransactions = async sparkIDs => {
  if (!sparkIDs || sparkIDs.length === 0) return 0;

  try {
    await ensureSparkDatabaseReady();

    const placeholders = sparkIDs.map(() => '?').join(',');
    const query = `
      DELETE FROM ${SPARK_REQUEST_IDS_TABLE_NAME}
      WHERE sparkID IN (${placeholders})
    `;

    const result = await sqlLiteDB.runAsync(query, sparkIDs);

    // sqlite typically exposes number of affected rows like this
    return result?.changes ?? 0;
  } catch (error) {
    console.error('Error deleting bulk spark transactions:', error);
    return 0;
  }
};

export const getAllPendingSparkPayments = async accountId => {
  try {
    await ensureSparkDatabaseReady();
    let query = `
      SELECT * 
      FROM ${SPARK_TRANSACTIONS_TABLE_NAME} 
      WHERE paymentStatus = ?
    `;
    const params = ['pending'];

    if (accountId !== undefined && accountId !== null && accountId !== '') {
      query += ` AND accountId = ?`;
      params.push(String(accountId));
    }

    const result = await sqlLiteDB.getAllAsync(query.trim(), params);
    return { didWork: true, response: result || [] };
  } catch (error) {
    console.error('Error fetching pending spark payments:', error);
    return { didWork: false, response: [] };
  }
};

export const getAllSparkContactInvoices = async () => {
  try {
    await ensureSparkDatabaseReady();
    const result = await sqlLiteDB.getAllAsync(
      `SELECT * FROM ${SPARK_REQUEST_IDS_TABLE_NAME}`,
    );
    return result;
  } catch (error) {
    console.error('Error fetching contacts saved transactions:', error);
  }
};

export const addSingleUnpaidSparkTransaction = async tx => {
  if (!tx || !tx.id) {
    console.error('Invalid transaction object');
    return false;
  }

  try {
    await ensureSparkDatabaseReady();
    await sqlLiteDB.runAsync(
      `INSERT INTO ${SPARK_REQUEST_IDS_TABLE_NAME}
       (sparkID, description, sendersPubkey, details)
       VALUES (?, ?, ?, ?)`,
      [tx.id, tx.description, tx.sendersPubkey, JSON.stringify(tx.details)],
    );
    console.log('sucesfully added unpaid contacts invoice', tx);
    return true;
  } catch (error) {
    console.error('Error adding spark transaction:', error);
    return false;
  }
};

export const addBulkUnpaidSparkContactTransactions = async transactions => {
  if (!Array.isArray(transactions) || transactions.length === 0) {
    console.error('Invalid transactions array');
    return { success: false, added: 0, failed: 0 };
  }

  const validTransactions = transactions.filter(tx => tx && tx.id);

  if (validTransactions.length === 0) {
    console.error('No valid transactions to add');
    return { success: false, added: 0, failed: transactions.length };
  }

  try {
    await ensureSparkDatabaseReady();
    const placeholders = validTransactions.map(() => '(?, ?, ?, ?)').join(', ');

    const values = validTransactions.flatMap(tx => [
      tx.id,
      tx.description,
      tx.sendersPubkey,
      JSON.stringify(tx.details),
    ]);

    await sqlLiteDB.runAsync(
      `INSERT INTO ${SPARK_REQUEST_IDS_TABLE_NAME}
       (sparkID, description, sendersPubkey, details)
       VALUES ${placeholders}`,
      values,
    );

    console.log(
      `Successfully added ${validTransactions.length} unpaid contact invoices`,
    );
    return {
      success: true,
      added: validTransactions.length,
      failed: transactions.length - validTransactions.length,
    };
  } catch (error) {
    console.error('Error adding bulk spark contact transactions:', error);
    return { success: false, added: 0, failed: transactions.length };
  }
};

export const deleteSparkContactTransaction = async sparkID => {
  try {
    await ensureSparkDatabaseReady();
    await sqlLiteDB.runAsync(
      `DELETE FROM ${SPARK_REQUEST_IDS_TABLE_NAME} WHERE sparkID = ?`,
      sparkID,
    );

    return true;
  } catch (error) {
    console.error(`Error deleting transaction ${sparkID}:`, error);
    return false;
  }
};

export const getAllUnpaidSparkLightningInvoices = async () => {
  try {
    await ensureSparkDatabaseReady();
    const result = await sqlLiteDB.getAllAsync(
      `SELECT * FROM ${LIGHTNING_REQUEST_IDS_TABLE_NAME}`,
    );
    return result;
  } catch (error) {
    console.error('Error fetching transactions:', error);
  }
};

// Returns a still-valid Liquid->Spark swap lightning request (created by the
// auto-swap flow) so we can reuse it instead of minting a new invoice on every
// balance update or after an app restart. Validity is tracked by the explicit
// `swapExpiresAt` (ms) we store at creation time to avoid SDK timestamp-unit
// ambiguity.
export const getActiveLiquidSwapInvoice = async () => {
  try {
    await ensureSparkDatabaseReady();
    const rows = await sqlLiteDB.getAllAsync(
      `SELECT * FROM ${LIGHTNING_REQUEST_IDS_TABLE_NAME}
       WHERE json_extract(details, '$.isLiquidSwap') = 1`,
    );
    const now = Date.now();
    const active = rows.find(row => {
      try {
        const details = row.details ? JSON.parse(row.details) : {};
        return Number(details.swapExpiresAt) > now;
      } catch {
        return false;
      }
    });
    if (!active) return null;
    try {
      active.details = active.details ? JSON.parse(active.details) : {};
    } catch {
      active.details = {};
    }
    return active;
  } catch (error) {
    console.error('Error fetching active liquid swap invoice:', error);
    return null;
  }
};

export const getAllUnpaidHoldInvoicesFromTxs = async () => {
  try {
    await ensureSparkDatabaseReady();
    const query = `
      SELECT * FROM ${SPARK_TRANSACTIONS_TABLE_NAME}
      WHERE (
        json_extract(details, '$.didClaimHTLC') IS NULL
        OR json_extract(details, '$.didClaimHTLC') = 0
      )
      AND json_extract(details, '$.isHoldInvoice') = 1
      AND paymentStatus = 'pending'
    `;

    const result = await sqlLiteDB.getAllAsync(query);
    return result.map(row => ({
      ...row,
      details: row.details ? JSON.parse(row.details) : {},
    }));
  } catch (err) {
    console.log('error getting all hold invoices from txs', err);
    return [];
  }
};

export const addSingleUnpaidSparkLightningTransaction = async tx => {
  if (!tx || !tx.id) {
    console.error('Invalid transaction object');
    return false;
  }

  try {
    await ensureSparkDatabaseReady();
    await sqlLiteDB.runAsync(
      `INSERT INTO ${LIGHTNING_REQUEST_IDS_TABLE_NAME}
       (sparkID, amount, expiration, description, shouldNavigate, details)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        tx.id,
        Number(tx.amount),
        tx.expiration,
        tx.description,
        tx.shouldNavigate !== undefined ? (tx.shouldNavigate ? 0 : 1) : 0,
        JSON.stringify(tx.details),
      ],
    );
    console.log('sucesfully added unpaid lightning invoice', tx);
    return true;
  } catch (error) {
    console.error('Error adding spark transaction:', error);
    return false;
  }
};
// Bulk version of addSingleUnpaidSparkLightningTransaction: inserts many unpaid
// lightning invoices in a single multi-row INSERT. Used when draining a large
// lnurlPayments backlog on cold start so we don't run N sequential writes.
export const addBulkUnpaidSparkLightningTransactions = async transactions => {
  if (!Array.isArray(transactions) || transactions.length === 0) {
    return { success: false, added: 0, failed: 0 };
  }

  const validTransactions = transactions.filter(tx => tx && tx.id);

  if (validTransactions.length === 0) {
    console.error('No valid unpaid lightning transactions to add');
    return { success: false, added: 0, failed: transactions.length };
  }

  try {
    await ensureSparkDatabaseReady();
    const placeholders = validTransactions
      .map(() => '(?, ?, ?, ?, ?, ?)')
      .join(', ');

    const values = validTransactions.flatMap(tx => [
      tx.id,
      Number(tx.amount),
      tx.expiration,
      tx.description,
      tx.shouldNavigate !== undefined ? (tx.shouldNavigate ? 0 : 1) : 0,
      JSON.stringify(tx.details),
    ]);

    await sqlLiteDB.runAsync(
      `INSERT INTO ${LIGHTNING_REQUEST_IDS_TABLE_NAME}
       (sparkID, amount, expiration, description, shouldNavigate, details)
       VALUES ${placeholders}`,
      values,
    );

    console.log(
      `Successfully added ${validTransactions.length} unpaid lightning invoices`,
    );
    return {
      success: true,
      added: validTransactions.length,
      failed: transactions.length - validTransactions.length,
    };
  } catch (error) {
    console.error('Error adding bulk unpaid lightning transactions:', error);
    return { success: false, added: 0, failed: transactions.length };
  }
};

export const getSingleSparkLightningRequest = async sparkRequestID => {
  if (!sparkRequestID) {
    console.error('Invalid sparkRequestID provided');
    return null;
  }

  try {
    await ensureSparkDatabaseReady();
    const rows = await sqlLiteDB.getAllAsync(
      `SELECT * FROM ${LIGHTNING_REQUEST_IDS_TABLE_NAME} WHERE sparkID = ?`,
      [sparkRequestID],
    );

    if (!rows.length) {
      console.error('Lightning request not found for sparkID:', sparkRequestID);
      return null;
    }

    const request = rows[0];
    if (request.details) {
      try {
        request.details = JSON.parse(request.details);
      } catch (error) {
        console.warn('Failed to parse request details JSON');
      }
    }

    return request;
  } catch (error) {
    console.error('Error fetching single lightning request:', error);
    return null;
  }
};
export const updateSparkTransactionDetails = async (
  sparkRequestID,
  newDetails,
) => {
  if (!sparkRequestID || typeof newDetails !== 'object') {
    console.error('Invalid arguments passed to updateSparkTransactionDetails');
    return false;
  }

  try {
    await ensureSparkDatabaseReady();

    const rows = await sqlLiteDB.getAllAsync(
      `SELECT details FROM ${LIGHTNING_REQUEST_IDS_TABLE_NAME} WHERE sparkID = ?`,
      [sparkRequestID],
    );

    if (!rows.length) {
      console.error('Transaction not found for sparkID:', sparkRequestID);
      return false;
    }

    let existingDetails = {};
    try {
      existingDetails = rows[0].details ? JSON.parse(rows[0].details) : {};
    } catch {
      console.warn('Failed to parse existing details JSON, resetting it');
    }

    const mergedDetails = {
      ...existingDetails,
      ...newDetails,
    };

    await sqlLiteDB.runAsync(
      `UPDATE ${LIGHTNING_REQUEST_IDS_TABLE_NAME}
       SET details = ?
       WHERE sparkID = ?`,
      [JSON.stringify(mergedDetails), sparkRequestID],
    );

    if (newDetails.performSwaptoUSD) {
      flashnetAutoSwapsEventListener.emit(
        HANDLE_FLASHNET_AUTO_SWAP,
        sparkRequestID,
      );
    }

    return true;
  } catch (error) {
    console.error('Error updating spark transaction details:', error);
    return false;
  }
};

export const getPendingAutoSwaps = async () => {
  try {
    await ensureSparkDatabaseReady();

    const query = `
      SELECT * FROM ${LIGHTNING_REQUEST_IDS_TABLE_NAME}
      WHERE json_extract(details, '$.finalSparkID') IS NOT NULL
        AND (json_extract(details, '$.performSwaptoUSD') = 1
             OR json_extract(details, '$.performSwaptoUSD') IS NULL)
        AND (json_extract(details, '$.completedSwaptoUSD') IS NULL 
             OR json_extract(details, '$.completedSwaptoUSD') = 0)
    `;

    const result = await sqlLiteDB.getAllAsync(query);

    return result.map(row => ({
      ...row,
      details: row.details ? JSON.parse(row.details) : {},
    }));
  } catch (error) {
    console.error('Error fetching pending auto swaps:', error);
    return [];
  }
};

export const getActiveAutoSwapByAmount = async amount => {
  try {
    await ensureSparkDatabaseReady();
    const query = `
      SELECT * FROM ${LIGHTNING_REQUEST_IDS_TABLE_NAME}
      WHERE json_extract(details, '$.swapInitiated') = 1
        AND json_extract(details, '$.swapAmount') = ?
        AND (json_extract(details, '$.completedSwaptoUSD') IS NULL 
             OR json_extract(details, '$.completedSwaptoUSD') = 0)
      ORDER BY json_extract(details, '$.lastSwapAttempt') DESC
      LIMIT 1
    `;
    const result = await sqlLiteDB.getAllAsync(query, [amount]);
    if (result.length > 0) {
      return {
        ...result[0],
        details: result[0].details ? JSON.parse(result[0].details) : {},
      };
    }
    return null;
  } catch (error) {
    console.error('Error finding swap by amount:', error);
    return null;
  }
};

// export const updateSingleSparkTransaction = async (saved_spark_id, updates) => {
//   // updates should be an object like { status: 'COMPLETED' }
//   // saved_spark_id needs to match that of the stored transaction and then you can update the saved_id
//   try {
//     const fields = Object.keys(updates)
//       .map(key => `${key} = ?`)
//       .join(', ');
//     const values = Object.values(updates);

//     await sqlLiteDB.runAsync(
//       `UPDATE ${SPARK_TRANSACTIONS_TABLE_NAME} SET ${fields} WHERE sparkID = ?`,
//       ...values,
//       saved_spark_id,
//     );
//     // Emit event
//     handleEventEmitterPost(
//       sparkTransactionsEventEmitter,
//       SPARK_TX_UPDATE_ENVENT_NAME,
//       'transactions',
//     );

//     return true;
//   } catch (error) {
//     console.error(`Error updating transaction:`, error);
//     return false;
//   }
// };

export const bulkUpdateSparkTransactions = async (transactions, ...data) => {
  const [
    updateType = 'transactions',
    fee = 0,
    passedBalance = 0,
    shouldUpdateDescription = false,
  ] = data;
  console.log(transactions, 'transactions list in bulk updates');
  if (!Array.isArray(transactions) || transactions.length === 0) return;

  return addToBulkUpdateQueue(async () => {
    try {
      await ensureSparkDatabaseReady();

      // Label SAR incoming txs before they are persisted/displayed. Runs as the
      // first step of the queued op (so write ordering is preserved) and before
      // BEGIN TRANSACTION (so it never holds the SQLite write lock); a short
      // internal timeout bounds how long it can stall the queue.
      try {
        await labelSpendAndReplaceIncoming(transactions, sqlLiteDB);
      } catch (e) {
        console.warn('SAR incoming correlation failed:', e);
      }

      console.log('Running bulk updates', updateType);
      console.log(transactions);

      // Step 1: Format and deduplicate transactions
      const processedTransactions = new Map();

      // First pass: collect and merge transactions by final sparkID
      for (const rawTx of transactions) {
        // New SDK returns BigInt amounts/fees; JSON.stringify throws on them.
        // Number is safe for sat-scale values; fall back to string beyond 2^53.
        const tx = {
          ...rawTx,
          details: JSON.parse(
            JSON.stringify(rawTx.details ?? {}, (_, v) =>
              typeof v === 'bigint'
                ? v <= BigInt(Number.MAX_SAFE_INTEGER) &&
                  v >= BigInt(Number.MIN_SAFE_INTEGER)
                  ? Number(v)
                  : v.toString()
                : v,
            ),
          ),
        };
        const finalSparkId = tx.id;
        const accountId = tx.accountId;
        const tempSparkId = tx.useTempId ? tx.tempId : tx.id;
        const removeDuplicateKey = `${finalSparkId}_${accountId}`;

        if (processedTransactions.has(removeDuplicateKey)) {
          const existingTx = processedTransactions.get(removeDuplicateKey);

          // Merge details efficiently - only override if new value is meaningful
          const mergedDetails = { ...existingTx.details };
          for (const key in tx.details) {
            const value = tx.details[key];
            if (
              shouldUseIncomingDetailValue(
                key,
                value,
                mergedDetails[key],
                shouldUpdateDescription,
              )
            ) {
              mergedDetails[key] = value;
            }
          }

          console.log('Existing details', existingTx.details);
          console.log('merged detials', mergedDetails);

          // Update with merged data
          existingTx.paymentStatus = resolvePaymentStatusForUpdate(
            tx.paymentStatus,
            existingTx.paymentStatus,
            tx.paymentType,
            tx.details,
          );
          existingTx.paymentType = resolvePaymentTypeForUpdate(
            tx.paymentType,
            existingTx.paymentType,
          );
          existingTx.accountId = tx.accountId || existingTx.accountId;
          existingTx.details = mergedDetails;
          existingTx.useTempId = tx.useTempId || existingTx.useTempId;
          // Only stay update-only if EVERY merged contributor opted in. If any
          // sibling wants a normal insert, honor it (defaults to insert).
          existingTx.updateOnly = Boolean(
            existingTx.updateOnly && tx.updateOnly,
          );
        } else {
          processedTransactions.set(removeDuplicateKey, {
            sparkID: finalSparkId,
            tempSparkId: tx.useTempId ? tempSparkId : null,
            paymentStatus: tx.paymentStatus,
            paymentType: tx.paymentType || 'unknown',
            accountId: tx.accountId || 'unknown',
            details: tx.details ?? {},
            useTempId: tx.useTempId,
            // When set, this write may only update an existing row. If the row is
            // gone (e.g. a settled payment already replaced a placeholder), skip
            // the insert so we don't resurrect a duplicate.
            updateOnly: tx.updateOnly,
          });
        }
      }

      // Step 2: Batch fetch all existing transactions in one query
      const allSparkIds = [];
      const allTempIds = [];
      const accountIds = [];

      for (const [key, tx] of processedTransactions) {
        allSparkIds.push(tx.sparkID);
        accountIds.push(tx.accountId);
        if (tx.tempSparkId && tx.tempSparkId !== tx.sparkID) {
          allTempIds.push(tx.tempSparkId);
        }
      }

      // Create a single query with OR conditions for better performance
      const placeholders = allSparkIds.map(() => '?').join(',');
      const accountPlaceholders = accountIds.map(() => '?').join(',');

      let existingTxQuery = `
        SELECT * FROM ${SPARK_TRANSACTIONS_TABLE_NAME} 
        WHERE sparkID IN (${placeholders})
      `;

      if (allTempIds.length > 0) {
        const tempPlaceholders = allTempIds.map(() => '?').join(',');
        existingTxQuery += ` OR sparkID IN (${tempPlaceholders})`;
      }

      const existingTxs = await sqlLiteDB.getAllAsync(
        existingTxQuery,
        allTempIds.length > 0 ? [...allSparkIds, ...allTempIds] : allSparkIds,
      );

      // Build lookup maps for O(1) access
      const existingTxMap = new Map();
      const existingTempTxMap = new Map();

      for (const tx of existingTxs) {
        const key = `${tx.sparkID}_${tx.accountId}`;
        existingTxMap.set(key, tx);

        // Also map by sparkID for temp lookups
        for (const [_, processedTx] of processedTransactions) {
          if (processedTx.tempSparkId === tx.sparkID) {
            const tempKey = `${processedTx.tempSparkId}_${tx.accountId}`;
            existingTempTxMap.set(tempKey, tx);
          }
        }
      }

      // Step 3: Begin database transaction
      await sqlLiteDB.execAsync('BEGIN TRANSACTION');
      let includedFailed = false;

      // Helper function to merge details
      const mergeDetails = (existingDetailsStr, newDetails) => {
        let existingDetails = {};
        try {
          existingDetails = JSON.parse(existingDetailsStr);
        } catch {}

        const merged = { ...existingDetails };
        for (const key in newDetails) {
          const value = newDetails[key];
          if (
            shouldUseIncomingDetailValue(
              key,
              value,
              merged[key],
              shouldUpdateDescription,
            )
          ) {
            merged[key] = value;
          }
        }
        return JSON.stringify(merged);
      };

      // Step 4: Process each unique transaction
      for (const [removeDuplicateKey, processedTx] of processedTransactions) {
        const [finalSparkId, accountId] = removeDuplicateKey.split('_');

        const existingTx = existingTxMap.get(removeDuplicateKey);
        const tempKey = processedTx.tempSparkId
          ? `${processedTx.tempSparkId}_${accountId}`
          : null;
        const existingTempTx = tempKey ? existingTempTxMap.get(tempKey) : null;

        if (processedTx.paymentStatus === 'failed') {
          includedFailed = true;
        }

        if (existingTx) {
          // if (processedTx.paymentStatus === 'failed') {
          //   includedFailed = true;
          //   await sqlLiteDB.runAsync(
          //     `DELETE FROM ${SPARK_TRANSACTIONS_TABLE_NAME} WHERE sparkID = ? AND accountId = ?`,
          //     [finalSparkId, accountId],
          //   );

          //   if (existingTempTx && processedTx.tempSparkId !== finalSparkId) {
          //     await sqlLiteDB.runAsync(
          //       `DELETE FROM ${SPARK_TRANSACTIONS_TABLE_NAME} WHERE sparkID = ? AND accountId = ?`,
          //       [processedTx.tempSparkId, accountId],
          //     );
          //   }
          // } else {
          // A same-batch temp-id rename can race an earlier writer that already
          // inserted a row under the FINAL sparkID (e.g. the transfer:claimed
          // placeholder landing before the claim path's rename). The temp row
          // still carries details the final row lacks (deposit address, txid,
          // description…), and it is about to be deleted below — so fold its
          // details into the update first, with the incoming details winning.
          const tempDetails = (() => {
            try {
              return existingTempTx?.details
                ? JSON.parse(existingTempTx.details)
                : {};
            } catch {
              return {};
            }
          })();
          const mergedDetails = mergeDetails(existingTx.details, {
            ...tempDetails,
            ...processedTx.details,
          });
          let paymentStatus = resolvePaymentStatusForUpdate(
            processedTx.paymentStatus,
            existingTx.paymentStatus,
            processedTx.paymentType,
            processedTx.details,
          );
          // A Flashnet stablecoin order (spend-and-replace funding, USD->LN) is
          // done when the orchestrator says so, not when its token transfer
          // settles. Only checkFlashnetStablecoinStatusLogic (which always
          // writes runcount) may complete it; it and SAR incoming labeling only
          // run on pending rows. Breez ingest can race the row's first write.
          if (
            paymentStatus === 'completed' &&
            existingTx.paymentStatus === 'pending' &&
            processedTx.details?.runcount == null &&
            JSON.parse(mergedDetails).isFlashnetStablecoin === true
          ) {
            paymentStatus = 'pending';
          }
          const paymentType = resolvePaymentTypeForUpdate(
            processedTx.paymentType,
            existingTx.paymentType,
          );

          await sqlLiteDB.runAsync(
            `UPDATE ${SPARK_TRANSACTIONS_TABLE_NAME}
               SET paymentStatus = ?, paymentType = ?, accountId = ?, details = ?
               WHERE sparkID = ? AND accountId = ?`,
            [
              paymentStatus,
              paymentType,
              processedTx.accountId,
              mergedDetails,
              finalSparkId,
              accountId,
            ],
          );

          if (existingTempTx && processedTx.tempSparkId !== finalSparkId) {
            await sqlLiteDB.runAsync(
              `DELETE FROM ${SPARK_TRANSACTIONS_TABLE_NAME} WHERE sparkID = ? AND accountId = ?`,
              [processedTx.tempSparkId, accountId],
            );
          }
          // }
        } else if (existingTempTx) {
          // if (processedTx.paymentStatus === 'failed') {
          //   includedFailed = true;
          //   await sqlLiteDB.runAsync(
          //     `DELETE FROM ${SPARK_TRANSACTIONS_TABLE_NAME} WHERE sparkID = ? AND accountId = ?`,
          //     [processedTx.tempSparkId, accountId],
          //   );
          // } else {
          const mergedDetails = mergeDetails(
            existingTempTx.details,
            processedTx.details,
          );
          const paymentStatus = resolvePaymentStatusForUpdate(
            processedTx.paymentStatus,
            existingTempTx.paymentStatus,
            processedTx.paymentType,
            processedTx.details,
          );
          const paymentType = resolvePaymentTypeForUpdate(
            processedTx.paymentType,
            existingTempTx.paymentType,
          );

          await sqlLiteDB.runAsync(
            `UPDATE ${SPARK_TRANSACTIONS_TABLE_NAME}
               SET sparkID = ?, paymentStatus = ?, paymentType = ?, accountId = ?, details = ?
               WHERE sparkID = ? AND accountId = ?`,
            [
              finalSparkId,
              paymentStatus,
              paymentType,
              processedTx.accountId,
              mergedDetails,
              processedTx.tempSparkId,
              accountId,
            ],
          );
          // }
        } else if (!processedTx.updateOnly) {
          // if (processedTx.paymentStatus !== 'failed') {
          await sqlLiteDB.runAsync(
            `INSERT INTO ${SPARK_TRANSACTIONS_TABLE_NAME}
               (sparkID, paymentStatus, paymentType, accountId, details)
               VALUES (?, ?, ?, ?, ?)`,
            [
              finalSparkId,
              processedTx.paymentStatus,
              processedTx.paymentType,
              processedTx.accountId,
              JSON.stringify({
                ...withSnapshotFiatValue(processedTx.details),
                dateAddedToDb: Date.now(),
              }),
            ],
          );
          // } else {
          //   includedFailed = true;
          // }
        }
      }

      console.log('committing transactions');
      await sqlLiteDB.execAsync('COMMIT');
      console.log('running sql event emitter');

      handleEventEmitterPost(
        sparkTransactionsEventEmitter,
        SPARK_TX_UPDATE_ENVENT_NAME,
        includedFailed ? 'fullUpdate' : updateType,
        fee,
        passedBalance,
      );

      return true;
    } catch (error) {
      console.error('Error upserting transactions batch:', error);
      try {
        await sqlLiteDB.execAsync('ROLLBACK');
      } catch (rollbackError) {
        console.error('Error rolling back transaction:', rollbackError);
      }
      return false;
    }
  });
};

export const addSingleSparkTransaction = async (
  tx,
  updateType = 'fullUpdate',
) => {
  if (!tx || !tx.id) {
    console.error('Invalid transaction object');
    return false;
  }

  return runSerializedSparkDbWrite(async () => {
    try {
      await ensureSparkDatabaseReady();
      const newDetails = tx.details;
      await sqlLiteDB.runAsync(
        `INSERT INTO ${SPARK_TRANSACTIONS_TABLE_NAME}
         (sparkID, paymentStatus, paymentType, accountId, details)
         VALUES (?, ?, ?, ?, ?)`,
        [
          tx.id,
          tx.paymentStatus,
          tx.paymentType ?? 'unknown',
          tx.accountId ?? 'unknown',
          JSON.stringify({
            ...withSnapshotFiatValue(newDetails ?? {}),
            dateAddedToDb: Date.now(),
          }),
        ],
      );
      // Emit event

      handleEventEmitterPost(
        sparkTransactionsEventEmitter,
        SPARK_TX_UPDATE_ENVENT_NAME,
        updateType,
      );

      return true;
    } catch (error) {
      console.error('Error adding spark transaction:', error);
      return false;
    }
  });
};

export const deleteSparkTransaction = async sparkID => {
  try {
    await ensureSparkDatabaseReady();
    await sqlLiteDB.runAsync(
      `DELETE FROM ${SPARK_TRANSACTIONS_TABLE_NAME} WHERE sparkID = ?`,
      sparkID,
    );
    // Emit event
    handleEventEmitterPost(
      sparkTransactionsEventEmitter,
      SPARK_TX_UPDATE_ENVENT_NAME,
      'transactions',
    );

    return true;
  } catch (error) {
    console.error(`Error deleting transaction ${sparkID}:`, error);
    return false;
  }
};

export const deleteUnpaidSparkLightningTransaction = async sparkID => {
  try {
    await ensureSparkDatabaseReady();
    await sqlLiteDB.runAsync(
      `DELETE FROM ${LIGHTNING_REQUEST_IDS_TABLE_NAME} WHERE sparkID = ?`,
      sparkID,
    );
    return true;
  } catch (error) {
    console.error(`Error deleting transaction ${sparkID}:`, error);
    return false;
  }
};

export const deleteSparkTransactionTable = async () => {
  try {
    await ensureSparkDatabaseReady();
    await sqlLiteDB.execAsync(
      `DROP TABLE IF EXISTS ${SPARK_TRANSACTIONS_TABLE_NAME}`,
    );
    return true;
  } catch (error) {
    console.error('Error deleting spark_transactions table:', error);
    return false;
  }
};

// --- tx_links: one activity row per user action ------------------------------
// A link row ties a stored Spark tx (a "leg", e.g. a swap's outgoing leg) to the
// row the user actually performed (the "lead"). Lists hide legs unless the
// action failed (SUPPRESSED_IDS_SQL).

export const insertTxLinks = async rows => {
  const list = (rows || []).filter(
    row => row?.sparkID && row?.groupId && row?.kind && row?.role,
  );
  if (!list.length) return true;

  return runSerializedSparkDbWrite(async () => {
    try {
      await ensureSparkDatabaseReady();
      // The startup link migration can run before initializeSparkDatabase
      // (fired un-awaited from splash) has created this table on an upgrade.
      await sqlLiteDB.execAsync(
        `CREATE TABLE IF NOT EXISTS ${TX_LINKS_TABLE_NAME} (sparkID TEXT PRIMARY KEY, groupId TEXT NOT NULL, kind TEXT NOT NULL, role TEXT NOT NULL);`,
      );
      await sqlLiteDB.execAsync('BEGIN');
      for (const row of list) {
        await sqlLiteDB.runAsync(
          `INSERT OR IGNORE INTO ${TX_LINKS_TABLE_NAME} (sparkID, groupId, kind, role) VALUES (?, ?, ?, ?)`,
          [
            String(row.sparkID),
            String(row.groupId),
            String(row.kind),
            String(row.role),
          ],
        );
      }
      await sqlLiteDB.execAsync('COMMIT');
      return true;
    } catch (error) {
      console.error('Error inserting tx links:', error);
      try {
        await sqlLiteDB.execAsync('ROLLBACK');
      } catch (rollbackError) {
        console.error('Error rolling back tx links insert:', rollbackError);
      }
      return false;
    }
  });
};

// A live flow knows better than the migration (e.g. it learns the real
// lead row after the leg was already written), so this overwrites the row.
export const promoteTxLink = async row => {
  if (!row?.sparkID || !row?.groupId || !row?.kind || !row?.role) return false;

  return runSerializedSparkDbWrite(async () => {
    try {
      await ensureSparkDatabaseReady();
      await sqlLiteDB.runAsync(
        `INSERT OR REPLACE INTO ${TX_LINKS_TABLE_NAME} (sparkID, groupId, kind, role) VALUES (?, ?, ?, ?)`,
        [
          String(row.sparkID),
          String(row.groupId),
          String(row.kind),
          String(row.role),
        ],
      );
      return true;
    } catch (error) {
      console.error('Error promoting tx link:', error);
      return false;
    }
  });
};

export const getLinkedLegIds = async () => {
  try {
    await ensureSparkDatabaseReady();
    const rows = await sqlLiteDB.getAllAsync(
      `SELECT sparkID FROM ${TX_LINKS_TABLE_NAME} WHERE role = 'leg'`,
    );
    return (rows || []).map(row => row.sparkID);
  } catch (error) {
    console.error('Error fetching linked leg ids:', error);
    return [];
  }
};

// The ids the activity lists must hide. Read-time decision, so the order rows
// and links arrive in does not matter.
export const getActionIndex = async () => {
  try {
    await ensureSparkDatabaseReady();
    const suppressed = await sqlLiteDB.getAllAsync(SUPPRESSED_IDS_SQL);
    return {
      suppressedIds: new Set((suppressed || []).map(row => row.sparkID)),
    };
  } catch (error) {
    console.error('Error building action index:', error);
    // Never blank the list because the index failed; show today's behaviour.
    return { suppressedIds: new Set() };
  }
};

// Drops a whole link group so its legs render as plain rows. Used when an
// action fails before its lead row is written (the swap ran, the payment
// didn't). Serialized after any pending linkTxs write for the same group.
export const deleteTxLinkGroup = async groupId => {
  if (!groupId) return false;

  return runSerializedSparkDbWrite(async () => {
    try {
      await ensureSparkDatabaseReady();
      await sqlLiteDB.runAsync(
        `DELETE FROM ${TX_LINKS_TABLE_NAME} WHERE groupId = ?`,
        [String(groupId)],
      );
      return true;
    } catch (error) {
      console.error('Error deleting tx link group:', error);
      return false;
    }
  });
};

// A pay-with-swap / gift-swap links its legs before the lead row exists. If the
// app dies in between, neither linkTxs(lead) nor unlinkTxs runs and the legs
// stay hidden for good. Called once per cold start, when no such flow can be
// in flight, to drop those lead-less groups so their legs render.
export const DELETE_LEADLESS_SWAP_GROUPS_SQL = `DELETE FROM ${TX_LINKS_TABLE_NAME}
  WHERE kind IN ('paySwap', 'giftSwap')
    AND groupId NOT IN (
      SELECT groupId FROM ${TX_LINKS_TABLE_NAME} WHERE role = 'lead'
    )`;

export const deleteLeadlessSwapGroups = async () =>
  runSerializedSparkDbWrite(async () => {
    try {
      await ensureSparkDatabaseReady();
      await sqlLiteDB.runAsync(DELETE_LEADLESS_SWAP_GROUPS_SQL);
      return true;
    } catch (error) {
      console.error('Error deleting lead-less tx link groups:', error);
      return false;
    }
  });

// Swap code used to write its own token rows under Flashnet's "hash:vout" id
// while Breez ingest stores the same payment under the bare hash, so each
// swap/auto-convert payout showed twice and tx_links (bare ids) only matched
// the unlabeled copy. Folds the app row's details into the Breez row and drops
// it. Only rows the Breez row itself points at (breezPaymentId) are merged;
// a "hash:vout" row ingest kept for a second output has its own breezPaymentId.
export const TOKEN_ID_DUPLICATES_SQL = `SELECT a.sparkID AS dupId, b.sparkID AS bareId, a.accountId AS accountId
  FROM ${SPARK_TRANSACTIONS_TABLE_NAME} a
  JOIN ${SPARK_TRANSACTIONS_TABLE_NAME} b
    ON b.sparkID = substr(a.sparkID, 1, instr(a.sparkID, ':') - 1)
   AND b.accountId = a.accountId
  WHERE instr(a.sparkID, ':') > 0
    AND json_valid(a.details) AND json_valid(b.details)
    AND json_extract(a.details, '$.breezPaymentId') IS NULL
    AND json_extract(b.details, '$.breezPaymentId') = a.sparkID`;

// sparkID is only unique per account (the same token tx hash is a row in both
// accounts of an own-account transfer), so every write is account-scoped.
// Params: [dupId, accountId, bareId, accountId].
export const MERGE_TOKEN_ID_DUPLICATE_SQL = `UPDATE ${SPARK_TRANSACTIONS_TABLE_NAME}
  SET details = json_patch(details,
    (SELECT details FROM ${SPARK_TRANSACTIONS_TABLE_NAME} WHERE sparkID = ? AND accountId = ?))
  WHERE sparkID = ? AND accountId = ?`;
// Params: [dupId, accountId].
export const DELETE_TOKEN_ID_DUPLICATE_SQL = `DELETE FROM ${SPARK_TRANSACTIONS_TABLE_NAME}
  WHERE sparkID = ? AND accountId = ?`;

export const mergeTokenIdDuplicates = async () =>
  runSerializedSparkDbWrite(async () => {
    try {
      await ensureSparkDatabaseReady();
      const rows = (await sqlLiteDB.getAllAsync(TOKEN_ID_DUPLICATES_SQL)) || [];
      if (!rows.length) return 0;

      await sqlLiteDB.execAsync('BEGIN TRANSACTION');
      try {
        for (const { dupId, bareId, accountId } of rows) {
          await sqlLiteDB.runAsync(MERGE_TOKEN_ID_DUPLICATE_SQL, [
            dupId,
            accountId,
            bareId,
            accountId,
          ]);
          await sqlLiteDB.runAsync(DELETE_TOKEN_ID_DUPLICATE_SQL, [
            dupId,
            accountId,
          ]);
        }
        await sqlLiteDB.execAsync('COMMIT');
      } catch (error) {
        await sqlLiteDB.execAsync('ROLLBACK');
        throw error;
      }
      return rows.length;
    } catch (error) {
      console.error('Error merging token id duplicates:', error);
      return -1;
    }
  });

export const deleteTxLinksTable = async () => {
  try {
    await ensureSparkDatabaseReady();
    await sqlLiteDB.execAsync(`DROP TABLE IF EXISTS ${TX_LINKS_TABLE_NAME}`);
    return true;
  } catch (error) {
    console.error('Error deleting tx_links table:', error);
    return false;
  }
};

// Breez send-intent ledger + bulk send groups (see sendIntents.js).
export const deleteBreezIntentTables = async () => {
  try {
    await ensureSparkDatabaseReady();
    await sqlLiteDB.execAsync(`
      DROP TABLE IF EXISTS breez_send_intents;
      DROP TABLE IF EXISTS breez_bulk_items;
      DROP TABLE IF EXISTS breez_bulk_groups;
    `);
    return true;
  } catch (error) {
    console.error('Error deleting breez intent tables:', error);
    return false;
  }
};

export const deleteSparkContactsTransactionsTable = async () => {
  try {
    await ensureSparkDatabaseReady();
    await sqlLiteDB.execAsync(
      `DROP TABLE IF EXISTS ${SPARK_REQUEST_IDS_TABLE_NAME}`,
    );
    return true;
  } catch (error) {
    console.error('Error deleting spark_transactions table:', error);
    return false;
  }
};

export const deleteUnpaidSparkLightningTransactionTable = async () => {
  try {
    await ensureSparkDatabaseReady();
    await sqlLiteDB.execAsync(
      `DROP TABLE IF EXISTS ${LIGHTNING_REQUEST_IDS_TABLE_NAME}`,
    );
    return true;
  } catch (error) {
    console.error('Error deleting spark_transactions table:', error);
    return false;
  }
};

// Drops the spend-and-replace intent table (same shared Spark db file as the
// transaction tables). Recreated empty by initializeSparkDatabase. Returns
// true/false.
export const deleteSpendAndReplaceTable = async () => {
  try {
    await ensureSparkDatabaseReady();
    await sqlLiteDB.runAsync(`DROP TABLE IF EXISTS ${SPEND_AND_REPLACE_TABLE}`);
    return true;
  } catch (error) {
    console.error('Error deleting spend and replace table:', error);
    return false;
  }
};

export const cleanStalePendingSparkLightningTransactions = async () => {
  try {
    await ensureSparkDatabaseReady();
    const twoWeeksAgo = new Date();
    twoWeeksAgo.setDate(twoWeeksAgo.getDate() - 14);
    const twoWeeksAgoISO = twoWeeksAgo.toISOString();
    // Delete where status is 'INVOICE_CREATED' and expires_at_time is not null and in the past
    await sqlLiteDB.runAsync(
      `DELETE FROM ${LIGHTNING_REQUEST_IDS_TABLE_NAME}
       WHERE expiration < ?`,
      twoWeeksAgoISO,
    );
    console.log('Stale spark transactions cleaned up');
    return true;
  } catch (error) {
    console.error('Error cleaning stale spark transactions:', error);
    return false;
  }
};

// Run an arbitrary spark-DB write through the same FIFO queue that serializes
// bulkUpdateSparkTransactions, so independent BEGIN/COMMIT scopes on the shared
// sqlLiteDB connection can never interleave.
export const runSerializedSparkDbWrite = operation =>
  addToBulkUpdateQueue(operation);

const addToBulkUpdateQueue = async operation => {
  console.log('Adding transaction to bulk updates que');
  return new Promise((resolve, reject) => {
    bulkUpdateTransactionQueue.push({
      operation,
      resolve,
      reject,
    });

    if (!isProcessingBulkUpdate) {
      processBulkUpdateQueue();
    }
  });
};

const processBulkUpdateQueue = async () => {
  console.log('Processing bulk updates que');
  if (isProcessingBulkUpdate || bulkUpdateTransactionQueue.length === 0) {
    return;
  }

  isProcessingBulkUpdate = true;

  while (bulkUpdateTransactionQueue.length > 0) {
    const { operation, resolve, reject } = bulkUpdateTransactionQueue.shift();

    try {
      const result = await operation();
      resolve(result);
    } catch (error) {
      reject(error);
    }
  }

  isProcessingBulkUpdate = false;
};
