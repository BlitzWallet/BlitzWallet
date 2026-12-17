// F-03 / SEC-05: a swap deposit whose send outcome was unknown has no row of
// its own, so it must be resolved even when the wallet has no pending rows at
// all (the resolver used to run only after the empty-pending early return).
jest.mock('../../../app/functions/spark', () => ({
  checkSendIntentStatus: jest.fn(),
  getSparkAddress: jest.fn(),
  sendSparkPayment: jest.fn(),
  sendSparkTokens: jest.fn(),
  querySparkHodlLightningPayments: jest.fn(),
}));
jest.mock('../../../app/functions/spark/walletRuntime', () => ({
  acquire: jest.fn(),
}));
jest.mock('../../../app/functions/spark/paymentIngest', () => ({}));
jest.mock('../../../app/functions/gift/deriveGiftWallet', () => ({
  getSparkIdentityPublicKey: jest.fn(),
}));
jest.mock('../../../db/handleBackend', () => ({
  __esModule: true,
  default: jest.fn(),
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
jest.mock('../../../app/functions/spark/transactions', () => ({
  bulkUpdateSparkTransactions: jest.fn(async () => {}),
  getBulkSparkTransactions: jest.fn(async () => new Map()),
  getAllPendingSparkPayments: jest.fn(async () => ({
    didWork: true,
    response: [],
  })),
  deleteUnpaidSparkLightningTransaction: jest.fn(),
  getAllUnpaidSparkLightningInvoices: jest.fn(async () => []),
  getAllUnpaidHoldInvoicesFromTxs: jest.fn(async () => []),
}));

const localStorage = require('../../../app/functions/localStorage');
const { checkSendIntentStatus } = require('../../../app/functions/spark');
const {
  bulkUpdateSparkTransactions,
  getAllPendingSparkPayments,
} = require('../../../app/functions/spark/transactions');
const { updateSparkTxStatus } = require('../../../app/functions/spark/restore');

const entry = {
  intentId: 'intent-1',
  accountId: 'acct',
  sparkAddress: 'own-addr',
  isUsdbSource: false,
  createdAt: Date.now(),
  swap: {
    swapId: 'sw_1',
    routeId: 'spark:BTC->spark:USDB',
    amountIn: '5000',
    depositAddress: 'spark1qqqqqqqqqqqqqqqqqqqqqqqqdep',
  },
};

describe('updateSparkTxStatus with zero pending rows', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    localStorage.__store.unknownSwapDeposits = JSON.stringify({
      'intent-1': entry,
    });
  });

  test('still resolves an unknown swap deposit and writes its row before reading pending rows', async () => {
    checkSendIntentStatus.mockResolvedValueOnce({
      status: 'completed',
      payment: { id: 'dep-1' },
    });
    const res = await updateSparkTxStatus('m', 'acct');
    expect(checkSendIntentStatus).toHaveBeenCalledWith({
      intentId: 'intent-1',
    });
    const [[rows]] = bulkUpdateSparkTransactions.mock.calls;
    expect(rows[0]).toMatchObject({
      id: 'dep-1',
      paymentStatus: 'pending',
      details: expect.objectContaining({
        swapId: 'sw_1',
        isFlashnetStablecoin: true,
      }),
    });
    // The new row is visible to this same pass's pending read.
    expect(
      bulkUpdateSparkTransactions.mock.invocationCallOrder[0],
    ).toBeLessThan(getAllPendingSparkPayments.mock.invocationCallOrder[0]);
    expect(res.shouldCheck).toBe(true);
    expect(JSON.parse(localStorage.__store.unknownSwapDeposits)).toEqual({});
  });

  test('a still-unknown send keeps its entry across repeated passes and writes nothing', async () => {
    checkSendIntentStatus.mockResolvedValue({ status: 'unknown' });
    await updateSparkTxStatus('m', 'acct');
    await updateSparkTxStatus('m', 'acct');
    expect(checkSendIntentStatus).toHaveBeenCalledTimes(2);
    expect(bulkUpdateSparkTransactions).not.toHaveBeenCalled();
    expect(
      Object.keys(JSON.parse(localStorage.__store.unknownSwapDeposits)),
    ).toEqual(['intent-1']);
  });

  test('a resolver failure never breaks the status pass', async () => {
    checkSendIntentStatus.mockRejectedValueOnce(new Error('boom'));
    const res = await updateSparkTxStatus('m', 'acct');
    expect(res.shouldCheck).toBe(true);
  });
});
