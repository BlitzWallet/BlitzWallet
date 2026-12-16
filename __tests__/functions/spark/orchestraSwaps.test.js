jest.mock('uuid', () => ({ v4: jest.fn(() => 'uuid-1') }));
jest.mock('../../../db/handleBackend', () => ({
  __esModule: true,
  default: jest.fn(),
}));
jest.mock('../../../app/functions/spark', () => ({
  getSparkAddress: jest.fn(),
  sendSparkPayment: jest.fn(),
  sendSparkTokens: jest.fn(),
  checkSendIntentStatus: jest.fn(),
}));
jest.mock('../../../app/functions/localStorage', () => {
  const store = {};
  return {
    __store: store,
    getLocalStorageItem: jest.fn(async k => store[k] ?? null),
    setLocalStorageItem: jest.fn(async (k, v) => {
      store[k] = v;
    }),
  };
});
jest.mock('../../../app/functions/spark/waitForSwapCompletion', () => ({
  waitForSwapCompletion: jest.fn(),
}));
jest.mock('../../../app/functions/spark/transactions', () => ({
  bulkUpdateSparkTransactions: jest.fn(async () => {}),
}));
jest.mock('../../../app/functions/gift/deriveGiftWallet', () => ({
  getSparkIdentityPublicKey: jest.fn(async () => ({ publicKeyHex: 'acct' })),
}));
jest.mock('../../../app/constants', () => ({ USDB_TOKEN_ID: 'usdb-token' }));

const fetchBackend = require('../../../db/handleBackend').default;
const {
  getSparkAddress,
  sendSparkPayment,
  sendSparkTokens,
} = require('../../../app/functions/spark');
const {
  waitForSwapCompletion,
} = require('../../../app/functions/spark/waitForSwapCompletion');
const {
  bulkUpdateSparkTransactions,
} = require('../../../app/functions/spark/transactions');
const {
  runSwap,
  setSwapAuthKeys,
  BTC_TO_USDB_ROUTE,
  USDB_TO_BTC_ROUTE,
} = require('../../../app/functions/spark/orchestraSwaps');

const quote = (over = {}) => ({
  swapId: 'sw_1',
  routeId: BTC_TO_USDB_ROUTE,
  status: 'awaiting_deposit',
  amountIn: '5000',
  estimatedOut: '3000000',
  depositAddress: 'spark1qqqqqqqqqqqqqqqqqqqqqqqqdep',
  expiresAt: Date.now() + 120_000,
  ...over,
});
const done = (over = {}) => ({
  ...quote(),
  status: 'completed',
  amountOut: '3000000',
  destinationTxId: 'dest-1',
  ...over,
});
const FAST = { pollMs: 1, retryDelayMs: 1, waitMs: 60 };
const calls = method => fetchBackend.mock.calls.filter(c => c[0] === method);

// handlers: method -> response (value or fn)
const backend = handlers =>
  fetchBackend.mockImplementation(async (method, payload) => {
    const h = handlers[method];
    return typeof h === 'function' ? h(payload) : h;
  });

