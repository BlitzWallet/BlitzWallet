import { dollarsToMicros } from '../spark/swapAmountUtils';

// Can the chosen balance fund the gift(s)? null = yes, else why not.
// Only the chosen balance counts; paying in the other currency means a swap,
// which has a minimum. Pure and sync: callers re-run it on live balances.
export function getGiftFundingError({
  paymentMethod,
  giftDenomination,
  totalSats,
  totalDollars,
  bitcoinBalance,
  dollarBalance,
  swapLimits,
}) {
  const paysWithBTC = paymentMethod === 'BTC';
  const hasBalance = paysWithBTC
    ? bitcoinBalance >= totalSats
    : dollarsToMicros(dollarBalance) >= dollarsToMicros(totalDollars);
  if (!hasBalance) return 'balance';
  if (paymentMethod === giftDenomination) return null;

  const meetsMinimum = paysWithBTC
    ? totalSats >= swapLimits.bitcoin
    : totalDollars >= swapLimits.usd;
  return meetsMinimum ? null : 'swapMinimum';
}
