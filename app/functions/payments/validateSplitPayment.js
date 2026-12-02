/**
 * A split is paid in the currency it was created in: BTC splits spend the
 * Bitcoin balance, USD splits spend the Dollars (USDB) balance. There is no
 * swap and no fallback to the other balance. Used by createSplitBill (to block
 * Next) and confirmSplitPayment (to block the slider and again at send time).
 *
 * @param {object} params
 * @param {'BTC'|'USD'} params.paymentCurrency
 * @param {number} params.total - Integer sats (BTC) or cents (USD)
 * @param {number} params.bitcoinBalance - Sats
 * @param {number} params.dollarBalanceCents - Cents, from usdbBalanceCents
 * @returns {{canPay: boolean, reason: null|'invalidCurrency'|'invalidAmount'|'insufficient', required: number, available: number}}
 */
export function validateSplitPayment({
  paymentCurrency,
  total,
  bitcoinBalance,
  dollarBalanceCents,
}) {
  const isKnown = paymentCurrency === 'BTC' || paymentCurrency === 'USD';
  const available = !isKnown
    ? 0
    : (paymentCurrency === 'USD' ? dollarBalanceCents : bitcoinBalance) || 0;
  const reason = !isKnown
    ? 'invalidCurrency'
    : !Number.isSafeInteger(total) || total <= 0
    ? 'invalidAmount'
    : available < total
    ? 'insufficient'
    : null;
  return { canPay: !reason, reason, required: total, available };
}

// Even shares in integer units; the last person absorbs the remainder so the
// shares always sum to the total.
export function splitEvenly(total, n) {
  if (n <= 0) return [];
  const per = Math.floor(total / n);
  return Array.from({ length: n }, (_, i) =>
    i === n - 1 ? total - per * (n - 1) : per,
  );
}

// USDB balance in whole cents, floored, straight from the token's base units
// (no float formatting, so a short balance is never rounded up).
export function usdbBalanceCents(tokenInfo) {
  const decimals = tokenInfo?.tokenMetadata?.decimals;
  if (tokenInfo?.balance == null || decimals == null) return 0;
  try {
    const shift = BigInt(Number(decimals) - 2);
    return Number(BigInt(tokenInfo.balance) / 10n ** shift);
  } catch {
    return 0;
  }
}
