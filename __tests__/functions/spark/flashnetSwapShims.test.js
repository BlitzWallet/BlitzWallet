jest.mock('../../../app/functions/spark', () => ({}));
jest.mock('../../../app/functions/spark/transactions', () => ({
  getSwapHistoryTransactions: jest.fn(),
}));
jest.mock('../../../app/functions/gift/deriveGiftWallet', () => ({
  getSparkIdentityPublicKey: jest.fn(async () => ({ publicKeyHex: 'acct' })),
}));
jest.mock('../../../app/functions/spark/handleFlashnetTransferIds', () => ({}));
jest.mock('../../../app/functions/localStorage', () => ({}));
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
  getSwapMarketPrice: jest.fn(() => 0.001),
}));

const orchestra = require('../../../app/functions/spark/orchestraSwaps');
const {
  getSwapHistoryTransactions,
} = require('../../../app/functions/spark/transactions');
const {
  simulateSwap,
  executeSwap,
  getUserSwapHistory,
  BTC_ASSET_ADDRESS,
  USD_ASSET_ADDRESS,
  orchestraFeeMicros,
} = require('../../../app/functions/spark/flashnet');

describe('simulateSwap', () => {
  beforeEach(() => jest.clearAllMocks());

  it('USDB -> BTC fee = Orchestra fee + Blitz app fee', async () => {
    orchestra.estimateSwap.mockResolvedValue({
      estimatedOut: '4000',
      fee: { amount: '1000', asset: 'USDB' },
      appFeeBps: 50,
    });
    const res = await simulateSwap('m', {
      assetInAddress: USD_ASSET_ADDRESS,
      assetOutAddress: BTC_ASSET_ADDRESS,
      amountIn: 2_000_000,
    });
    expect(orchestra.estimateSwap).toHaveBeenCalledWith({
      routeId: 'spark:USDB->spark:BTC',
      amountIn: '2000000',
    });
    expect(res.simulation).toMatchObject({
      expectedOutput: '4000',
      executionPrice: 0.001,
      priceImpact: '0',
      poolId: 'spark:USDB->spark:BTC',
      feePaidAssetIn: 1000 + 10_000,
    });
  });

  it('BTC -> USDB fee = Orchestra fee only', async () => {
    orchestra.estimateSwap.mockResolvedValue({
      estimatedOut: '3000000',
      fee: { amount: '1500', asset: 'USDB' },
      appFeeBps: 50,
    });
    const res = await simulateSwap('m', {
      assetInAddress: BTC_ASSET_ADDRESS,
      assetOutAddress: USD_ASSET_ADDRESS,
      amountIn: 5000,
    });
    expect(res.simulation.feePaidAssetIn).toBe(1500);
  });

  it('a BTC-denominated Orchestra fee is converted to micros', async () => {
    orchestra.estimateSwap.mockResolvedValue({
      estimatedOut: '3000000',
      fee: { amount: '20', asset: 'BTC' },
      appFeeBps: 50,
    });
    orchestra.getSwapMarketPrice.mockReturnValueOnce(700);
    const res = await simulateSwap('m', {
      assetInAddress: BTC_ASSET_ADDRESS,
      assetOutAddress: USD_ASSET_ADDRESS,
      amountIn: 5000,
    });
    expect(res.simulation.feePaidAssetIn).toBe(14000); // 20 sats * 700
    expect(orchestraFeeMicros({ amount: '20', asset: 'BTC' }, 700)).toBe(14000);
    expect(orchestraFeeMicros({ amount: '20', asset: 'sats' }, 700)).toBe(
      14000,
    );
    expect(orchestraFeeMicros({ amount: '1500', asset: 'USDB' }, 700)).toBe(
      1500,
    );
    expect(orchestraFeeMicros({ amount: '1500' }, 700)).toBe(1500);
    // a token identifier is never read as BTC
    expect(
      orchestraFeeMicros({ amount: '1500', asset: 'btkn1satxyz' }, 700),
    ).toBe(1500);
  });

  it('returns didWork:false with a code on failure', async () => {
    orchestra.estimateSwap.mockResolvedValue(false);
    const res = await simulateSwap('m', {
      assetInAddress: BTC_ASSET_ADDRESS,
      assetOutAddress: USD_ASSET_ADDRESS,
      amountIn: 5000,
    });
    expect(res.didWork).toBe(false);
    expect(res.details.code).toBe('backend_unreachable');
  });
});

