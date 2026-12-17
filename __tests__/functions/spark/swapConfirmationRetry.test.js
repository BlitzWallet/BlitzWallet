// An auto-convert that was still processing (no payout id yet) is linked to its
// Lightning receive once the swap completes; a missing payout id never links.
const store = {};
jest.mock('../../../app/functions/localStorage', () => ({
  getLocalStorageItem: jest.fn(async k => store[k] ?? null),
  setLocalStorageItem: jest.fn(async (k, v) => {
    store[k] = v;
  }),
}));
jest.mock('../../../app/functions/spark', () => ({
  getSparkLightningPaymentStatus: jest.fn(async () => ({
    transfer: { sparkId: 'ln-1' },
    invoice: { encodedInvoice: '', memo: '' },
  })),
  getSingleTxDetails: jest.fn(async () => ({ id: 'ln-1' })),
}));
jest.mock('../../../app/functions/spark/transactions', () => ({
  getSwapHistoryTransactions: jest.fn(),
  bulkUpdateSparkTransactions: jest.fn(async () => true),
  getSparkTransactionBySparkId: jest.fn(),
}));
jest.mock('../../../app/functions/spark/handleFlashnetTransferIds', () => ({
  linkTxs: jest.fn(),
}));
jest.mock('../../../app/functions/gift/deriveGiftWallet', () => ({
  getSparkIdentityPublicKey: jest.fn(async () => ({ publicKeyHex: 'acct' })),
}));
jest.mock('../../../app/functions/decodeBolt11', () => ({}));
jest.mock('../../../app/functions/nostrCompatability', () => ({}));
jest.mock('../../../app/functions/spark/balanceStore', () => ({}));
jest.mock('../../../db/handleBackend', () => ({
  __esModule: true,
  default: jest.fn(),
}));
jest.mock('../../../app/functions/spark/orchestraSwaps', () => ({
  BTC_TO_USDB_ROUTE: 'spark:BTC->spark:USDB',
  USDB_TO_BTC_ROUTE: 'spark:USDB->spark:BTC',
  estimateSwap: jest.fn(),
  runSwap: jest.fn(),
  getSwapMarketPrice: jest.fn(() => 1),
}));

const {
  getSwapHistoryTransactions,
  bulkUpdateSparkTransactions,
  getSparkTransactionBySparkId,
} = require('../../../app/functions/spark/transactions');
const {
  linkTxs,
} = require('../../../app/functions/spark/handleFlashnetTransferIds');
const {
  savePendingSwapConfirmation,
  retryPendingSwapConfirmations,
  getPendingSwapConfirmations,
} = require('../../../app/functions/spark/flashnet');

const row = destinationTxId => ({
  sparkID: 'dep-1',
  details: JSON.stringify({
    swapId: 'sw-1',
    routeId: 'spark:BTC->spark:USDB',
    amount: 5000,
    swapAmountOut: '3000000',
    destinationTxId,
    time: 1,
  }),
});
const sparkInfoRef = {
  current: { identityPubKey: 'acct', sparkAddress: 'sp' },
};

describe('pending auto-convert confirmation', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    for (const k of Object.keys(store)) delete store[k];
  });

  it('links once the swap completes, by swap id', async () => {
    await savePendingSwapConfirmation('req-1', null, 'sw-1');

    // Still processing: no completed history row yet.
    getSwapHistoryTransactions.mockResolvedValue([]);
    await retryPendingSwapConfirmations('m', sparkInfoRef);
    expect(linkTxs).not.toHaveBeenCalled();
    expect((await getPendingSwapConfirmations())['req-1']).toBeTruthy();

    // Poller marked it completed with the payout id.
    getSwapHistoryTransactions.mockResolvedValue([row('payout:0')]);
    await retryPendingSwapConfirmations('m', sparkInfoRef);
    expect(linkTxs).toHaveBeenCalledWith(
      expect.objectContaining({
        groupId: 'payout:0',
        lead: 'payout:0',
        legs: ['dep-1', 'ln-1'],
      }),
    );
    expect(bulkUpdateSparkTransactions.mock.calls[0][0][0].id).toBe('payout:0');
    expect((await getPendingSwapConfirmations())['req-1']).toBeUndefined();
  });

  it('never links a completed swap without a payout id', async () => {
    await savePendingSwapConfirmation('req-1', null, 'sw-1');
    getSwapHistoryTransactions.mockResolvedValue([row(null)]);
    await retryPendingSwapConfirmations('m', sparkInfoRef);
    expect(linkTxs).not.toHaveBeenCalled();
    expect(bulkUpdateSparkTransactions).not.toHaveBeenCalled();
    expect((await getPendingSwapConfirmations())['req-1']).toBeTruthy();
  });

  it('stops retrying only once the USDB lead row is stored', async () => {
    await savePendingSwapConfirmation('req-1', null, 'sw-1');
    getSwapHistoryTransactions.mockResolvedValue([row('payout:0')]);
    getSparkTransactionBySparkId.mockResolvedValue({
      details: JSON.stringify({ ln_funding_id: 'ln-1' }),
    });
    await retryPendingSwapConfirmations('m', sparkInfoRef);
    expect(getSparkTransactionBySparkId).toHaveBeenCalledWith('payout:0', 'acct');
    expect(linkTxs).not.toHaveBeenCalled();
    expect((await getPendingSwapConfirmations())['req-1']).toBeUndefined();
  });
});
