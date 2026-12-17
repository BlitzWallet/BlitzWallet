// A received payment whose auto-swap already has a quote must never be swapped
// again on a remote status alone (SEC-02 / F-04). A retry needs local proof the
// recorded deposit moved no funds (net): its send intent provably never went
// out, or the order's refund is a verified incoming row of this wallet.
jest.mock('../../app/functions/spark/flashnet', () => ({}));
jest.mock('../../context-store/appStatus', () => ({}));
jest.mock('../../context-store/sparkContext', () => ({}));
jest.mock('../../context-store/activeAccount', () => ({}));
jest.mock('../../context-store/keys', () => ({}));
jest.mock('../../context-store/authContext', () => ({}));
jest.mock('../../app/functions/spark', () => ({
  checkSendIntentStatus: jest.fn(),
}));
jest.mock('../../app/functions', () => ({}));
jest.mock('../../app/functions/spark/handleFlashnetTransferIds', () => ({}));
jest.mock('../../app/functions/spark/orchestraSwaps', () => ({
  getSwap: jest.fn(),
}));
jest.mock('../../app/functions/spark/transactions', () => ({
  updateSparkTransactionDetails: jest.fn(async () => true),
  getBulkSparkTransactions: jest.fn(async () => new Map()),
  bulkUpdateSparkTransactions: jest.fn(async () => {}),
}));

const { getSwap } = require('../../app/functions/spark/orchestraSwaps');
const { checkSendIntentStatus } = require('../../app/functions/spark');
const {
  updateSparkTransactionDetails,
  getBulkSparkTransactions,
  bulkUpdateSparkTransactions,
} = require('../../app/functions/spark/transactions');
const {
  resolveRecordedAutoSwap,
} = require('../../context-store/flashnetContext');

const QUOTED_AT = Date.now() - 60 * 60_000;
// A quote recorded by the current handleAutoSwap (intent id + amount + time).
const recorded = (over = {}) => ({
  autoSwapId: 'q.tag',
  autoSwapExpiresAt: QUOTED_AT + 2 * 60_000,
  autoSwapIntentId: 'intent-1',
  autoSwapAmountIn: '5000',
  autoSwapQuotedAt: QUOTED_AT,
  ...over,
});
const LONG_AGO = Date.now() - 11 * 60_000; // past expiry + grace

const refundRow = (over = {}) => ({
  sparkID: 'refund-1',
  paymentStatus: 'completed',
  paymentType: 'spark',
  accountId: 'acct',
  details: JSON.stringify({
    direction: 'INCOMING',
    amount: 4990,
    time: QUOTED_AT + 5 * 60_000,
    ...over,
  }),
});
const localRows = (...rows) =>
  getBulkSparkTransactions.mockImplementation(
    async ids =>
      new Map(
        rows.filter(r => ids.includes(r.sparkID)).map(r => [r.sparkID, r]),
      ),
  );

const run = (swap, details = recorded()) => {
  getSwap.mockResolvedValueOnce(swap);
  return resolveRecordedAutoSwap('tx1', details);
};
const lastWrite = () =>
  updateSparkTransactionDetails.mock.calls.at(-1)?.[1] ?? null;