describe('runSwap', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    setSwapAuthKeys({ contactsPrivateKey: 'priv', publicKey: 'pub' });
    getSparkAddress.mockResolvedValue({ didWork: true, response: 'own-addr' });
    sendSparkPayment.mockResolvedValue({
      didWork: true,
      response: { id: 'dep-btc' },
    });
    sendSparkTokens.mockResolvedValue({ didWork: true, response: 'dep-usdb' });
    waitForSwapCompletion.mockResolvedValue(undefined);
  });

  it('a completed order without a payout id waits for the payout by amount', async () => {
    backend({
      createSwap: quote(),
      submitSwapDeposit: quote(),
      getSwap: done({ destinationTxId: null }),
    });
    waitForSwapCompletion.mockResolvedValueOnce({ id: 'payout-hash:0' });
    const res = await runSwap('m', {
      routeId: BTC_TO_USDB_ROUTE,
      amountIn: 5000,
      ...FAST,
    });
    expect(res.didWork).toBe(true);
    // The landed payment's id becomes the payout id (never null).
    expect(res.swap.destinationTxId).toBe('payout-hash:0');
    expect(waitForSwapCompletion).toHaveBeenCalledWith(
      'm',
      '',
      expect.objectContaining({ amount: '3000000' }),
    );
  });

  it('BTC -> USDB: sends sats to the deposit address, writes the pending row, completes', async () => {
    backend({
      createSwap: quote(),
      submitSwapDeposit: quote(),
      getSwap: done(),
    });
    const res = await runSwap('m', {
      routeId: BTC_TO_USDB_ROUTE,
      amountIn: 5000,
      ...FAST,
    });
    expect(res).toMatchObject({
      didWork: true,
      swapId: 'sw_1',
      depositTxId: 'dep-btc',
    });
    expect(calls('createSwap')[0][1]).toEqual({
      idempotencyKey: 'uuid-1',
      routeId: BTC_TO_USDB_ROUTE,
      amountIn: '5000',
      recipientAddress: 'own-addr',
      refundAddress: 'own-addr',
    });
    expect(sendSparkPayment).toHaveBeenCalledWith(
      expect.objectContaining({
        receiverSparkAddress: 'spark1qqqqqqqqqqqqqqqqqqqqqqqqdep',
        amountSats: 5000,
      }),
    );
    expect(calls('submitSwapDeposit')[0][1]).toEqual({
      swapId: 'sw_1',
      depositTxId: 'dep-btc',
      sourceAddress: 'own-addr',
    });
    const rows = bulkUpdateSparkTransactions.mock.calls[0][0];
    expect(rows[0]).toMatchObject({
      id: 'dep-btc',
      paymentStatus: 'pending',
      details: expect.objectContaining({
        isFlashnetStablecoin: true,
        swapId: 'sw_1',
        showSwapLabel: true,
        quoteId: 'sw_1',
        destinationAddress: 'own-addr',
        destinationAsset: 'USDB',
        destinationChain: 'spark',
      }),
    });
    expect(waitForSwapCompletion).toHaveBeenCalledWith(
      'm',
      'dest-1',
      expect.objectContaining({ since: expect.any(Number) }),
    );
    // the pending row is completed with runcount so the poller guard lets it through
    const finalRow = bulkUpdateSparkTransactions.mock.calls[1][0][0];
    expect(finalRow).toMatchObject({
      id: 'dep-btc',
      paymentStatus: 'completed',
      details: expect.objectContaining({
        runcount: 1,
        orchestraCompleted: true,
        swapAmountOut: '3000000',
        swapFee: null,
        destinationTxId: 'dest-1',
      }),
    });
  });

  it('USDB -> BTC: sends the token with the USDB id', async () => {
    backend({
      createSwap: quote({ routeId: USDB_TO_BTC_ROUTE, amountIn: '2000000' }),
      getSwap: done(),
    });
    const res = await runSwap('m', {
      routeId: USDB_TO_BTC_ROUTE,
      amountIn: 2_000_000,
      ...FAST,
    });
    expect(res.didWork).toBe(true);
    expect(res.depositTxId).toBe('dep-usdb');
    expect(sendSparkTokens).toHaveBeenCalledWith(
      expect.objectContaining({
        tokenIdentifier: 'usdb-token',
        tokenAmount: 2_000_000,
        receiverSparkAddress: 'spark1qqqqqqqqqqqqqqqqqqqqqqqqdep',
      }),
    );
    expect(sendSparkPayment).not.toHaveBeenCalled();
    expect(
      bulkUpdateSparkTransactions.mock.calls[0][0][0].details,
    ).toMatchObject({ destinationAsset: 'BTC', destinationChain: 'spark' });
  });

  it('createSwap retries reuse the same idempotency key', async () => {
    let n = 0;
    backend({
      createSwap: () => {
        n += 1;
        if (n === 1) return false;
        if (n === 2) return { error: { code: 'unavailable', retryable: true } };
        return quote();
      },
      getSwap: done(),
    });
    const res = await runSwap('m', {
      routeId: BTC_TO_USDB_ROUTE,
      amountIn: 5000,
      ...FAST,
    });
    expect(res.didWork).toBe(true);
    const keys = calls('createSwap').map(c => c[1].idempotencyKey);
    expect(keys).toEqual(['uuid-1', 'uuid-1', 'uuid-1']);
  });

  it('non-retryable createSwap error aborts without sending', async () => {
    backend({
      createSwap: { error: { code: 'amount_too_small', retryable: false } },
    });
    const res = await runSwap('m', {
      routeId: BTC_TO_USDB_ROUTE,
      amountIn: 5000,
      ...FAST,
    });
    expect(res).toMatchObject({
      didWork: false,
      fundsMoved: false,
      reason: 'amount_too_small',
    });
    expect(calls('createSwap')).toHaveLength(1);
    expect(sendSparkPayment).not.toHaveBeenCalled();
  });

  it('aborts with price_changed before any send', async () => {
    backend({ createSwap: quote({ estimatedOut: '2900000' }) });
    const res = await runSwap('m', {
      routeId: BTC_TO_USDB_ROUTE,
      amountIn: 5000,
      expectedOut: 3_000_000, // 2.9M < 0.99 * 3M
      ...FAST,
    });
    expect(res).toMatchObject({
      didWork: false,
      reason: 'price_changed',
      fundsMoved: false,
    });
    expect(sendSparkPayment).not.toHaveBeenCalled();
    expect(sendSparkTokens).not.toHaveBeenCalled();
  });

  it('aborts on an (almost) expired quote before any send', async () => {
    backend({ createSwap: quote({ expiresAt: Date.now() + 5_000 }) });
    const res = await runSwap('m', {
      routeId: BTC_TO_USDB_ROUTE,
      amountIn: 5000,
      ...FAST,
    });
    expect(res).toMatchObject({ didWork: false, reason: 'quote_expired' });
    expect(sendSparkPayment).not.toHaveBeenCalled();
  });

  it('rejects a quote whose deposit address is not a Spark address', async () => {
    backend({ createSwap: quote({ depositAddress: 'bc1qattacker' }) });
    const res = await runSwap('m', {
      routeId: BTC_TO_USDB_ROUTE,
      amountIn: 5000,
      ...FAST,
    });
    expect(res).toMatchObject({ didWork: false, reason: 'invalid_quote' });
    expect(sendSparkPayment).not.toHaveBeenCalled();
  });

  it('deposit send failure: no submit, no pending row, not pending', async () => {
    sendSparkPayment.mockResolvedValue({
      didWork: false,
      error: 'insufficient funds',
      outcome: 'failed',
    });
    backend({ createSwap: quote() });
    const res = await runSwap('m', {
      routeId: BTC_TO_USDB_ROUTE,
      amountIn: 5000,
      ...FAST,
    });
    expect(res).toMatchObject({
      didWork: false,
      fundsMoved: false,
      reason: 'deposit_failed',
    });
    expect(res.pending).toBeUndefined();
    expect(calls('submitSwapDeposit')).toHaveLength(0);
    expect(bulkUpdateSparkTransactions).not.toHaveBeenCalled();
    expect(sendSparkPayment).toHaveBeenCalledTimes(1);
  });

  it('unknown send outcome is pending with funds possibly moved, never resent', async () => {
    sendSparkPayment.mockResolvedValue({
      didWork: false,
      error: 'timeout',
      outcome: 'unknown',
    });
    backend({ createSwap: quote() });
    const res = await runSwap('m', {
      routeId: BTC_TO_USDB_ROUTE,
      amountIn: 5000,
      ...FAST,
    });
    expect(res).toMatchObject({
      didWork: false,
      pending: true,
      fundsMoved: true,
      swapId: 'sw_1',
    });
    expect(sendSparkPayment).toHaveBeenCalledTimes(1);
  });

  it('backend unreachable while polling is pending, not a failure', async () => {
    backend({ createSwap: quote(), submitSwapDeposit: false, getSwap: false });
    const res = await runSwap('m', {
      routeId: BTC_TO_USDB_ROUTE,
      amountIn: 5000,
      ...FAST,
    });
    expect(res).toMatchObject({
      didWork: false,
      pending: true,
      fundsMoved: true,
      swapId: 'sw_1',
    });
  });

  it('refunded swap is a failure with fundsMoved', async () => {
    backend({
      createSwap: quote(),
      getSwap: quote({ status: 'refunded', refundTxId: 'ref-1' }),
    });
    const res = await runSwap('m', {
      routeId: BTC_TO_USDB_ROUTE,
      amountIn: 5000,
      ...FAST,
    });
    expect(res).toMatchObject({
      didWork: false,
      fundsMoved: true,
      reason: 'refunded',
    });
    expect(res.pending).toBeUndefined();
  });

  it('completed swap whose incoming transfer never lands is pending', async () => {
    waitForSwapCompletion.mockRejectedValue(
      new Error('Swap completion timeout'),
    );
    backend({ createSwap: quote(), getSwap: done() });
    const res = await runSwap('m', {
      routeId: BTC_TO_USDB_ROUTE,
      amountIn: 5000,
      ...FAST,
    });
    expect(res).toMatchObject({ didWork: false, pending: true });
  });
});

