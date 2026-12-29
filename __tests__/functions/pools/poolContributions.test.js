/* eslint-env jest */
// A pool contribution whose payment result is unknown must be saved before any
// money moves, block a blind second try, and be recorded once (APPS-F24).
jest.mock('expo-sqlite', () => {
  const { DatabaseSync } = require('node:sqlite');
  const sqlite = new DatabaseSync(':memory:');
  return {
    openDatabaseAsync: async () => ({
      execAsync: async sql => sqlite.exec(sql),
      runAsync: async (sql, params = []) => {
        const { changes } = sqlite.prepare(sql).run(...params);
        return { changes };
      },
      getAllAsync: async (sql, params = []) =>
        sqlite.prepare(sql).all(...params),
      getFirstAsync: async (sql, params = []) =>
        sqlite.prepare(sql).get(...params) ?? null,
    }),
  };
});
jest.mock('../../../app/functions/spark', () => ({
  checkSendIntentStatus: jest.fn(),
}));
jest.mock('../../../db', () => ({
  addContributionWithTransaction: jest.fn(),
}));
jest.mock('i18next', () => ({ t: k => k }));

const { checkSendIntentStatus } = require('../../../app/functions/spark');
const { addContributionWithTransaction } = require('../../../db');
const {
  deleteOpenContributionsTable,
  getContributionsForPool,
  getOpenContributions,
  initPoolDb,
  MAX_SETTLE_ATTEMPTS,
} = require('../../../app/functions/pools/poolsStorage');
const {
  payPoolContribution,
  settleContribution,
} = require('../../../app/functions/pools/poolContributions');

const contribution = (contributionId, poolId = 'p1') => ({
  contributionId,
  poolId,
  contributorName: 'Me',
  amount: 5000,
  blitzUserUUID: 'me',
  createdAt: { seconds: 1700000000, nanoseconds: 0 },
});
const LOST = async () => ({ didWork: false, outcome: 'unknown', error: 'x' });
const PAID = async () => ({ didWork: true, amountOutSats: 5000 });
const settleAll = async () =>
  Promise.all((await getOpenContributions()).map(settleContribution));

beforeEach(async () => {
  jest.clearAllMocks();
  addContributionWithTransaction.mockResolvedValue(true);
  await deleteOpenContributionsTable();
  await initPoolDb();
});

it('saves the attempt before the payment and sends under its id', async () => {
  const send = jest.fn(async intentId => {
    const [open] = await getOpenContributions();
    expect(open.contribution.contributionId).toBe(intentId);
    return PAID();
  });
  await payPoolContribution(contribution('c1'), send);
  expect(send).toHaveBeenCalledWith('c1');
  expect(await getOpenContributions()).toEqual([]);
  expect(addContributionWithTransaction).toHaveBeenCalledTimes(1);
});

it('lost reply: refuses a second payment, then records the first once', async () => {
  await payPoolContribution(contribution('c2', 'p2'), LOST);
  const again = jest.fn(PAID);
  await expect(
    payPoolContribution(contribution('c3', 'p2'), again),
  ).rejects.toThrow('statusUnknownMessage');
  expect(again).not.toHaveBeenCalled();

  checkSendIntentStatus.mockResolvedValue({ status: 'unknown' });
  expect(await settleAll()).toEqual([false]);
  expect(addContributionWithTransaction).not.toHaveBeenCalled();

  // What was delivered counts, not what was asked for.
  checkSendIntentStatus.mockResolvedValue({
    status: 'completed',
    payment: { amount: 4990 },
  });
  expect(await settleAll()).toEqual([true]);
  expect(addContributionWithTransaction).toHaveBeenCalledTimes(1);
  expect(addContributionWithTransaction).toHaveBeenCalledWith(
    'p2',
    expect.objectContaining({ contributionId: 'c2', amount: 4990 }),
    4990,
  );
  expect(await getContributionsForPool('p2')).toHaveLength(1);
  expect(await getOpenContributions()).toEqual([]);

  // A deliberate identical contribution is fine from here on.
  await payPoolContribution(contribution('c4', 'p2'), again);
  expect(again).toHaveBeenCalledTimes(1);
});