describe('executeSwap', () => {
  it('maps a pending runSwap to pending, never success', async () => {
    orchestra.runSwap.mockResolvedValue({
      didWork: false,
      pending: true,
      fundsMoved: true,
      swapId: 'sw_1',
    });
    const res = await executeSwap('m', {
      assetInAddress: BTC_ASSET_ADDRESS,
      assetOutAddress: USD_ASSET_ADDRESS,
      amountIn: 5000,
    });
    expect(res).toMatchObject({
      didWork: false,
      pending: true,
      fundsMoved: true,
      swapId: 'sw_1',
    });
  });

  it('maps success to the old swap shape', async () => {
    orchestra.runSwap.mockResolvedValue({
      didWork: true,
      swapId: 'sw_1',
      depositTxId: 'dep',
      swap: {
        amountIn: '5000',
        amountOut: '3000000',
        destinationTxId: 'dest',
        fee: { amount: '1500' },
      },
    });
    const res = await executeSwap('m', {
      assetInAddress: BTC_ASSET_ADDRESS,
      assetOutAddress: USD_ASSET_ADDRESS,
      amountIn: 5000,
    });
    expect(res.swap).toMatchObject({
      amountOut: '3000000',
      outboundTransferId: 'dest',
      inboundTransferId: 'dep',
      swapId: 'sw_1',
      feeAmount: '1500',
    });
  });
});

describe('executeSwap fee', () => {
  it('USDB -> BTC: the quote fee already includes the app fee (no double count)', async () => {
    orchestra.runSwap.mockResolvedValue({
      didWork: true,
      swapId: 'sw_2',
      depositTxId: 'dep',
      swap: {
        amountIn: '2000000',
        amountOut: '1990',
        destinationTxId: 'dest',
        fee: { amount: '10', asset: 'BTC' },
      },
    });
    orchestra.getSwapMarketPrice.mockReturnValueOnce(1000);
    const res = await executeSwap('m', {
      assetInAddress: USD_ASSET_ADDRESS,
      assetOutAddress: BTC_ASSET_ADDRESS,
      amountIn: 2_000_000,
    });
    expect(res.swap.feeAmount).toBe('10000'); // 10 sats * 1000, nothing added
  });
});

describe('getUserSwapHistory', () => {
  beforeEach(() => jest.clearAllMocks());

  const row = (id, time, over = {}) => ({
    sparkID: `p-${id}`,
    details: {
      swapId: id,
      routeId: 'spark:BTC->spark:USDB',
      amount: 1000,
      swapAmountOut: '600000',
      swapFee: '10',
      destinationTxId: `d-${id}`,
      time,
      ...over,
    },
  });

  it('maps local rows, accepts string details, queries limit + 1', async () => {
    getSwapHistoryTransactions.mockResolvedValue([
      row('a', 30),
      { ...row('b', 20), details: JSON.stringify(row('b', 20).details) },
    ]);
    const res = await getUserSwapHistory('m', 5, 10);
    expect(getSwapHistoryTransactions).toHaveBeenCalledWith('acct', 6, 10);
    expect(res).toMatchObject({ didWork: true, totalCount: 12 });
    expect(res.swaps[1]).toMatchObject({
      id: 'b',
      swapId: 'b',
      outboundTransferId: 'd-b',
      inboundTransferId: 'p-b',
      assetInAddress: BTC_ASSET_ADDRESS,
      assetOutAddress: USD_ASSET_ADDRESS,
      amountIn: 1000,
      amountOut: '600000',
      feePaid: 10,
      price: 600,
      timestamp: 20,
      status: 'completed',
    });
  });

  it('USDB -> BTC maps asset addresses and inverse price', async () => {
    getSwapHistoryTransactions.mockResolvedValue([
      row('a', 1, {
        routeId: 'spark:USDB->spark:BTC',
        amount: 600000,
        swapAmountOut: '1000',
      }),
    ]);
    const res = await getUserSwapHistory('m');
    expect(res.swaps[0]).toMatchObject({
      assetInAddress: USD_ASSET_ADDRESS,
      assetOutAddress: BTC_ASSET_ADDRESS,
      price: 600,
    });
  });

  it('load more: extra row is dropped but totalCount exceeds offset + limit', async () => {
    getSwapHistoryTransactions.mockResolvedValue([
      row('a', 3),
      row('b', 2),
      row('c', 1),
    ]);
    const res = await getUserSwapHistory('m', 2, 0);
    expect(res.swaps.map(s => s.id)).toEqual(['a', 'b']);
    expect(res.totalCount).toBe(3);
  });

  it('reports failure when the local read fails', async () => {
    getSwapHistoryTransactions.mockResolvedValue(null);
    const res = await getUserSwapHistory('m', 20);
    expect(res).toMatchObject({
      didWork: false,
      error: 'history_unavailable',
      swaps: [],
    });
  });
});
