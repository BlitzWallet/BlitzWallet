// Failure modes (written before the code):
// 1. USD split, USD short, BTC plenty  -> must NOT be payable (no BTC substitution)
// 2. BTC split, BTC short, USD plenty  -> must NOT be payable (no USD substitution)
// 3. Unknown/missing currency          -> must NOT be payable (no default asset)
// 4. Zero, negative, fractional total  -> must NOT be payable
// 5. Even split must sum to the total exactly, in integer units, for any n
// 6. USDB balance -> cents must floor (never round a short balance up)
import {
  splitEvenly,
  usdbBalanceCents,
  validateSplitPayment,
} from '../../../app/functions/payments/validateSplitPayment';

describe('validateSplitPayment', () => {
  const plenty = 1_000_000;

  it('USD split with short USD is blocked even when BTC covers it', () => {
    const r = validateSplitPayment({
      paymentCurrency: 'USD',
      total: 1000,
      bitcoinBalance: plenty,
      dollarBalanceCents: 999,
    });
    expect(r).toMatchObject({
      canPay: false,
      reason: 'insufficient',
      required: 1000,
      available: 999,
    });
  });

  it('BTC split with short BTC is blocked even when USD covers it', () => {
    const r = validateSplitPayment({
      paymentCurrency: 'BTC',
      total: 5000,
      bitcoinBalance: 4999,
      dollarBalanceCents: plenty,
    });
    expect(r).toMatchObject({
      canPay: false,
      reason: 'insufficient',
      available: 4999,
    });
  });

  it('exact balance in the selected currency is payable', () => {
    expect(
      validateSplitPayment({
        paymentCurrency: 'USD',
        total: 1000,
        bitcoinBalance: 0,
        dollarBalanceCents: 1000,
      }).canPay,
    ).toBe(true);
    expect(
      validateSplitPayment({
        paymentCurrency: 'BTC',
        total: 5000,
        bitcoinBalance: 5000,
        dollarBalanceCents: 0,
      }).canPay,
    ).toBe(true);
  });

  it.each([undefined, '', 'btc', 'EUR'])('rejects currency %p', currency => {
    expect(
      validateSplitPayment({
        paymentCurrency: currency,
        total: 1,
        bitcoinBalance: plenty,
        dollarBalanceCents: plenty,
      }),
    ).toMatchObject({ canPay: false, reason: 'invalidCurrency' });
  });

  it.each([0, -5, 1.5, NaN, '10'])('rejects total %p', total => {
    expect(
      validateSplitPayment({
        paymentCurrency: 'BTC',
        total,
        bitcoinBalance: plenty,
        dollarBalanceCents: plenty,
      }),
    ).toMatchObject({ canPay: false, reason: 'invalidAmount' });
  });
});

describe('splitEvenly', () => {
  it.each([
    [1000, 3],
    [1, 1],
    [10, 10],
    [100001, 7],
    [3, 2],
  ])('%i over %i sums exactly in integers', (total, n) => {
    const shares = splitEvenly(total, n);
    expect(shares).toHaveLength(n);
    expect(shares.reduce((a, b) => a + b, 0)).toBe(total);
    shares.forEach(s => expect(Number.isInteger(s)).toBe(true));
    expect(Math.max(...shares) - Math.min(...shares)).toBeLessThan(n);
  });

  it('gives the remainder to the last person', () => {
    expect(splitEvenly(1000, 3)).toEqual([333, 333, 334]);
  });

  it('a total smaller than the group leaves zero shares (caller blocks)', () => {
    expect(splitEvenly(2, 3)).toEqual([0, 0, 2]);
  });

  it('empty group is empty', () => {
    expect(splitEvenly(100, 0)).toEqual([]);
  });
});

describe('usdbBalanceCents', () => {
  const info = balance => ({ balance, tokenMetadata: { decimals: 6 } });

  it('floors partial cents', () => {
    expect(usdbBalanceCents(info(4_999_999n))).toBe(499);
    expect(usdbBalanceCents(info('10000000'))).toBe(1000);
  });

  it('missing token info is zero', () => {
    expect(usdbBalanceCents(undefined)).toBe(0);
    expect(usdbBalanceCents({ balance: 5n })).toBe(0);
  });
});
