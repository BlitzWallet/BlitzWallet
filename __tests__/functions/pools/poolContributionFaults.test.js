/* eslint-env jest */
// Breaks every storage call of a pool contribution in turn. Whatever breaks,
// money leaves at most once and the pool counts it exactly once (APPS-F24).
const mockFault = { at: 0, mode: null, calls: 0 };
const mockSqlite = new (require('node:sqlite').DatabaseSync)(':memory:');
const mockCall = async run => {
  mockFault.calls += 1;
  const { at, mode, calls } = mockFault;
  const hit = mode && (mode === 'outage' ? calls >= at : calls === at);
  if (!hit) return run();
  if (mode === 'landed' || mode === 'killedAfter') run();
  if (mode.startsWith('killed')) return new Promise(() => {});
  throw new Error('database is locked');
};
jest.mock('expo-sqlite', () => ({
  openDatabaseAsync: async () => ({
    execAsync: async sql => mockSqlite.exec(sql),
    runAsync: (sql, params = []) =>
      mockCall(() => ({
        changes: mockSqlite.prepare(sql).run(...params).changes,
      })),
    getAllAsync: (sql, params = []) =>
      mockCall(() => mockSqlite.prepare(sql).all(...params)),
    getFirstAsync: async (sql, params = []) =>
      mockSqlite.prepare(sql).get(...params) ?? null,
  }),
}));
// What really happened, apart from what this device managed to save.
const mockWorld = {};
jest.mock('../../../app/functions/spark', () => ({
  checkSendIntentStatus: async ({ intentId }) =>
    mockWorld.sent.includes(intentId)
      ? { status: 'completed', payment: { amount: 5000n } }
      : { status: 'failed' },
}));
jest.mock('../../../db', () => ({
  addContributionWithTransaction: async (_pool, { contributionId }) => {
    const { poolWrite, counted } = mockWorld;
    if (poolWrite === 'down') return false;
    counted[contributionId] = 1;
    return poolWrite !== 'lost';
  },
}));
jest.mock('i18next', () => ({ t: k => k }));

let storage, flow;
const boot = () => {
  jest.resetModules();
  storage = require('../../../app/functions/pools/poolsStorage');
  flow = require('../../../app/functions/pools/poolContributions');
};
const tick = async () => {
  for (let i = 0; i < 30; i++) await new Promise(r => setImmediate(r));
};
const contribution = contributionId => ({
  contributionId,
  poolId: 'p1',
  amount: 5000,
  createdAt: { seconds: 1700000000, nanoseconds: 0 },
});
const send = reply => async id => {
  if (reply !== 'refused') mockWorld.sent.push(id);
  if (reply === 'paid') return { didWork: true, amountOutSats: 5000 };
  return { didWork: false, outcome: reply === 'lost' ? 'unknown' : 'failed' };
};
// As the app does: tried again until it reports that nothing is left.
const settle = async () => {
  let done = false;
  for (let i = 0; i < 3 && !done; i++) {
    done = await flow.settleOpenContributions().catch(() => false);
  }
  return done;
};

beforeEach(async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {});
  boot();
  mockFault.mode = null;
  await storage.initPoolDb();
  mockSqlite.exec(
    'DELETE FROM openContributionsTable; DELETE FROM contributionsTable;',
  );
  Object.assign(mockWorld, { sent: [], counted: {}, poolWrite: 'ok' });
});

const replies = ['paid', 'lost', 'refused'];
const modes = ['error', 'landed', 'outage', 'killedBefore', 'killedAfter'];
const steps = [1, 2, 3, 4, 5, 6, 7, 8];
const cases = replies.flatMap(reply =>
  ['ok', 'down', 'lost'].flatMap(poolWrite =>
    modes.flatMap(mode => steps.map(at => [reply, poolWrite, mode, at])),
  ),
);

it.each(cases)(
  'payment %s, pool write %s, storage %s at call %i',
  async (reply, poolWrite, mode, at) => {
    mockWorld.poolWrite = poolWrite;
    Object.assign(mockFault, { at, mode, calls: 0 });
    flow.payPoolContribution(contribution('a'), send(reply)).catch(() => {});
    await tick();
    settle(); // the background check, storage still broken
    await tick();
    const paid = mockWorld.sent.length;
    expect(paid).toBeLessThanOrEqual(1);

    // Storage and the pool work again; after a kill the app restarts.
    mockFault.mode = null;
    mockWorld.poolWrite = 'ok';
    if (mode.startsWith('killed')) boot();
    expect(await settle()).toBe(true);
    expect(await storage.getOpenContributions()).toEqual([]);
    expect(Object.keys(mockWorld.counted)).toHaveLength(paid);

    await flow.payPoolContribution(contribution('b'), send('paid'));
    expect(Object.keys(mockWorld.counted)).toHaveLength(paid + 1);
  },
);

it('a failed read is not mistaken for nothing left to settle', async () => {
  await flow.payPoolContribution(contribution('a'), send('lost'));
  Object.assign(mockFault, { at: 1, mode: 'error', calls: 0 });
  await expect(flow.settleOpenContributions()).rejects.toThrow();
  expect(await settle()).toBe(true);
  expect(mockWorld.counted).toEqual({ a: 1 });
});