describe('resolveRecordedAutoSwap', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    getBulkSparkTransactions.mockImplementation(async () => new Map());
    updateSparkTransactionDetails.mockImplementation(async () => true);
  });

  test.each(['completed', 'failed', 'expired'])(
    '%s: marked done for good, never retried',
    async status => {
      expect(await run({ status })).toBe(false);
      expect(lastWrite()).toEqual({
        completedSwaptoUSD: true,
        swapExecuting: false,
      });
      expect(checkSendIntentStatus).not.toHaveBeenCalled();
    },
  );

  test.each(['processing', 'refunding'])(
    '%s: waits, no write',
    async status => {
      expect(await run({ status })).toBe(false);
      expect(updateSparkTransactionDetails).not.toHaveBeenCalled();
    },
  );

  test.each([false, { error: { code: 'unavailable' } }])(
    'backend unreachable / in-band error (%p): waits, no write',
    async res => {
      expect(await run(res)).toBe(false);
      expect(updateSparkTransactionDetails).not.toHaveBeenCalled();
    },
  );

  describe('refunded', () => {
    test('without a refund tx id: waits', async () => {
      expect(await run({ status: 'refunded' })).toBe(false);
      expect(updateSparkTransactionDetails).not.toHaveBeenCalled();
    });

    test('refund id not in the local history: waits (a remote refunded is not proof)', async () => {
      expect(await run({ status: 'refunded', refundTxId: 'refund-1' })).toBe(
        false,
      );
      expect(updateSparkTransactionDetails).not.toHaveBeenCalled();
      expect(bulkUpdateSparkTransactions).not.toHaveBeenCalled();
    });

    test('verified local refund: claims it, clears the quote, safe to retry', async () => {
      localRows(refundRow());
      expect(await run({ status: 'refunded', refundTxId: 'refund-1' })).toBe(
        true,
      );
      expect(bulkUpdateSparkTransactions).toHaveBeenCalledWith([
        expect.objectContaining({
          id: 'refund-1',
          updateOnly: true,
          details: { autoSwapRefundFor: 'q.tag' },
        }),
      ]);
      expect(lastWrite()).toMatchObject({
        autoSwapId: null,
        autoSwapIntentId: null,
        autoSwapRefundIds: ['refund-1'],
      });
    });

    test.each([
      ['outgoing', { direction: 'OUTGOING' }],
      ['a USDB transfer', { isLRC20Payment: true }],
      ['more than the deposit', { amount: 5001 }],
      ['zero', { amount: 0 }],
      ['older than the quote', { time: QUOTED_AT - 5 * 60_000 }],
      ['claimed by another swap', { autoSwapRefundFor: 'other.tag' }],
    ])('a refund row that is %s is not proof', async (_n, over) => {
      localRows(refundRow(over));
      expect(await run({ status: 'refunded', refundTxId: 'refund-1' })).toBe(
        false,
      );
      expect(bulkUpdateSparkTransactions).not.toHaveBeenCalled();
    });

    test('a pending refund row is not proof', async () => {
      localRows({ ...refundRow(), paymentStatus: 'pending' });
      expect(await run({ status: 'refunded', refundTxId: 'refund-1' })).toBe(
        false,
      );
    });

    test('a refund already used for this receive is not proof again', async () => {
      localRows(refundRow());
      expect(
        await run(
          { status: 'refunded', refundTxId: 'refund-1' },
          recorded({ autoSwapRefundIds: ['refund-1'] }),
        ),
      ).toBe(false);
    });

    test('a legacy quote without amount/time can never be proven refunded', async () => {
      localRows(refundRow());
      expect(
        await run(
          { status: 'refunded', refundTxId: 'refund-1' },
          { autoSwapId: 'q.tag', autoSwapExpiresAt: QUOTED_AT },
        ),
      ).toBe(false);
    });

    test('the claim write failing means no retry', async () => {
      localRows(refundRow());
      bulkUpdateSparkTransactions.mockRejectedValueOnce(new Error('db'));
      expect(await run({ status: 'refunded', refundTxId: 'refund-1' })).toBe(
        false,
      );
      expect(updateSparkTransactionDetails).not.toHaveBeenCalled();
    });

    test('unverified for longer than the tracking window: left as BTC for good', async () => {
      expect(
        await run(
          { status: 'refunded', refundTxId: 'refund-1' },
          recorded({ autoSwapExpiresAt: Date.now() - 8 * 24 * 3600_000 }),
        ),
      ).toBe(false);
      expect(lastWrite()).toEqual({
        completedSwaptoUSD: true,
        swapExecuting: false,
      });
    });
  });

  describe('awaiting_deposit (also what a 404 order reads as)', () => {
    const awaiting = { status: 'awaiting_deposit' };

    test('with a recorded deposit tx: waits for the poller', async () => {
      expect(
        await run(
          awaiting,
          recorded({ autoSwapDepositTxId: 'd1', autoSwapExpiresAt: 1 }),
        ),
      ).toBe(false);
      expect(updateSparkTransactionDetails).not.toHaveBeenCalled();
      expect(checkSendIntentStatus).not.toHaveBeenCalled();
    });

    test('just after expiry: waits (deposit may be in flight)', async () => {
      expect(
        await run(
          awaiting,
          recorded({ autoSwapExpiresAt: Date.now() - 60_000 }),
        ),
      ).toBe(false);
      expect(checkSendIntentStatus).not.toHaveBeenCalled();
    });

    test('send intent provably never went out: safe to retry', async () => {
      checkSendIntentStatus.mockResolvedValueOnce({ status: 'failed' });
      expect(
        await run(awaiting, recorded({ autoSwapExpiresAt: LONG_AGO })),
      ).toBe(true);
      expect(checkSendIntentStatus).toHaveBeenCalledWith({
        intentId: 'intent-1',
      });
      expect(lastWrite()).toMatchObject({ autoSwapId: null });
    });

    test.each(['completed', 'pending'])(
      'send intent %s (deposit left, never recorded): done, never re-swapped (F-04)',
      async status => {
        checkSendIntentStatus.mockResolvedValueOnce({
          status,
          payment: { id: 'dep' },
        });
        expect(
          await run(awaiting, recorded({ autoSwapExpiresAt: LONG_AGO })),
        ).toBe(false);
        expect(lastWrite()).toEqual({
          completedSwaptoUSD: true,
          swapExecuting: false,
        });
      },
    );

    test('send outcome unknown: waits, keeps the evidence', async () => {
      checkSendIntentStatus.mockResolvedValueOnce({ status: 'unknown' });
      expect(
        await run(awaiting, recorded({ autoSwapExpiresAt: LONG_AGO })),
      ).toBe(false);
      expect(updateSparkTransactionDetails).not.toHaveBeenCalled();
    });

    test('a quote recorded with no intent id (missing evidence): never re-swapped', async () => {
      expect(
        await run(awaiting, {
          autoSwapId: 'q.tag',
          autoSwapExpiresAt: LONG_AGO,
        }),
      ).toBe(false);
      expect(checkSendIntentStatus).not.toHaveBeenCalled();
      expect(lastWrite()).toEqual({
        completedSwaptoUSD: true,
        swapExecuting: false,
      });
    });

    test('clearing the quote failing to persist means no retry', async () => {
      checkSendIntentStatus.mockResolvedValueOnce({ status: 'failed' });
      updateSparkTransactionDetails.mockResolvedValueOnce(false);
      expect(
        await run(awaiting, recorded({ autoSwapExpiresAt: LONG_AGO })),
      ).toBe(false);
    });
  });

  // The monitor calls this every 30 s with the row as persisted. Each `true`
  // lets handleAutoSwap send one more deposit for the same receive.
  describe('repeated monitor ticks against one receive', () => {
    const tick = async (store, swap) => {
      getSwap.mockResolvedValueOnce(swap);
      return resolveRecordedAutoSwap('tx1', { ...store.details });
    };
    const persisted = details => {
      const store = { details };
      updateSparkTransactionDetails.mockImplementation(async (_id, patch) => {
        store.details = { ...store.details, ...patch };
        return true;
      });
      return store;
    };

    test('a backend that keeps reporting refunded (no landed refund) never authorizes a deposit', async () => {
      const store = persisted(recorded());
      let retries = 0;
      for (let i = 0; i < 50; i++) {
        if (await tick(store, { status: 'refunded', refundTxId: 'refund-1' }))
          retries++;
      }
      expect(retries).toBe(0);
    });

    test('the same refund reported again for later swaps is counted once', async () => {
      localRows(refundRow());
      // The refund row's claim marker is persisted too.
      bulkUpdateSparkTransactions.mockImplementation(async ([w]) => {
        const row = refundRow(w.details);
        localRows(row);
      });
      const store = persisted(recorded());
      let retries = 0;
      for (let i = 0; i < 20; i++) {
        if (await tick(store, { status: 'refunded', refundTxId: 'refund-1' })) {
          retries++;
          // handleAutoSwap records the next quote for the same receive.
          store.details = {
            ...store.details,
            ...recorded({ autoSwapId: `q${i}.tag` }),
            autoSwapRefundIds: store.details.autoSwapRefundIds,
          };
        }
      }
      expect(retries).toBe(1);
    });

    test.each(['expired', 'failed'])(
      'a backend that reports %s never authorizes a deposit',
      async status => {
        const store = persisted(recorded());
        let retries = 0;
        for (let i = 0; i < 10; i++) {
          if (await tick(store, { status })) retries++;
        }
        expect(retries).toBe(0);
      },
    );
  });
});
