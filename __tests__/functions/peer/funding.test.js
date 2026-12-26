import fetchBackend from '../../../db/handleBackend';
import {
  guaranteedOut,
  quoteFunding,
} from '../../../app/functions/peer/funding';

jest.mock('../../../db/handleBackend', () => ({
  __esModule: true,
  default: jest.fn(),
}));
jest.mock('../../../app/functions/spark', () => ({}));
jest.mock('../../../app/functions/spark/transactions', () => ({}));
jest.mock('../../../app/functions/spark/orchestraSwaps', () => ({
  isSparkDepositAddress: a => /^spark1/.test(a),
}));

const NEED = 25_100_000n;
// out = in x rate - fixed chain fee, like a real exact-in route.
const route =
  ({ rate = 0.994, fixed = 50_000, ...over } = {}) =>
  async (_, { amountSats }) => ({
    quoteId: 'q1',
    depositAddress: 'spark1deposit',
    amountIn: String(amountSats),
    estimatedOut: String(Math.floor(amountSats * rate - fixed)),
    expiresAt: Date.now() + 120_000,
    ...over,
  });
const ask = over =>
  quoteFunding({
    need: NEED,
    method: 'USD',
    priceMicrosPerSat: 900,
    spendable: 100_000_000,
    baseAddress: '0xbase',
    sparkAddress: 'spark1me',
    auth: { contactsPrivateKey: 'k', publicKey: 'p' },
    ...over,
  });

beforeEach(() => fetchBackend.mockReset());

it.each([
  ['Dollars', 'USD', { rate: 0.994 }],
  ['Bitcoin', 'BTC', { rate: 894 }],
])(
  '%s: guarantees the payment is covered, without overpaying',
  async (_, method, r) => {
    fetchBackend.mockImplementation(route(r));
    const quote = await ask({ method });
    const out = guaranteedOut(quote.estimatedOut);
    expect(out).toBeGreaterThanOrEqual(NEED);
    expect(Number(out)).toBeLessThanOrEqual(Number(NEED) * 1.02);
    const [name, payload] = fetchBackend.mock.calls[0];
    expect(name).toBe('createFlashnetStablecoinQuoteV2');
    expect(payload).toMatchObject({
      recipientAddress: '0xbase',
      destinationChain: 'base',
      destinationAsset: 'USDC',
      refundAddress: 'spark1me',
      sourceMethod: method === 'BTC' ? 'spark' : 'usdb',
    });
  },
);

it.each([
  [
    'balance too low',
    { spendable: 25_000_000 },
    route(),
    'INSUFFICIENT_BALANCE',
  ],
  [
    'no price',
    { method: 'BTC', priceMicrosPerSat: 0 },
    route(),
    'PRICE_UNAVAILABLE',
  ],
  ['backend down', {}, async () => false, 'FLASHNET_UNAVAILABLE'],
  [
    'below the minimum',
    {},
    async () => ({ error: { code: 'amount_too_small' } }),
    'AMOUNT_TOO_SMALL',
  ],
  [
    'a foreign deposit address',
    {},
    route({ depositAddress: 'bc1qevil' }),
    'FLASHNET_UNAVAILABLE',
  ],
  ['a different amount', {}, route({ amountIn: '1' }), 'FLASHNET_UNAVAILABLE'],
  ['an expired quote', {}, route({ expiresAt: 1 }), 'FLASHNET_UNAVAILABLE'],
  [
    'a quote that never converges',
    {},
    route({ estimatedOut: '1000000' }),
    'INSUFFICIENT_BALANCE',
  ],
])('rejects %s', async (_, over, impl, code) => {
  fetchBackend.mockImplementation(impl);
  await expect(ask(over)).rejects.toMatchObject({ code });
});
