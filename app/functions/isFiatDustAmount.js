import { SATSPERBITCOIN } from '../constants/math';
import { fiatDecimals, isUsableRate } from './money';

// Fiat estimates round half-up to the currency's minor unit, so a non-zero
// amount under half a unit would read "0.00". Callers show "<0.01" ("<1" for
// JPY) instead; from half a unit up it rounds to a real 0.01. (Floored USDB holdings use isDollarDust, < 0.01.)
// `amount` is in sats unless convertAmount is false, matching
// displayCorrectDenomination. The prefix itself is DUST_PREFIX in app/constants.
export default function isFiatDustAmount({
  amount,
  denomination,
  fiatStats,
  convertAmount = true,
  // The shown currency; defaults to the rate's.
  currency = fiatStats?.coin,
}) {
  if (denomination !== 'fiat') return false;

  const numericAmount = Number(amount);
  if (!Number.isFinite(numericAmount) || numericAmount <= 0) return false;

  if (convertAmount && !isUsableRate(fiatStats, fiatStats?.coin)) return false;

  const fiatAmount = convertAmount
    ? (numericAmount * fiatStats.value) / SATSPERBITCOIN
    : numericAmount;
  return fiatAmount > 0 && fiatAmount < 0.5 * 10 ** -fiatDecimals(currency);
}
