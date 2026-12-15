import { SATSPERBITCOIN } from '../constants/math';

// The USD rate doubles as the swap price (flashnetContext), so keep it close
// to live: refetch every 5 min, treat it as unusable after 3 missed refreshes.
// Ages are measured from the server's quote time, not from when we received it.
export const RATE_MAX_INPUT_AGE_MS = 15 * 60 * 1000;
export const RATE_REFRESH_MS = 5 * 60 * 1000;
export const SNAPSHOT_WINDOW_MS = 24 * 60 * 60 * 1000;

export function isUsableRate(rate, code) {
  if (!code) return false;
  return (
    rate?.coin?.toUpperCase() === code.toUpperCase() &&
    Number.isFinite(rate.value) &&
    rate.value > 0
  );
}

export function isFreshRate(rate, code, now, maxAgeMs) {
  return (
    isUsableRate(rate, code) &&
    rate.fetchedAt != null &&
    now - rate.fetchedAt <= maxAgeMs
  );
}

// ISO 4217 minor units; every other fiat has 2.
const ZERO_DECIMAL_FIAT = new Set([
  'BIF',
  'CLP',
  'DJF',
  'GNF',
  'ISK',
  'JPY',
  'KMF',
  'KRW',
  'PYG',
  'RWF',
  'UGX',
  'VND',
  'VUV',
  'XAF',
  'XOF',
  'XPF',
]);
const THREE_DECIMAL_FIAT = new Set([
  'BHD',
  'IQD',
  'JOD',
  'KWD',
  'LYD',
  'OMR',
  'TND',
]);

// Decimals a fiat amount is shown with (JPY 0, USD 2, BHD 3).
export function fiatDecimals(code) {
  const upper = String(code || '').toUpperCase();
  if (ZERO_DECIMAL_FIAT.has(upper)) return 0;
  return THREE_DECIMAL_FIAT.has(upper) ? 3 : 2;
}

// The smallest amount a fiat shows ("0.01", "1", "0.001"); dust reads as it.
export function fiatMinorUnitText(code) {
  const decimals = fiatDecimals(code);
  return (10 ** -decimals).toFixed(decimals);
}

// A fiat total of holdings, floored to the minor unit like the balances it
// sums (S-5), so it never reads above them. isDust: 0 < value < one unit.
export function floorFiatTotal(value, code) {
  const decimals = fiatDecimals(code);
  const unit = 10 ** decimals;
  const isDust = value > 0 && value * unit < 1;
  const floored = Math.floor(value * unit + 1e-9) / unit;
  return {
    amount: isDust ? fiatMinorUnitText(code) : floored.toFixed(decimals),
    isDust,
  };
}

const hasValue = rate => Number.isFinite(rate?.value) && rate.value > 0;

export function satsToFiat(sats, rate) {
  const n = Number(sats);
  if (!hasValue(rate) || sats == null || !Number.isFinite(n)) return null;
  return (n / SATSPERBITCOIN) * rate.value;
}

export function fiatToSats(fiat, rate) {
  const n = Number(fiat);
  if (!hasValue(rate) || fiat == null || !Number.isFinite(n) || n < 0)
    return null;
  return Math.round((n * SATSPERBITCOIN) / rate.value);
}

let currentMarketRate = null;
export const setCurrentMarketRate = rate => {
  currentMarketRate = rate;
};
export const getCurrentMarketRate = () => currentMarketRate;

// Home total in the user's fiat. Dollars are converted at rate/usdRate so a
// USD user gets exactly btc*rate + usdb. Display only.
export function homeTotalFiat({ btcSats, usdbDollars, rate, usdRate }) {
  if (!hasValue(rate) || !hasValue(usdRate)) return null;
  const btc = satsToFiat(btcSats, rate);
  if (btc == null) return null;
  const usdb = Number(usdbDollars) || 0;
  return (
    btc +
    (rate.coin?.toUpperCase() === 'USD'
      ? usdb
      : (usdb * rate.value) / usdRate.value)
  );
}

// D3: USD rate for display/entry only (never execution). Market USD when
// fresh, else the Flashnet pool price, else the market rate as-is (renders sats).
export function resolveDisplayUsdRate(usdFiatStats, swapUSDPriceDollars) {
  if (isFreshRate(usdFiatStats, 'USD', Date.now(), RATE_MAX_INPUT_AGE_MS))
    return usdFiatStats;
  if (swapUSDPriceDollars > 0)
    return { coin: 'USD', value: swapUSDPriceDollars, fetchedAt: Date.now() };
  return usdFiatStats;
}
