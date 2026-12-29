const mockLoad = jest.fn();
jest.mock('../../app/functions/saveAndUpdateFiatData', () => ({
  __esModule: true,
  default: (...args) => mockLoad(...args),
}));

const {
  getRequestedFiat,
  loadRequestRate,
} = require('../../app/functions/contacts/requestedFiat');

describe('getRequestedFiat', () => {
  const brl = { amount: '50', currency: 'BRL' };

  test('new requests: the currency they were typed in', () => {
    expect(
      getRequestedFiat({ requestedFiat: brl, paymentDenomination: 'BTC' }),
    ).toEqual(brl);
    // Asked in reais, to be received in dollars.
    expect(
      getRequestedFiat({
        requestedFiat: brl,
        paymentDenomination: 'USD',
        amountDollars: '9.12',
      }),
    ).toEqual(brl);
  });

  test('old dollar requests: the dollars on the card', () => {
    expect(
      getRequestedFiat({ paymentDenomination: 'USD', amountDollars: '5.00' }),
    ).toEqual({ amount: '5.00', currency: 'USD' });
  });

  test('old bitcoin requests stay in sats', () => {
    expect(
      getRequestedFiat({ paymentDenomination: 'BTC', amountDollars: null }),
    ).toBeNull();
    expect(getRequestedFiat({ amountMsat: 1000 })).toBeNull();
    expect(getRequestedFiat(undefined)).toBeNull();
  });

  // The other side writes this field, so only plain amounts in a currency the
  // app knows count: '1e3' would be paid as 1000 but shown as 13.
  test.each([
    { amount: '1e3', currency: 'BRL' },
    { amount: '-5', currency: 'BRL' },
    { amount: '0', currency: 'BRL' },
    { amount: '0x10', currency: 'BRL' },
    { amount: {}, currency: 'BRL' },
    { amount: '5', currency: 'XXX' },
    { amount: '5' },
    'junk',
  ])('ignores %j', requestedFiat => {
    expect(
      getRequestedFiat({ requestedFiat, paymentDenomination: 'BTC' }),
    ).toBeNull();
    expect(
      getRequestedFiat({
        requestedFiat,
        paymentDenomination: 'USD',
        amountDollars: '5.00',
      }),
    ).toEqual({ amount: '5.00', currency: 'USD' });
  });
});

describe('loadRequestRate', () => {
  const usd = { coin: 'USD', value: 100000, fetchedAt: Date.now() };
  beforeEach(() => mockLoad.mockReset());

  test('dollars use the rate already on screen', async () => {
    expect(await loadRequestRate('USD', usd)).toBe(usd);
    expect(mockLoad).not.toHaveBeenCalled();
  });

  test('any other currency is loaded', async () => {
    const fetchedAt = Date.now();
    mockLoad.mockResolvedValue({
      didWork: true,
      fiatRateResponse: { coin: 'BRL', value: 550000 },
      fetchedAt,
    });
    expect(await loadRequestRate('BRL', usd, 'priv', 'pub', {})).toEqual({
      coin: 'BRL',
      value: 550000,
      fetchedAt,
    });
    expect(mockLoad).toHaveBeenCalledWith('BRL', 'priv', 'pub', {});
  });

  test('no fresh rate: null, never an old price', async () => {
    mockLoad.mockResolvedValue({ didWork: false });
    expect(await loadRequestRate('BRL', usd)).toBeNull();
    mockLoad.mockResolvedValue({
      didWork: true,
      fiatRateResponse: { coin: 'BRL', value: 550000 },
      fetchedAt: Date.now() - 60 * 60 * 1000,
    });
    expect(await loadRequestRate('BRL', usd)).toBeNull();
    expect(await loadRequestRate('USD', { ...usd, fetchedAt: 0 })).toBeNull();
    expect(await loadRequestRate('USD', undefined)).toBeNull();
  });

  test('a rate that never answers gives up', async () => {
    jest.useFakeTimers();
    mockLoad.mockReturnValue(new Promise(() => {}));
    const rate = loadRequestRate('BRL', usd);
    jest.advanceTimersByTime(30000);
    expect(await rate).toBeNull();
    jest.useRealTimers();
  });
});
