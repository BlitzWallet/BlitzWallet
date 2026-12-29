// processSpendAndReplaceIntents is tested with storage mocked and the swap
// dependencies mocked so the real runSpendAndReplace (same module) produces the
// outcomes we steer — same-module function mocking is unreliable under Babel's
// CJS transform, so we drive behavior through its dependencies instead.
jest.mock('../../../app/functions/spark/spendAndReplaceStorage', () => ({
  getEligiblePayments: jest.fn(),
  claimIntents: jest.fn(),
  resolveIntents: jest.fn(),
  releaseIntents: jest.fn(),
  getUnresolvedDeposits: jest.fn(),
}));

jest.mock('../../../app/functions/spark/flashnet', () => ({
  satsToDollars: jest.fn(),
  USD_ASSET_ADDRESS: 'usd-addr',
  BTC_ASSET_ADDRESS: 'btc-addr',
}));

jest.mock('../../../app/functions/spark/transactions', () => ({
  bulkUpdateSparkTransactions: jest.fn(),
  runSerializedSparkDbWrite: jest.fn(operation => operation()),
}));

jest.mock('../../../app/functions/spark/balanceStore', () => ({
  getDollarBalanceToken: jest.fn(),
}));

jest.mock('../../../app/functions/spark/index', () => ({
  sendSparkTokens: jest.fn(),
  checkSendIntentStatus: jest.fn(),
}));

jest.mock('../../../app/constants', () => ({
  USDB_TOKEN_ID: 'usdb-token-id',
}));

jest.mock('../../../db/handleBackend', () => ({
  __esModule: true,
  default: jest.fn(),
}));

jest.mock('nostr-tools', () => ({
  getPublicKey: jest.fn().mockReturnValue('pub-key'),
}));

jest.mock('../../../app/functions/nostrCompatability', () => ({
  privateKeyFromSeedWords: jest.fn().mockResolvedValue('priv-key'),
}));

const {
  getEligiblePayments,
  claimIntents,
  resolveIntents,
  releaseIntents,
  getUnresolvedDeposits,
} = require('../../../app/functions/spark/spendAndReplaceStorage');
const { satsToDollars } = require('../../../app/functions/spark/flashnet');
const {
  getDollarBalanceToken,
} = require('../../../app/functions/spark/balanceStore');
const {
  sendSparkTokens,
  checkSendIntentStatus,
} = require('../../../app/functions/spark/index');
const {
  bulkUpdateSparkTransactions,
} = require('../../../app/functions/spark/transactions');
const fetchBackend = require('../../../db/handleBackend').default;

const {
  processSpendAndReplaceIntents,
} = require('../../../app/functions/spark/spendAndReplace');

const db = {}; // opaque handle; storage is fully mocked
const ACCOUNT = 'acct-1';

const quoteCalls = () =>
  fetchBackend.mock.calls.filter(c => c[0] === 'createSpendAndReplaceQuote');

// poolInfoRef carries the market price; override it to exercise 'no_price'.
const runPass = (overrides = {}) =>
  processSpendAndReplaceIntents({
    db,
    accountId: ACCOUNT,
    mnemonic: 'test mnemonic',
    sparkAddress: 'spark-addr-1',
    t: k => k,
    poolInfoRef: { currentPriceAInB: 100_000_000 },
    ...overrides,
  });