// ---- audit fixes ----
describe('runSwap (audit fixes)', () => {
  const { checkSendIntentStatus } = require('../../../app/functions/spark');
  const localStorage = require('../../../app/functions/localStorage');
  const {
    resolveUnknownSwapDeposits,
  } = require('../../../app/functions/spark/orchestraSwaps');
  // getSwap returns only the order's live fields (no amountIn etc.).
  const orderOnly = (over = {}) => ({
    swapId: 'sw_1',
    status: 'completed',
    amountOut: '3000000',
    destinationTxId: 'dest-1',
    fee: { amount: '20', asset: 'BTC' },
    ...over,
  });

  beforeEach(() => {
    jest.clearAllMocks();
    for (const k of Object.keys(localStorage.__store))
      delete localStorage.__store[k];
    setSwapAuthKeys({ contactsPrivateKey: 'priv', publicKey: 'pub' });
    getSparkAddress.mockResolvedValue({ didWork: true, response: 'own-addr' });
    sendSparkPayment.mockResolvedValue({
      didWork: true,
      response: { id: 'dep-btc' },
    });
    waitForSwapCompletion.mockResolvedValue(undefined);
  });

  it('the result keeps the quote amountIn when getSwap omits it', async () => {
    backend({ createSwap: quote(), getSwap: orderOnly() });
    const res = await runSwap('m', {
      routeId: BTC_TO_USDB_ROUTE,
      amountIn: 5000,
      ...FAST,
    });
    expect(res.didWork).toBe(true);
    expect(res.swap).toMatchObject({
      amountIn: '5000',
      amountOut: '3000000',
      depositAddress: 'spark1qqqqqqqqqqqqqqqqqqqqqqqqdep',
      fee: { amount: '20', asset: 'BTC' },
    });
  });

  it('requiredOut: a short quote is re-sized once, then deposits the new amount', async () => {
    let n = 0;
    backend({
      createSwap: p =>
        ++n === 1
          ? quote({ amountIn: '5000', minAmountOut: '2950000' })
          : quote({
              swapId: 'sw_2',
              amountIn: p.amountIn,
              minAmountOut: '3010000',
            }),
      getSwap: orderOnly({ swapId: 'sw_2' }),
    });
    const res = await runSwap('m', {
      routeId: BTC_TO_USDB_ROUTE,
      amountIn: 5000,
      requiredOut: 3_000_000,
      maxAmountIn: 10_000,
      ...FAST,
    });
    expect(res.didWork).toBe(true);
    const resized = calls('createSwap')[1][1].amountIn;
    // 5000 * 3_000_000 / 2_950_000 * 1.002 -> 5095
    expect(resized).toBe('5095');
    expect(sendSparkPayment).toHaveBeenCalledTimes(1);
    expect(sendSparkPayment.mock.calls[0][0].amountSats).toBe(5095);
  });

  it('requiredOut: an anomalous quote floor never re-sizes past 3% of the approved amount', async () => {
    let n = 0;
    backend({
      createSwap: p =>
        ++n === 1
          ? quote({ amountIn: '5000', minAmountOut: '1' })
          : quote({
              swapId: 'sw_2',
              amountIn: p.amountIn,
              minAmountOut: '3010000',
            }),
      getSwap: orderOnly({ swapId: 'sw_2' }),
    });
    const res = await runSwap('m', {
      routeId: BTC_TO_USDB_ROUTE,
      amountIn: 5000,
      requiredOut: 3_000_000,
      maxAmountIn: 1_000_000,
      ...FAST,
    });
    expect(res.didWork).toBe(true);
    expect(calls('createSwap')[1][1].amountIn).toBe('5150');
    expect(sendSparkPayment.mock.calls[0][0].amountSats).toBe(5150);
  });

  it('requiredOut: sends nothing when even the balance-capped quote falls short', async () => {
    backend({
      createSwap: p => quote({ amountIn: p.amountIn, minAmountOut: '2900000' }),
    });
    const res = await runSwap('m', {
      routeId: BTC_TO_USDB_ROUTE,
      amountIn: 5000,
      requiredOut: 3_000_000,
      maxAmountIn: 5100,
      ...FAST,
    });
    expect(res).toMatchObject({ didWork: false, reason: 'price_changed' });
    expect(sendSparkPayment).not.toHaveBeenCalled();
  });

  it('onQuote runs before the deposit; if it throws nothing is sent', async () => {
    backend({ createSwap: quote() });
    const res = await runSwap('m', {
      routeId: BTC_TO_USDB_ROUTE,
      amountIn: 5000,
      onQuote: async () => {
        throw new Error('db down');
      },
      ...FAST,
    });
    expect(res).toMatchObject({ didWork: false, reason: 'persist_failed' });
    expect(sendSparkPayment).not.toHaveBeenCalled();
  });

  it('onDeposit receives the deposit tx id', async () => {
    backend({ createSwap: quote(), getSwap: orderOnly() });
    const onDeposit = jest.fn();
    await runSwap('m', {
      routeId: BTC_TO_USDB_ROUTE,
      amountIn: 5000,
      onDeposit,
      ...FAST,
    });
    expect(onDeposit).toHaveBeenCalledWith('dep-btc');
  });

  it('unknown deposit is remembered, then its row is written once the intent resolves', async () => {
    backend({ createSwap: quote() });
    sendSparkPayment.mockResolvedValue({
      didWork: false,
      outcome: 'unknown',
      intentId: 'intent-1',
    });
    const res = await runSwap('m', {
      routeId: BTC_TO_USDB_ROUTE,
      amountIn: 5000,
      ...FAST,
    });
    expect(res).toMatchObject({ pending: true, reason: 'deposit_unknown' });
    expect(bulkUpdateSparkTransactions).not.toHaveBeenCalled();

    checkSendIntentStatus.mockResolvedValueOnce({ status: 'unknown' });
    await resolveUnknownSwapDeposits('acct');
    expect(bulkUpdateSparkTransactions).not.toHaveBeenCalled();

    checkSendIntentStatus.mockResolvedValueOnce({
      status: 'completed',
      payment: { id: 'dep-late' },
    });
    await resolveUnknownSwapDeposits('acct');
    const [row] = bulkUpdateSparkTransactions.mock.calls[0][0];
    expect(row).toMatchObject({
      id: 'dep-late',
      paymentStatus: 'pending',
      details: expect.objectContaining({
        swapId: 'sw_1',
        isFlashnetStablecoin: true,
      }),
    });
    // Resolved entries are dropped.
    await resolveUnknownSwapDeposits('acct');
    expect(checkSendIntentStatus).toHaveBeenCalledTimes(2);
  });

  it('unknown deposit whose send provably failed is dropped without a row', async () => {
    backend({ createSwap: quote() });
    sendSparkPayment.mockResolvedValue({
      didWork: false,
      outcome: 'unknown',
      intentId: 'intent-2',
    });
    await runSwap('m', { routeId: BTC_TO_USDB_ROUTE, amountIn: 5000, ...FAST });
    checkSendIntentStatus.mockResolvedValueOnce({ status: 'failed' });
    await resolveUnknownSwapDeposits('acct');
    await resolveUnknownSwapDeposits('acct');
    expect(checkSendIntentStatus).toHaveBeenCalledTimes(1);
    expect(bulkUpdateSparkTransactions).not.toHaveBeenCalled();
  });
});
