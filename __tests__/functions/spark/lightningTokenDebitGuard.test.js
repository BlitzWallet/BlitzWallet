// USD -> Lightning: the device never debits more USDB than the invoice is
// worth plus a fee allowance, and only to a Spark address (security H2).
jest.mock('../../../app/functions/spark', () => ({
  sendSparkTokens: jest.fn(async () => ({ didWork: true, response: 'tx-1' })),
  getSparkAddress: jest.fn(),
}));
jest.mock('../../../app/functions/spark/transactions', () => ({}));
jest.mock('../../../app/functions/gift/deriveGiftWallet', () => ({}));
jest.mock('../../../app/functions/spark/handleFlashnetTransferIds', () => ({}));
jest.mock('../../../app/functions/localStorage', () => ({}));
jest.mock('../../../app/functions/decodeBolt11', () => ({}));
jest.mock('../../../app/functions/nostrCompatability', () => ({}));
jest.mock('../../../app/functions/spark/balanceStore', () => ({}));
jest.mock('../../../db/handleBackend', () => ({
  __esModule: true,
  default: jest.fn(async () => ({})),
}));
jest.mock('nostr-tools', () => ({ getPublicKey: jest.fn(() => 'pub') }));

const { sendSparkTokens } = require('../../../app/functions/spark');
const {
  setSwapMarketPrice,
} = require('../../../app/functions/spark/orchestraSwaps');
const {
  payLightningWithToken,
  maxLightningTokenDebit,
  USD_ASSET_ADDRESS,
} = require('../../../app/functions/spark/flashnet');

const SPARK = 'spark1qqqqqqqqqqqqqqqqqqqqqqqqdep';
// $100k/BTC = 1000 micros per sat: 10,000 sats = $10 = 10,000,000 micros.
const quote = over => ({
  orchestra: true,
  quoteId: 'q1',
  depositAddress: SPARK,
  invoiceAmountSats: 10_000,
  tokenAmountRequired: 10_100_000,
  expiresAt: Date.now() + 60_000,
  ...over,
});
const pay = q =>
  payLightningWithToken('m', {
    invoice: 'lnbc1',
    tokenAddress: USD_ASSET_ADDRESS,
    quote: q,
    amountSats: 10_000,
    contactsPrivateKey: 'priv',
    publicKey: 'pub',
    refundAddress: 'own',
  });

describe('payLightningWithToken debit guard', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    setSwapMarketPrice(1000);
  });

  it('pays a quote within the invoice value plus fees', async () => {
    expect(maxLightningTokenDebit(10_000)).toBe(10_600_000);
    const res = await pay(quote());
    expect(res.didWork).toBe(true);
    expect(sendSparkTokens).toHaveBeenCalledWith(
      expect.objectContaining({
        tokenAmount: 10_100_000,
        receiverSparkAddress: SPARK,
      }),
    );
  });

  it.each([
    ['an inflated debit', { tokenAmountRequired: 50_000_000 }],
    ['a non-Spark deposit address', { depositAddress: 'bc1qattacker' }],
  ])('refuses %s and sends nothing', async (_, over) => {
    const res = await pay(quote(over));
    expect(res.didWork).toBe(false);
    expect(sendSparkTokens).not.toHaveBeenCalled();
  });

  it('refuses without a market price', async () => {
    setSwapMarketPrice(0);
    const res = await pay(quote());
    expect(res.didWork).toBe(false);
    expect(sendSparkTokens).not.toHaveBeenCalled();
  });
});
