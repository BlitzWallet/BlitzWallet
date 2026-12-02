import displayCorrectDenomination from './displayCorrectDenomination';
import formatBalanceAmount from './formatNumber';
import truncateToTwoDecimals from './truncateNumber';

// A USDB balance has 6 decimals, so a non-zero balance under one cent would
// render as "$0.00". Readers show it as "<0.01" instead.
export function isDollarDust(amount) {
  const value = Number(amount);
  return Number.isFinite(value) && value > 0 && value < 0.01;
}

// Text for a USD (USDB) balance. `roundUpDust` (default) keeps sub-cent
// balances from reading "0.00"; the caller adds a "<" prefix.
export default function formatDollarBalance({
  amount,
  masterInfoObject,
  fiatStats,
  roundUpDust = true,
}) {
  const numeric = Number(amount);
  const value = Number.isFinite(numeric) ? numeric : 0;
  // Sub-cent values under 1e-6 stringify in scientific notation (e.g. "1e-7"),
  // which truncateToTwoDecimals would mangle; clamp non-dust sub-cents to 0.
  const displayAmount =
    roundUpDust && isDollarDust(value)
      ? 0.01
      : Math.abs(value) < 0.01
      ? 0
      : value;
  return displayCorrectDenomination({
    amount: formatBalanceAmount(
      truncateToTwoDecimals(displayAmount),
      false,
      masterInfoObject,
    ),
    masterInfoObject: { ...masterInfoObject, userBalanceDenomination: 'fiat' },
    fiatStats,
    forceCurrency: 'USD',
    convertAmount: false,
  });
}
