// Required lazily, after any per-describe mocks.
const formatUsd = (...args) =>
  require('../../app/functions/displayAmount').formatUsd(...args);

const masterInfoObject = {
  fiatCurrency: 'USD',
  userBalanceDenomination: 'fiat',
  satDisplay: 'symbol',
};

describe('formatUsd', () => {
  const format = amount => formatUsd(amount, { masterInfoObject });

  it('shows positive sub-cent dollars as <$0.01', () => {
    expect(format(0.000001)).toBe('<$0.01');
    expect(format(0.009999)).toBe('<$0.01');
  });

  it('floors cent-and-above balances and leaves zero alone', () => {
    expect(format(0.01)).toBe('$0.01');
    expect(format(1.239)).toBe('$1.23');
    expect(format(0)).toBe('$0.00');
  });

  it('handles non-finite values safely as $0.00', () => {
    expect(format(Infinity)).toBe('$0.00');
    expect(format(-Infinity)).toBe('$0.00');
    expect(format(NaN)).toBe('$0.00');
    expect(format(undefined)).toBe('$0.00');
  });
});

describe('savings micros feed dust detection', () => {
  const {
    fromMicros,
    microsToDollars,
  } = require('../../app/components/admin/homeComponents/savings/utils');

  it('fromMicros rounds dust away, microsToDollars keeps it', () => {
    expect(formatUsd(fromMicros(4000), { masterInfoObject })).toBe('$0.00');
    expect(formatUsd(microsToDollars(4000), { masterInfoObject })).toBe(
      '<$0.01',
    );
  });
});

describe('formatGiftAmount', () => {
  const {
    formatGiftAmount,
  } = require('../../app/components/admin/homeComponents/gifts/giftDisplay');
  const fiatStats = { coin: 'USD', value: 100000, fetchedAt: Date.now() };

  it('bakes "<" into sub-cent USD gifts and leaves cent-and-above and BTC gifts plain', () => {
    expect(
      formatGiftAmount({
        gift: { denomination: 'USD', dollarAmount: 0.004, amount: 4 },
        masterInfoObject,
        fiatStats,
      }),
    ).toBe('<$0.01');

    expect(
      formatGiftAmount({
        gift: { denomination: 'USD', dollarAmount: '1.50', amount: 1500 },
        masterInfoObject,
        fiatStats,
      }),
    ).toBe('$1.50');

    expect(
      formatGiftAmount({
        gift: { denomination: 'BTC', dollarAmount: 0.001, amount: 1 },
        masterInfoObject,
        fiatStats,
      }),
    ).not.toMatch(/^</);
  });
});

describe('formatSats (sats shown in fiat)', () => {
  const formatSats = (...args) =>
    require('../../app/functions/displayAmount').formatSats(...args);
  const fiatStats = { coin: 'USD', value: 100000, fetchedAt: Date.now() };

  it('1 sat in fiat mode reads <$0.01, not $0.00', () => {
    expect(formatSats(1, { masterInfoObject, fiatStats })).toBe('<$0.01');
  });

  it('a cent or more, and sats mode, are unprefixed', () => {
    expect(formatSats(2000, { masterInfoObject, fiatStats })).toBe('$2.00');
    expect(
      formatSats(1, { masterInfoObject, fiatStats }, { as: 'sats' }),
    ).not.toContain('<');
  });

  it('no usable rate falls back to sats with no "<"', () => {
    expect(
      formatSats(1, { masterInfoObject, fiatStats: undefined }),
    ).not.toContain('<');
  });
});
