// A received payment whose auto-swap already has a quote must never be
// swapped again blindly: only a swap the service says never got (or refunded)
// the deposit may be retried.
jest.mock('../../app/functions/spark/flashnet', () => ({}));
jest.mock('../../context-store/appStatus', () => ({}));
jest.mock('../../context-store/sparkContext', () => ({}));
jest.mock('../../context-store/activeAccount', () => ({}));
jest.mock('../../context-store/keys', () => ({}));
jest.mock('../../context-store/authContext', () => ({}));
jest.mock('../../app/functions/spark', () => ({}));
jest.mock('../../app/functions', () => ({}));
jest.mock('../../app/functions/spark/handleFlashnetTransferIds', () => ({}));
jest.mock('../../app/functions/spark/orchestraSwaps', () => ({
  getSwap: jest.fn(),
}));
jest.mock('../../app/functions/spark/transactions', () => ({
  updateSparkTransactionDetails: jest.fn(async () => {}),
}));

const { getSwap } = require('../../app/functions/spark/orchestraSwaps');
const {
  updateSparkTransactionDetails,
} = require('../../app/functions/spark/transactions');
const {
  resolveRecordedAutoSwap,
} = require('../../context-store/flashnetContext');

const run = (status, details = {}) => {
  getSwap.mockResolvedValueOnce(status === null ? false : { status });
  return resolveRecordedAutoSwap('tx1', { autoSwapId: 'q.tag', ...details });
};

describe('resolveRecordedAutoSwap', () => {
  beforeEach(() => jest.clearAllMocks());

  test.each(['completed', 'failed'])('%s: marked done, no retry', async s => {
    expect(await run(s)).toBe(false);
    expect(updateSparkTransactionDetails).toHaveBeenCalledWith('tx1', {
      completedSwaptoUSD: true,
      swapExecuting: false,
    });
  });

  test.each(['refunded', 'expired'])('%s: cleared, safe to retry', async s => {
    expect(await run(s)).toBe(true);
    expect(updateSparkTransactionDetails.mock.calls[0][1].autoSwapId).toBe(
      null,
    );
  });

  test('awaiting_deposit with a recorded deposit waits', async () => {
    expect(
      await run('awaiting_deposit', {
        autoSwapDepositTxId: 'd1',
        autoSwapExpiresAt: 1,
      }),
    ).toBe(false);
    expect(updateSparkTransactionDetails).not.toHaveBeenCalled();
  });

  test('awaiting_deposit long past expiry with no deposit retries', async () => {
    expect(
      await run('awaiting_deposit', {
        autoSwapExpiresAt: Date.now() - 11 * 60_000,
      }),
    ).toBe(true);
  });

  test('awaiting_deposit just after expiry waits (deposit may be in flight)', async () => {
    expect(
      await run('awaiting_deposit', { autoSwapExpiresAt: Date.now() - 60_000 }),
    ).toBe(false);
  });

  test.each(['processing', 'refunding', null])(
    '%s: waits, no write',
    async s => {
      expect(await run(s)).toBe(false);
      expect(updateSparkTransactionDetails).not.toHaveBeenCalled();
    },
  );
});
