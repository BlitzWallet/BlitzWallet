jest.mock('../../app/functions/localStorage', () => {
  const store = {};
  return {
    getLocalStorageItem: jest.fn(async k => store[k] ?? null),
    setLocalStorageItem: jest.fn(async (k, v) => {
      store[k] = v;
    }),
  };
});
jest.mock('../../app/functions/getFiatPrice', () => jest.fn());

import getFiatPrice from '../../app/functions/getFiatPrice';
import loadNewFiatData, {
  getCachedFiatRate,
} from '../../app/functions/saveAndUpdateFiatData';

test('dates the rate from the server quote age, not from receipt', async () => {
  getFiatPrice.mockResolvedValueOnce({
    coin: 'usd',
    value: 100000,
    ageMs: 4 * 60 * 1000,
  });
  const before = Date.now();
  const res = await loadNewFiatData('USD', 'k', 'p', { fiatCurrency: 'USD' });
  expect(res.didWork).toBe(true);
  expect(res.usingCache).toBe(false);
  expect(res.fiatRateResponse).toEqual({ coin: 'usd', value: 100000 });
  expect(before - res.fetchedAt).toBeGreaterThanOrEqual(4 * 60 * 1000 - 50);
  expect((await getCachedFiatRate('USD')).lastFetched).toBe(res.fetchedAt);
});

test('missing ageMs (older server) is dated now', async () => {
  getFiatPrice.mockResolvedValueOnce({ coin: 'eur', value: 90000 });
  const res = await loadNewFiatData('EUR', 'k', 'p', { fiatCurrency: 'USD' });
  expect(Math.abs(Date.now() - res.fetchedAt)).toBeLessThan(1000);
});

test('concurrent calls for the same currency share one request', async () => {
  getFiatPrice.mockClear();
  getFiatPrice.mockResolvedValue({ coin: 'brl', value: 500000 });
  const info = { fiatCurrency: 'BRL' };
  const results = await Promise.all([
    loadNewFiatData('BRL', 'k', 'p', info),
    loadNewFiatData('brl', 'k', 'p', info),
    loadNewFiatData('BRL', 'k', 'p', info),
  ]);
  expect(getFiatPrice).toHaveBeenCalledTimes(1);
  results.forEach(r => expect(r.fiatRateResponse.value).toBe(500000));
});
