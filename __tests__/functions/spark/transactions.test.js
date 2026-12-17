jest.mock('expo-sqlite', () => ({
  openDatabaseAsync: jest.fn(),
}));

jest.mock('../../../app/functions/handleEventEmitters', () => ({
  handleEventEmitterPost: jest.fn(),
}));

import {
  buildFilterQuery,
  DELETE_LEADLESS_SWAP_GROUPS_SQL,
  DELETE_TOKEN_ID_DUPLICATE_SQL,
  MERGE_TOKEN_ID_DUPLICATE_SQL,
  SPARK_TRANSACTIONS_TABLE_NAME,
  TOKEN_ID_DUPLICATES_SQL,
  SUPPRESSED_IDS_SQL,
  TX_LINKS_TABLE_NAME,
} from '../../../app/functions/spark/transactions';

describe('buildFilterQuery', () => {
  const ACC = 'test-account-id';

  it('returns base query with only accountId when no filters active', () => {
    const { query, params } = buildFilterQuery(
      { directions: [], dateRange: null, types: [] },
      ACC,
    );
    expect(params).toEqual([ACC]);
    expect(query).toContain('accountId = ?');
    expect(query).not.toContain("json_extract(details, '$.direction')");
    expect(query).not.toContain("json_extract(details, '$.time') >=");
    expect(query).toContain('ORDER BY json_extract');
    expect(query).toContain(SPARK_TRANSACTIONS_TABLE_NAME);
  });

  it('maps sent direction to OUTGOING', () => {
    const { query, params } = buildFilterQuery(
      { directions: ['sent'], dateRange: null, types: [] },
      ACC,
    );
    expect(query).toContain("json_extract(details, '$.direction') IN (?)");
    expect(params).toContain('OUTGOING');
  });

  it('maps received direction to INCOMING', () => {
    const { params } = buildFilterQuery(
      { directions: ['received'], dateRange: null, types: [] },
      ACC,
    );
    expect(params).toContain('INCOMING');
  });

  it('includes both directions when both selected', () => {
    const { query, params } = buildFilterQuery(
      { directions: ['sent', 'received'], dateRange: null, types: [] },
      ACC,
    );
    expect(params).toContain('OUTGOING');
    expect(params).toContain('INCOMING');
    expect(query).toContain("json_extract(details, '$.direction')");
  });

  it('adds date cutoff as absolute ms timestamp for 7d', () => {
    const fixedNow = 1000000000000; // fixed timestamp
    const { query, params } = buildFilterQuery(
      { directions: [], dateRange: '7d', types: [] },
      ACC,
      fixedNow,
    );
    expect(query).toContain("json_extract(details, '$.time') >= ?");
    const cutoff = params.find(
      p =>
        typeof p === 'number' &&
        p > 1_000_000_000_000 - 7 * 24 * 60 * 60 * 1001,
    );
    expect(cutoff).toBeDefined();
    expect(cutoff).toBe(fixedNow - 7 * 24 * 60 * 60 * 1000);
  });

  it('adds Lightning type as paymentType condition', () => {
    const { query, params } = buildFilterQuery(
      { directions: [], dateRange: null, types: ['Lightning'] },
      ACC,
    );
    expect(query).toContain('paymentType = ?');
    expect(params).toContain('lightning');
  });

  it('ORs multiple types together', () => {
    const { query, params } = buildFilterQuery(
      { directions: [], dateRange: null, types: ['Lightning', 'Bitcoin'] },
      ACC,
    );
    expect(query).toMatch(/paymentType = \?.*OR.*paymentType = \?/);
    expect(params).toContain('lightning');
    expect(params).toContain('bitcoin');
  });

  it('combines direction AND date AND type with AND logic', () => {
    const { query, params } = buildFilterQuery(
      { directions: ['sent'], dateRange: '30d', types: ['Spark'] },
      ACC,
    );
    expect(query).toContain("json_extract(details, '$.direction')");
    expect(query).toContain("json_extract(details, '$.time')");
    expect(query).toContain('paymentType = ?');
    expect(params).toContain('OUTGOING');
    expect(params).toContain('spark');
  });

  it('wraps each type clause in parens to preserve AND/OR precedence', () => {
    // Contacts clause contains AND internally — must be wrapped so it ORs correctly
    const { query } = buildFilterQuery(
      { directions: [], dateRange: null, types: ['Contacts', 'Lightning'] },
      ACC,
    );
    // Should be: AND ((contacts_expr) OR (paymentType = ?))
    expect(query).toMatch(/\(\(.*\) OR \(.*\)\)/);
  });

  it('adds 1y date cutoff as absolute ms timestamp', () => {
    const fixedNow = 1000000000000;
    const { params } = buildFilterQuery(
      { directions: [], dateRange: '1y', types: [] },
      ACC,
      fixedNow,
    );
    const cutoff = params.find(
      p =>
        typeof p === 'number' &&
        p > 1_000_000_000_000 - 365 * 24 * 60 * 60 * 1001,
    );
    expect(cutoff).toBeDefined();
    expect(cutoff).toBe(fixedNow - 365 * 24 * 60 * 60 * 1000);
  });

  it('Swaps type generates clause with showSwapLabel and isLRC20Payment conditions', () => {
    const { query, params } = buildFilterQuery(
      { directions: [], dateRange: null, types: ['Swaps'] },
      ACC,
    );
    expect(query).toContain('showSwapLabel');
    expect(query).toContain('isLRC20Payment');
    // Swaps has no bound params beyond accountId
    expect(params).toEqual([ACC]);
  });

  it('Gifts type generates isGift condition with no extra params', () => {
    const { query, params } = buildFilterQuery(
      { directions: [], dateRange: null, types: ['Gifts'] },
      ACC,
    );
    expect(query).toContain("json_extract(details, '$.isGift') = 1");
    expect(params).toEqual([ACC]);
  });

  it('both directions produces two IN placeholders', () => {
    const { query } = buildFilterQuery(
      { directions: ['sent', 'received'], dateRange: null, types: [] },
      ACC,
    );
    // Robust check: two ? inside the IN clause
    const inClause = query.match(/IN \(([^)]+)\)/)?.[1] ?? '';
    expect(inClause.split('?').length - 1).toBe(2);
  });

  it('searchTerm adds a case-insensitive LIKE on description with %term% param', () => {
    const { query, params } = buildFilterQuery(
      { directions: [], dateRange: null, types: [], searchTerm: 'Coffee' },
      ACC,
    );
    expect(query).toContain(
      "LOWER(json_extract(details, '$.description')) LIKE ?",
    );
    expect(params).toEqual([ACC, '%coffee%']);
  });

  it('empty or whitespace searchTerm adds no LIKE clause', () => {
    for (const searchTerm of ['', '   ', undefined]) {
      const { query, params } = buildFilterQuery(
        { directions: [], dateRange: null, types: [], searchTerm },
        ACC,
      );
      expect(query).not.toContain('LIKE ?');
      expect(params).toEqual([ACC]);
    }
  });
});

