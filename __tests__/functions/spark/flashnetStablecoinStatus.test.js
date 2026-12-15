// checkFlashnetStablecoinStatusLogic resolves a pending Orchestra swap row. A
// row that exhausts its polls is stamped completed + runcount>20, which the UI
// reads as "swap failed" (isOrchestraSwapFailed). Ways this can go wrong:
//  1. A real backend completion on the last poll is stamped the same way and
//     shown as failed (the user may pay again).
//  2. A backend error/timeout is ever shown as a successful swap.
jest.mock('../../../app/functions/spark', () => ({}));
jest.mock('../../../app/functions/spark/walletRuntime', () => ({}));
jest.mock('../../../app/functions/spark/paymentIngest', () => ({}));
jest.mock('../../../app/functions/spark/transactions', () => ({
  bulkUpdateSparkTransactions: jest.fn(async () => {}),
}));
jest.mock('../../../db/handleBackend', () => ({
  __esModule: true,
  default: jest.fn(),
}));

jest.mock('../../../app/functions/spark/orchestraSwaps', () => ({
  getSwap: jest.fn(),
  submitSwapDeposit: jest.fn(),
  resolveUnknownSwapDeposits: jest.fn(async () => {}),
}));

const fetchBackend = require('../../../db/handleBackend').default;
const {
  getSwap,
  submitSwapDeposit,
} = require('../../../app/functions/spark/orchestraSwaps');
const {
  checkFlashnetStablecoinStatusLogic,
} = require('../../../app/functions/spark/restore');
const {
  isOrchestraSwapFailed,
} = require('../../../app/functions/spark/orchestraLightning');

const pendingRow = runcount => ({
  sparkID: 'deposit-1',
  paymentType: 'spark',
  accountId: 'acct',
  details: { isFlashnetStablecoin: true, quoteId: 'q1', runcount },
});

describe('checkFlashnetStablecoinStatusLogic', () => {
  test('a backend completion on poll 21 is shown as completed, not failed (1)', async () => {
    fetchBackend.mockResolvedValueOnce({ status: 'completed' });
    const update = await checkFlashnetStablecoinStatusLogic(pendingRow(21));
    expect(update.paymentStatus).toBe('completed');
    expect(isOrchestraSwapFailed(update)).toBe(false);
  });

  test('a backend error on poll 21 is never shown as a successful swap (2)', async () => {
    fetchBackend.mockResolvedValueOnce(false);
    const update = await checkFlashnetStablecoinStatusLogic(pendingRow(21));
    expect(isOrchestraSwapFailed(update)).toBe(true);
  });

  describe('rows started through the swap callables (swapId)', () => {
    beforeEach(() => jest.clearAllMocks());

    const swapRow = {
      ...pendingRow(0),
      details: { isFlashnetStablecoin: true, swapId: 'sw_1', runcount: 0 },
    };

    test('completed swap completes the row and never calls the old checker', async () => {
      getSwap.mockResolvedValueOnce({
        status: 'completed',
        destinationTxId: 'dest',
        amountOut: '3000000',
        fee: { amount: '10' },
      });
      const update = await checkFlashnetStablecoinStatusLogic(swapRow);
      expect(getSwap).toHaveBeenCalledWith({ swapId: 'sw_1' });
      expect(fetchBackend).not.toHaveBeenCalled();
      expect(update.paymentStatus).toBe('completed');
      expect(update.details.orchestraCompleted).toBe(true);
      expect(update.details).toMatchObject({
        swapAmountOut: '3000000',
        swapFee: '10',
        destinationTxId: 'dest',
      });
    });

    test('a completed swap with no payout id records the locally found payout', async () => {
      getSwap.mockResolvedValueOnce({
        status: 'completed',
        destinationTxId: null,
        amountOut: '3000000',
      });
      const findPayout = jest.fn(async () => ({ id: 'payout-hash:0' }));
      const row = {
        ...swapRow,
        details: { ...swapRow.details, createdAt: 1_000 },
      };
      const update = await checkFlashnetStablecoinStatusLogic(
        row,
        undefined,
        undefined,
        findPayout,
      );
      expect(findPayout).toHaveBeenCalledWith({
        amount: '3000000',
        since: 1_000,
      });
      expect(update.details.destinationTxId).toBe('payout-hash:0');
    });

    test('refunded swap fails the row and writes the refund row', async () => {
      const {
        bulkUpdateSparkTransactions,
      } = require('../../../app/functions/spark/transactions');
      getSwap.mockResolvedValueOnce({
        status: 'refunded',
        refundTxId: 'ref-1',
      });
      const update = await checkFlashnetStablecoinStatusLogic(swapRow);
      expect(update.paymentStatus).toBe('failed');
      expect(bulkUpdateSparkTransactions).toHaveBeenCalledWith([
        expect.objectContaining({ id: 'ref-1' }),
      ]);
    });

    test('a still-processing swap stays pending and records the tick', async () => {
      getSwap.mockResolvedValueOnce({ status: 'processing' });
      const update = await checkFlashnetStablecoinStatusLogic(swapRow);
      expect(update.paymentStatus).toBe('pending');
      expect(update.details.runcount).toBe(1);
      expect(update.details.lastRunTimestamp).toBeGreaterThan(0);
    });

    test('after 10 ticks a swap row is polled at most every 5 min', async () => {
      const row = {
        ...swapRow,
        details: {
          ...swapRow.details,
          runcount: 12,
          lastRunTimestamp: Date.now() - 60_000,
        },
      };
      expect(await checkFlashnetStablecoinStatusLogic(row)).toBeNull();
      expect(getSwap).not.toHaveBeenCalled();
    });

    test('a swap row is not failed by errors before 7 days', async () => {
      getSwap.mockResolvedValueOnce(false);
      const row = {
        ...swapRow,
        details: {
          ...swapRow.details,
          runcount: 21,
          createdAt: Date.now() - 60 * 60_000,
        },
      };
      const update = await checkFlashnetStablecoinStatusLogic(row);
      expect(update.paymentStatus).toBe('pending');
    });

    test('a swap row unresolved after 7 days is shown as failed', async () => {
      getSwap.mockResolvedValueOnce({ status: 'processing' });
      const row = {
        ...swapRow,
        details: {
          ...swapRow.details,
          createdAt: Date.now() - 8 * 24 * 60 * 60_000,
        },
      };
      const update = await checkFlashnetStablecoinStatusLogic(row);
      expect(update.paymentStatus).toBe('completed');
      expect(isOrchestraSwapFailed(update)).toBe(true);
    });

    test('awaiting_deposit resubmits the sent deposit, throttled', async () => {
      const row = {
        ...swapRow,
        sparkID: 'dep-x',
        details: {
          ...swapRow.details,
          swapId: 'sw_resubmit',
          sourceSparkAddress: 'sp1src',
        },
      };
      getSwap.mockResolvedValue({ status: 'awaiting_deposit' });
      submitSwapDeposit.mockResolvedValue({});
      await checkFlashnetStablecoinStatusLogic(row);
      await checkFlashnetStablecoinStatusLogic(row);
      expect(submitSwapDeposit).toHaveBeenCalledTimes(1);
      expect(submitSwapDeposit).toHaveBeenCalledWith({
        swapId: 'sw_resubmit',
        depositTxId: 'dep-x',
        sourceAddress: 'sp1src',
      });
      getSwap.mockReset();
    });
  });
});