it('lets only one of two payments at once through', async () => {
  const send = jest.fn(LOST);
  await Promise.allSettled([
    payPoolContribution(contribution('c5'), send),
    payPoolContribution(contribution('c6'), send),
  ]);
  expect(send).toHaveBeenCalledTimes(1);
});

it('does not block another pool', async () => {
  await payPoolContribution(contribution('c7', 'a'), LOST);
  const send = jest.fn(PAID);
  await payPoolContribution(contribution('c8', 'b'), send);
  expect(send).toHaveBeenCalled();
});

it('a definite failure can be tried again at once', async () => {
  const failed = async () => ({ didWork: false, outcome: 'failed' });
  await payPoolContribution(contribution('c9'), failed);
  expect(await getOpenContributions()).toEqual([]);
});

it('frees the pool when the wallet is sure nothing left', async () => {
  await payPoolContribution(contribution('c10'), LOST);
  checkSendIntentStatus.mockResolvedValue({ status: 'failed' });
  expect(await settleAll()).toEqual([true]);
  expect(await getOpenContributions()).toEqual([]);
  expect(addContributionWithTransaction).not.toHaveBeenCalled();
});

it('never judges a payment that is still being sent', async () => {
  checkSendIntentStatus.mockResolvedValue({ status: 'failed' });
  await payPoolContribution(contribution('c11'), async () => {
    expect(await settleAll()).toEqual([false]);
    return PAID();
  });
  expect(checkSendIntentStatus).not.toHaveBeenCalled();
});

it('paid but not recorded: retried, without blocking the pool', async () => {
  addContributionWithTransaction.mockResolvedValueOnce(false);
  await payPoolContribution(contribution('c12'), PAID);
  expect(await getOpenContributions()).toHaveLength(1);

  const send = jest.fn(PAID);
  await payPoolContribution(contribution('c13'), send);
  expect(send).toHaveBeenCalled();

  expect(await settleAll()).toEqual([true]);
  expect(checkSendIntentStatus).not.toHaveBeenCalled();
  expect(addContributionWithTransaction).toHaveBeenLastCalledWith(
    'p1',
    expect.objectContaining({ contributionId: 'c12' }),
    5000,
  );
});

const settleTimes = async times => {
  for (let i = 0; i < times; i++) await settleAll();
};

it('gives up on a contribution the pool keeps rejecting', async () => {
  addContributionWithTransaction.mockResolvedValue(false);
  await payPoolContribution(contribution('c14'), PAID);
  addContributionWithTransaction.mockClear();

  await settleTimes(MAX_SETTLE_ATTEMPTS + 5);
  expect(addContributionWithTransaction).toHaveBeenCalledTimes(
    MAX_SETTLE_ATTEMPTS,
  );
  // Resolves true, so the backoff stops too.
  expect(await settleAll()).toEqual([true]);
});

it('gives up on an unknown payment until the user tries that pool again', async () => {
  checkSendIntentStatus.mockResolvedValue({ status: 'unknown' });
  await payPoolContribution(contribution('c15'), LOST);
  await settleTimes(MAX_SETTLE_ATTEMPTS + 5);
  expect(checkSendIntentStatus).toHaveBeenCalledTimes(MAX_SETTLE_ATTEMPTS);

  // Still never paid blindly, but the refusal starts the lookups over.
  const again = jest.fn(PAID);
  await expect(payPoolContribution(contribution('c16'), again)).rejects.toThrow(
    'statusUnknownMessage',
  );
  expect(again).not.toHaveBeenCalled();
  checkSendIntentStatus.mockResolvedValue({ status: 'failed' });
  expect(await settleAll()).toEqual([true]);
  expect(await getOpenContributions()).toEqual([]);
});