describe('processSpendAndReplaceIntents', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    getEligiblePayments.mockResolvedValue([]);
    getUnresolvedDeposits.mockResolvedValue([]);
    getDollarBalanceToken.mockReturnValue(10_000_000); // $10
    satsToDollars.mockReturnValue(5.0); // $5 needed → 5_000_000 micro
    sendSparkTokens.mockResolvedValue({ didWork: true, response: 'spark-tx-1' });
    fetchBackend.mockImplementation(async method => {
      if (method === 'createSpendAndReplaceQuote') {
        return {
          quoteId: 'quote-1',
          depositAddress: 'spark1qqqqqqqqqqqqqqqqqqqqqqqqdep2',
          amountIn: 5_000_000,
        };
      }
      if (method === 'submitFlashnetStablecoinOrder') {
        return { status: 'pending', orderId: 'order-1' };
      }
      return {};
    });
    resolveIntents.mockResolvedValue(undefined);
    releaseIntents.mockResolvedValue(undefined);
  });

  it('does nothing and runs no swap when there are no eligible payments', async () => {
    getEligiblePayments.mockResolvedValue([]);

    const result = await runPass();

    expect(result).toEqual({ processed: 0 });
    expect(claimIntents).not.toHaveBeenCalled();
    expect(fetchBackend).not.toHaveBeenCalled();
  });

  it('does not swap when discovery finds rows but nothing is freshly claimed', async () => {
    getEligiblePayments.mockResolvedValue([
      { payment_id: 'p1', amount_sats: 5000 },
    ]);
    claimIntents.mockResolvedValue([]); // lost the claim race / already claimed

    const result = await runPass();

    expect(result).toEqual({ processed: 0 });
    expect(fetchBackend).not.toHaveBeenCalled();
    expect(resolveIntents).not.toHaveBeenCalled();
  });

  it('releases claimed rows without swapping when the active account changes after claim', async () => {
    let isActiveAccount = true;
    getEligiblePayments.mockResolvedValue([
      { payment_id: 'p1', amount_sats: 1000 },
    ]);
    claimIntents.mockImplementation(async () => {
      isActiveAccount = false;
      return [{ payment_id: 'p1', amount_sats: 1000 }];
    });

    const result = await runPass({
      isSameActiveAccount: () => isActiveAccount,
    });

    expect(result).toEqual({ processed: 0 });
    expect(fetchBackend).not.toHaveBeenCalled();
    expect(sendSparkTokens).not.toHaveBeenCalled();
    expect(resolveIntents).not.toHaveBeenCalled();
    expect(releaseIntents).toHaveBeenCalledWith(db, ACCOUNT, ['p1']);
  });

  it('batches multiple claimed payments into one swap and marks them completed', async () => {
    getEligiblePayments.mockResolvedValue([
      { payment_id: 'p1', amount_sats: 1000 },
      { payment_id: 'p2', amount_sats: 2000 },
    ]);
    claimIntents.mockResolvedValue([
      { payment_id: 'p1', amount_sats: 1000 },
      { payment_id: 'p2', amount_sats: 2000 },
    ]);

    const result = await runPass();

    expect(result).toEqual({ processed: 2 });
    expect(quoteCalls()).toHaveLength(1); // single batched swap
    expect(releaseIntents).not.toHaveBeenCalled();
    expect(resolveIntents).toHaveBeenCalledWith(db, ACCOUNT, ['p1', 'p2'], {
      status: 'completed',
      swapRequestId: 'quote-1',
      amountSwappedMicro: 5_000_000,
    });
  });

  it('releases the claim (retry, not terminal) when there is no price yet', async () => {
    getEligiblePayments.mockResolvedValue([
      { payment_id: 'p1', amount_sats: 1000 },
    ]);
    claimIntents.mockResolvedValue([{ payment_id: 'p1', amount_sats: 1000 }]);

    const result = await runPass({ poolInfoRef: {} });

    expect(result).toEqual({ processed: 1 });
    expect(releaseIntents).toHaveBeenCalledWith(db, ACCOUNT, ['p1']);
    expect(resolveIntents).not.toHaveBeenCalled();
  });

  it('marks intents failed (terminal) when the backend rejects the quote', async () => {
    fetchBackend.mockImplementation(async method => {
      if (method === 'createSpendAndReplaceQuote') {
        return { error: { message: 'no liquidity' } };
      }
      return {};
    });
    getEligiblePayments.mockResolvedValue([
      { payment_id: 'p1', amount_sats: 1000 },
    ]);
    claimIntents.mockResolvedValue([{ payment_id: 'p1', amount_sats: 1000 }]);

    const result = await runPass();

    expect(result).toEqual({ processed: 1 });
    expect(sendSparkTokens).not.toHaveBeenCalled();
    expect(releaseIntents).not.toHaveBeenCalled();
    expect(resolveIntents).toHaveBeenCalledWith(db, ACCOUNT, ['p1'], {
      status: 'failed',
    });
  });

  it('releases the claim (no terminal resolve) when the quote request fails at the transport layer', async () => {
    // fetchBackend returns false on network/timeout failure — no funds have moved.
    fetchBackend.mockImplementation(async method => {
      if (method === 'createSpendAndReplaceQuote') return false;
      return {};
    });
    getEligiblePayments.mockResolvedValue([
      { payment_id: 'p1', amount_sats: 1000 },
    ]);
    claimIntents.mockResolvedValue([{ payment_id: 'p1', amount_sats: 1000 }]);

    const result = await runPass();

    expect(result).toEqual({ processed: 1 });
    expect(sendSparkTokens).not.toHaveBeenCalled();
    expect(resolveIntents).not.toHaveBeenCalled();
    expect(releaseIntents).toHaveBeenCalledWith(db, ACCOUNT, ['p1']);
  });

  it('releases the claim when the USDB deposit provably failed with a network error', async () => {
    sendSparkTokens.mockResolvedValue({
      didWork: false,
      error: 'Network request failed',
      outcome: 'failed',
    });
    getEligiblePayments.mockResolvedValue([
      { payment_id: 'p1', amount_sats: 1000 },
    ]);
    claimIntents.mockResolvedValue([{ payment_id: 'p1', amount_sats: 1000 }]);

    const result = await runPass();

    expect(result).toEqual({ processed: 1 });
    expect(resolveIntents).not.toHaveBeenCalledWith(
      db,
      ACCOUNT,
      ['p1'],
      expect.objectContaining({ status: 'failed' }),
    );
    expect(releaseIntents).toHaveBeenCalledWith(db, ACCOUNT, ['p1']);
  });

  it('marks failed (terminal) when the USDB deposit fails with a non-network error', async () => {
    sendSparkTokens.mockResolvedValue({
      didWork: false,
      error: 'insufficient token balance',
      outcome: 'failed',
    });
    getEligiblePayments.mockResolvedValue([
      { payment_id: 'p1', amount_sats: 1000 },
    ]);
    claimIntents.mockResolvedValue([{ payment_id: 'p1', amount_sats: 1000 }]);

    const result = await runPass();

    expect(result).toEqual({ processed: 1 });
    expect(releaseIntents).not.toHaveBeenCalled();
    expect(resolveIntents).toHaveBeenCalledWith(db, ACCOUNT, ['p1'], {
      status: 'failed',
    });
  });

  it('reprocesses newly eligible rows on a subsequent pass (drain-loop safe)', async () => {
    getEligiblePayments.mockResolvedValueOnce([
      { payment_id: 'p1', amount_sats: 1000 },
    ]);
    claimIntents.mockResolvedValueOnce([{ payment_id: 'p1', amount_sats: 1000 }]);
    const first = await runPass();
    expect(first).toEqual({ processed: 1 });

    // a payment confirmed mid-pass shows up on the rerun
    getEligiblePayments.mockResolvedValueOnce([
      { payment_id: 'p2', amount_sats: 2000 },
    ]);
    claimIntents.mockResolvedValueOnce([{ payment_id: 'p2', amount_sats: 2000 }]);
    const second = await runPass();
    expect(second).toEqual({ processed: 1 });

    expect(quoteCalls()).toHaveLength(2);
    expect(resolveIntents).toHaveBeenLastCalledWith(
      db,
      ACCOUNT,
      ['p2'],
      expect.objectContaining({ status: 'completed' }),
    );
  });

  // RECV-F01: a lost reply must never release the claim (that buys again).
  describe('deposit with an unknown outcome', () => {
    const claimOne = () => {
      getEligiblePayments.mockResolvedValue([
        { payment_id: 'p1', amount_sats: 1000 },
      ]);
      claimIntents.mockResolvedValue([{ payment_id: 'p1', amount_sats: 1000 }]);
    };
    const unresolved = [
      { payment_id: 'p1', quote_id: 'quote-1', amount_micro: 5_000_000 },
      { payment_id: 'p2', quote_id: 'quote-1', amount_micro: 5_000_000 },
    ];

    it('records the quote on the claim before the deposit, under the same id', async () => {
      claimOne();
      let recordedBeforeSend;
      sendSparkTokens.mockImplementation(async () => {
        recordedBeforeSend = [...resolveIntents.mock.calls];
        return { didWork: true, response: 'spark-tx-1' };
      });

      await runPass();

      expect(recordedBeforeSend).toEqual([
        [
          db,
          ACCOUNT,
          ['p1'],
          {
            status: 'pending',
            swapRequestId: 'quote-1',
            amountSwappedMicro: 5_000_000,
          },
        ],
      ]);
      expect(sendSparkTokens).toHaveBeenCalledTimes(1);
      expect(sendSparkTokens.mock.calls[0][0].intentId).toBe('quote-1');
    });

    it('sends nothing when the quote cannot be recorded', async () => {
      claimOne();
      resolveIntents.mockRejectedValueOnce(new Error('disk full'));

      await runPass();

      expect(sendSparkTokens).not.toHaveBeenCalled();
    });

    it.each([
      ['a network error', 'Network error: request timed out', 'unknown'],
      ['another error', 'Tree service error', 'unknown'],
      ['no outcome at all', 'Network request failed', undefined],
    ])('keeps the claim after %s', async (_, error, outcome) => {
      claimOne();
      sendSparkTokens.mockResolvedValue({ didWork: false, error, outcome });

      await runPass();

      expect(releaseIntents).not.toHaveBeenCalled();
      expect(resolveIntents).toHaveBeenCalledTimes(1); // the quote record only
      expect(resolveIntents.mock.calls[0][3].status).toBe('pending');
    });

    it('finishes a deposit found later, once, without sending again', async () => {
      getUnresolvedDeposits.mockResolvedValue(unresolved);
      checkSendIntentStatus.mockResolvedValue({
        status: 'completed',
        payment: {
          id: 'hash-1:0',
          timestamp: 1_700_000_000,
          details: { txHash: 'hash-1' },
        },
      });

      await runPass();

      expect(checkSendIntentStatus.mock.calls).toEqual([
        [{ intentId: 'quote-1' }],
      ]);
      expect(sendSparkTokens).not.toHaveBeenCalled();
      expect(quoteCalls()).toHaveLength(0);
      const [leg] = bulkUpdateSparkTransactions.mock.calls[0][0];
      expect(leg.id).toBe('hash-1');
      expect(leg.details).toMatchObject({
        quoteId: 'quote-1',
        amount: 5_000_000,
        sarFundingTx: true,
        time: 1_700_000_000_000,
      });
      expect(resolveIntents).toHaveBeenCalledWith(db, ACCOUNT, ['p1', 'p2'], {
        status: 'completed',
        swapRequestId: 'quote-1',
        amountSwappedMicro: 5_000_000,
      });
    });

    it('leaves a still-unknown deposit alone', async () => {
      getUnresolvedDeposits.mockResolvedValue(unresolved);
      checkSendIntentStatus.mockResolvedValue({ status: 'unknown' });

      await runPass();

      expect(sendSparkTokens).not.toHaveBeenCalled();
      expect(resolveIntents).not.toHaveBeenCalled();
      expect(releaseIntents).not.toHaveBeenCalled();
    });

    it('closes a deposit that never happened without buying again', async () => {
      getUnresolvedDeposits.mockResolvedValue(unresolved);
      checkSendIntentStatus.mockResolvedValue({ status: 'failed' });

      await runPass();

      expect(sendSparkTokens).not.toHaveBeenCalled();
      expect(releaseIntents).not.toHaveBeenCalled();
      expect(resolveIntents).toHaveBeenCalledWith(db, ACCOUNT, ['p1', 'p2'], {
        status: 'failed',
      });
    });

    it('still replaces new payments when the lookup throws', async () => {
      claimOne();
      getUnresolvedDeposits.mockRejectedValue(new Error('db locked'));

      await runPass();

      expect(sendSparkTokens).toHaveBeenCalledTimes(1);
    });
  });
});
