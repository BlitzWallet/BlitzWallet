import { getGiftFundingError } from '../../../app/functions/gift/giftFunding';

// Failure modes: the wrong balance is checked (falling back to the other
// one), equality treated as short, a swap minimum applied to a same-currency
// gift, or a swap minimum skipped when currencies differ.
const swapLimits = { usd: 1.03, bitcoin: 1030 };
const base = {
  totalSats: 5000,
  totalDollars: 5,
  bitcoinBalance: 10000,
  dollarBalance: 10,
  swapLimits,
};

describe('getGiftFundingError', () => {
  it('passes a same-currency gift the chosen balance covers', () => {
    expect(
      getGiftFundingError({
        ...base,
        paymentMethod: 'BTC',
        giftDenomination: 'BTC',
      }),
    ).toBeNull();
    expect(
      getGiftFundingError({
        ...base,
        paymentMethod: 'USD',
        giftDenomination: 'USD',
      }),
    ).toBeNull();
  });

  it('treats an exactly-equal balance as enough', () => {
    expect(
      getGiftFundingError({
        ...base,
        bitcoinBalance: 5000,
        paymentMethod: 'BTC',
        giftDenomination: 'BTC',
      }),
    ).toBeNull();
  });

  it('only checks the chosen balance, never the other one', () => {
    expect(
      getGiftFundingError({
        ...base,
        dollarBalance: 1,
        paymentMethod: 'USD',
        giftDenomination: 'BTC',
      }),
    ).toBe('balance');
    expect(
      getGiftFundingError({
        ...base,
        bitcoinBalance: 1,
        paymentMethod: 'BTC',
        giftDenomination: 'USD',
      }),
    ).toBe('balance');
  });

  it('applies no swap minimum to a same-currency gift', () => {
    expect(
      getGiftFundingError({
        ...base,
        totalSats: 10,
        totalDollars: 0.01,
        paymentMethod: 'BTC',
        giftDenomination: 'BTC',
      }),
    ).toBeNull();
  });

  it('enforces the swap minimum of the paying side', () => {
    expect(
      getGiftFundingError({
        ...base,
        totalSats: 1029,
        paymentMethod: 'BTC',
        giftDenomination: 'USD',
      }),
    ).toBe('swapMinimum');
    expect(
      getGiftFundingError({
        ...base,
        totalDollars: 1.02,
        paymentMethod: 'USD',
        giftDenomination: 'BTC',
      }),
    ).toBe('swapMinimum');
    expect(
      getGiftFundingError({
        ...base,
        totalSats: 1030,
        paymentMethod: 'BTC',
        giftDenomination: 'USD',
      }),
    ).toBeNull();
  });

  it('reports a short balance before a missed swap minimum', () => {
    expect(
      getGiftFundingError({
        ...base,
        totalSats: 100,
        bitcoinBalance: 50,
        paymentMethod: 'BTC',
        giftDenomination: 'USD',
      }),
    ).toBe('balance');
  });

  it('compares dollars exactly: 3 gifts of $0.10 fit a $0.30 balance', () => {
    expect(
      getGiftFundingError({
        ...base,
        totalDollars: 0.1 * 3,
        dollarBalance: 0.3,
        paymentMethod: 'USD',
        giftDenomination: 'USD',
      }),
    ).toBeNull();
  });
});