describe('tx_links', () => {
  const ACC = 'test-account-id';

  // Runs the real SQL: legs hide unless the action failed or its lead row is
  // missing; a group with no lead yet (in flight / legacy hidden) stays hidden.
  it('suppressed-ids SQL hides payment-action legs unless the action failed', () => {
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(':memory:');
    db.exec(
      `CREATE TABLE ${TX_LINKS_TABLE_NAME} (sparkID TEXT PRIMARY KEY, groupId TEXT, kind TEXT, role TEXT);
       CREATE TABLE ${SPARK_TRANSACTIONS_TABLE_NAME} (sparkID TEXT, paymentStatus TEXT, details TEXT);`,
    );
    const link = db.prepare(
      `INSERT INTO ${TX_LINKS_TABLE_NAME} VALUES (?, ?, ?, ?)`,
    );
    const insertTx = db.prepare(
      `INSERT INTO ${SPARK_TRANSACTIONS_TABLE_NAME} VALUES (?, ?, ?)`,
    );
    const tx = {
      run: (id, status, details = {}) =>
        insertTx.run(id, status, JSON.stringify(details)),
    };

    // ok: lead completed -> leg hidden
    link.run('okLead', 'ok', 'swap', 'lead');
    link.run('okLeg', 'ok', 'swap', 'leg');
    tx.run('okLead', 'completed');
    // pend: lead pending -> leg hidden
    link.run('pendLead', 'pend', 'paySwap', 'lead');
    link.run('pendLeg', 'pend', 'paySwap', 'leg');
    tx.run('pendLead', 'pending');
    // fail: lead failed -> leg shown
    link.run('failLead', 'fail', 'paySwap', 'lead');
    link.run('failLeg', 'fail', 'paySwap', 'leg');
    tx.run('failLead', 'failed');
    // orphan: lead linked but its row missing -> leg shown
    link.run('orphanLead', 'orphan', 'autoConvert', 'lead');
    link.run('orphanLeg', 'orphan', 'autoConvert', 'leg');
    // inflight: no lead yet -> leg hidden (unlinkTxs surfaces it on failure)
    link.run('flightLeg', 'flight', 'paySwap', 'leg');
    // legacy hidden kind -> hidden
    link.run('oldLeg', 'oldLeg', 'hidden', 'leg');
    // manual swap: the Sell side is a linked leg (history re-link) -> shown
    link.run('buyLead', 'manual', 'swap', 'lead');
    link.run('sellLeg', 'manual', 'swap', 'leg');
    tx.run('buyLead', 'completed');
    tx.run('sellLeg', 'completed', {
      showSwapLabel: true,
      direction: 'OUTGOING',
    });
    // spend-and-replace: the Replacement is a linked leg -> shown
    link.run('fundLead', 'sar', 'sar', 'lead');
    link.run('replLeg', 'sar', 'sar', 'leg');
    tx.run('fundLead', 'completed', {
      showSwapLabel: true,
      sarFundingTx: true,
    });
    tx.run('replLeg', 'completed', { isSARIncoming: true });
    // auto-convert pool leg is a payment action -> hidden
    link.run('usdLead', 'auto', 'autoConvert', 'lead');
    link.run('poolLeg', 'auto', 'autoConvert', 'leg');
    tx.run('usdLead', 'completed', { showSwapLabel: true, ln_funding_id: 'x' });
    tx.run('poolLeg', 'completed');
    // pay-with-swap: the Orchestra deposit leg carries showSwapLabel but is a
    // payment-action leg -> hidden
    link.run('payLead', 'pay', 'paySwap', 'lead');
    link.run('payDepositLeg', 'pay', 'paySwap', 'leg');
    tx.run('payLead', 'completed');
    tx.run('payDepositLeg', 'completed', {
      showSwapLabel: true,
      direction: 'OUTGOING',
    });

    const ids = db
      .prepare(SUPPRESSED_IDS_SQL)
      .all()
      .map(r => r.sparkID)
      .sort();

    expect(ids).toEqual([
      'flightLeg',
      'okLeg',
      'oldLeg',
      'payDepositLeg',
      'pendLeg',
      'poolLeg',
    ]);
  });

  it('drops only interrupted paySwap/giftSwap groups (no lead)', () => {
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(':memory:');
    db.exec(
      `CREATE TABLE ${TX_LINKS_TABLE_NAME} (sparkID TEXT PRIMARY KEY, groupId TEXT, kind TEXT, role TEXT);`,
    );
    const link = db.prepare(
      `INSERT INTO ${TX_LINKS_TABLE_NAME} VALUES (?, ?, ?, ?)`,
    );
    link.run('payIn', 'pay', 'paySwap', 'leg'); // interrupted -> dropped
    link.run('payDep', 'pay', 'paySwap', 'leg'); // interrupted -> dropped
    link.run('giftIn', 'gift', 'giftSwap', 'leg'); // interrupted -> dropped
    link.run('okLead', 'ok', 'paySwap', 'lead'); // completed -> kept
    link.run('okLeg', 'ok', 'paySwap', 'leg');
    link.run('oldLeg', 'oldLeg', 'hidden', 'leg'); // hidden on purpose -> kept

    db.exec(DELETE_LEADLESS_SWAP_GROUPS_SQL);

    const ids = db
      .prepare(`SELECT sparkID FROM ${TX_LINKS_TABLE_NAME}`)
      .all()
      .map(r => r.sparkID)
      .sort();
    expect(ids).toEqual(['okLead', 'okLeg', 'oldLeg']);
  });

  it('finds app-written "hash:vout" rows that duplicate a Breez bare-hash row', () => {
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(':memory:');
    db.exec(
      `CREATE TABLE ${SPARK_TRANSACTIONS_TABLE_NAME} (sparkID TEXT, accountId TEXT, details TEXT);`,
    );
    const insert = db.prepare(
      `INSERT INTO ${SPARK_TRANSACTIONS_TABLE_NAME} VALUES (?, ?, ?)`,
    );
    const row = (id, details, acc = ACC) =>
      insert.run(id, acc, JSON.stringify(details));

    // dup: Breez stored "h1" for payment "h1:0"; the app wrote "h1:0" itself.
    row('h1', { breezPaymentId: 'h1:0' });
    row('h1:0', { showSwapLabel: true });
    // second output: ingest kept "h2:1" (its own breezPaymentId) -> not a dup
    row('h2', { breezPaymentId: 'h2:0' });
    row('h2:1', { breezPaymentId: 'h2:1' });
    // app row whose bare row belongs to another payment output -> not a dup
    row('h3', { breezPaymentId: 'h3:1' });
    row('h3:0', { showSwapLabel: true });
    // other account -> not a dup
    row('h4', { breezPaymentId: 'h4:0' }, 'other');
    row('h4:0', { showSwapLabel: true });

    expect(db.prepare(TOKEN_ID_DUPLICATES_SQL).all()).toEqual([
      { dupId: 'h1:0', bareId: 'h1', accountId: ACC },
    ]);
  });

  it('merges a token id duplicate without touching the same hash in another account', () => {
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(':memory:');
    db.exec(
      `CREATE TABLE ${SPARK_TRANSACTIONS_TABLE_NAME} (sparkID TEXT, accountId TEXT, details TEXT);`,
    );
    const insert = db.prepare(
      `INSERT INTO ${SPARK_TRANSACTIONS_TABLE_NAME} VALUES (?, ?, ?)`,
    );
    const row = (id, acc, details) =>
      insert.run(id, acc, JSON.stringify(details));
    // Own-account transfer: both accounts hold the bare hash; MAIN also has
    // an old app-written "hash:vout" copy.
    row('h', 'SAVINGS', { direction: 'OUTGOING', breezPaymentId: 'h:1' });
    row('h', 'MAIN', { direction: 'INCOMING', breezPaymentId: 'h:0' });
    row('h:0', 'MAIN', { direction: 'INCOMING', showSwapLabel: true });
    row('h:0', 'SAVINGS', { direction: 'OUTGOING', note: 'unrelated' });

    for (const { dupId, bareId, accountId } of db
      .prepare(TOKEN_ID_DUPLICATES_SQL)
      .all()) {
      db.prepare(MERGE_TOKEN_ID_DUPLICATE_SQL).run(
        dupId,
        accountId,
        bareId,
        accountId,
      );
      db.prepare(DELETE_TOKEN_ID_DUPLICATE_SQL).run(dupId, accountId);
    }

    const all = db
      .prepare(
        `SELECT sparkID, accountId, details FROM ${SPARK_TRANSACTIONS_TABLE_NAME} ORDER BY accountId, sparkID`,
      )
      .all()
      .map(r => ({ ...r, details: JSON.parse(r.details) }));
    expect(all).toEqual([
      {
        sparkID: 'h',
        accountId: 'MAIN',
        details: {
          direction: 'INCOMING',
          breezPaymentId: 'h:0',
          showSwapLabel: true,
        },
      },
      {
        sparkID: 'h',
        accountId: 'SAVINGS',
        details: { direction: 'OUTGOING', breezPaymentId: 'h:1' },
      },
      {
        sparkID: 'h:0',
        accountId: 'SAVINGS',
        details: { direction: 'OUTGOING', note: 'unrelated' },
      },
    ]);
  });

  it('Swaps filter also matches link leads', () => {
    const { query } = buildFilterQuery(
      { directions: [], dateRange: null, types: ['Swaps'] },
      ACC,
    );
    expect(query).toContain("json_extract(details, '$.showSwapLabel') = 1");
    expect(query).toContain(`FROM ${TX_LINKS_TABLE_NAME}`);
    expect(query).toContain("role = 'lead'");
  });
});
