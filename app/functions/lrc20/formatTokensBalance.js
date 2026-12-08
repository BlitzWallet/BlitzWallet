export default function formatTokensNumber(amount, decimals) {
  try {
    if (amount == null || decimals == null) {
      return '0';
    }

    let numAmount = amount;
    if (typeof amount === 'bigint') {
      numAmount = Number(amount);
    }

    let numDecimals = decimals;
    if (typeof decimals === 'bigint') {
      numDecimals = Number(decimals);
    }

    if (isNaN(numAmount) || isNaN(numDecimals)) {
      return '0';
    }

    // Base units as an integer string or bigint: shift the decimal point in
    // the digits, so balances past 2^53 keep their real digits (a float
    // toFixed prints noise there: 23756626430.85416412 for ...85416400).
    const digits =
      typeof amount === 'bigint' || /^\d+$/.test(String(amount))
        ? BigInt(amount).toString()
        : null;
    if (digits && Number.isInteger(numDecimals) && numDecimals > 0) {
      const padded = digits.padStart(numDecimals + 1, '0');
      return `${padded.slice(0, -numDecimals)}.${padded.slice(
        -numDecimals,
      )}`.replace(/\.?0+$/, '');
    }

    const result = (numAmount / 10 ** numDecimals).toFixed(numDecimals);
    return numDecimals > 0 ? result.replace(/\.?0+$/, '') : result;
  } catch (error) {
    console.log('error formatting tokens number', error.message, {
      amount,
      decimals,
      amountType: typeof amount,
      decimalsType: typeof decimals,
    });
    return '0';
  }
}

// Decimals in a formatTokensNumber string, so formatBalanceAmount keeps the
// token's full precision instead of its 2-decimal default (0.00012345 never
// reads 0.00).
export function tokenDisplayDecimals(amount) {
  // Capped at 20, Intl's portable maximumFractionDigits.
  return Math.min(String(amount).split('.')[1]?.length || 0, 20);
}
