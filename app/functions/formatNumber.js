import i18next from 'i18next';

export default function formatBalanceAmount(
  formattingAmount,
  useMillionDenomination,
  masterInfoObject,
  maxDecimals = 2,
) {
  try {
    if (!formattingAmount) {
      return '0';
    }

    const millionDemoniationSetting =
      useMillionDenomination !== undefined && useMillionDenomination;

    // Check if the input ends with a decimal point (for display purposes)
    const inputStr = String(formattingAmount);
    const hasTrailingDecimal = inputStr.trim().endsWith('.');

    // Extract the decimal portion to count digits
    const decimalMatch = inputStr.trim().match(/\.(\d+)$/);
    const decimalDigits = decimalMatch ? decimalMatch[1].length : 0;

    const numericValue = parseFloat(inputStr.replace(/[^\d.-]/g, ''));

    if (isNaN(numericValue)) return '0';

    const useSpaces = masterInfoObject?.thousandsSeperator === 'space';

    // MILLION / BILLION
    if (millionDemoniationSetting && Math.abs(numericValue) >= 1_000_000) {
      // Check if it should be formatted as billions (1,000M+ becomes 1B+)
      const unit =
        Math.abs(numericValue) >= 1_000_000_000
          ? { div: 1_000_000_000, suffix: 'B' }
          : { div: 1_000_000, suffix: 'M' };

      let formatted = (numericValue / unit.div).toFixed(1);
      if (formatted.endsWith('.0')) formatted = formatted.slice(0, -2);

      // Local: the app language's separators, like every other local amount
      // (de: "2,5M" beside "1.234,56").
      if (!useSpaces) {
        return `${new Intl.NumberFormat(i18next.language || 'en', {
          maximumFractionDigits: 1,
        }).format(Number(formatted))}${unit.suffix}`;
      }

      const [intPart, decPart] = formatted.split('.');
      const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');

      return decPart
        ? `${grouped}.${decPart}${unit.suffix}`
        : `${grouped}${unit.suffix}`;
    }

    // SPACE MODE
    if (useSpaces) {
      // Round extra decimals the same way the local branch's Intl does, so the
      // separator setting never changes the number (0.009 -> 0.01, not 0.00).
      const rounded =
        decimalDigits > maxDecimals
          ? new Intl.NumberFormat('en', {
              useGrouping: false,
              minimumFractionDigits: maxDecimals,
              maximumFractionDigits: maxDecimals,
            }).format(numericValue)
          : inputStr;
      const [intRaw, decRaw] = String(rounded).split('.');
      const grouped = intRaw.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');

      if (decRaw) {
        return `${grouped}.${decRaw.slice(0, maxDecimals)}`;
      } else if (hasTrailingDecimal) {
        return `${grouped}.`;
      } else {
        return grouped;
      }
    }

    // LOCAL FORMAT
    // Get the locale's decimal separator
    const localeDecimalSeparator = new Intl.NumberFormat(
      i18next.language || 'en',
    )
      .format(1.1)
      .charAt(1); // Gets the separator from "1.1" or "1,1"

    // Set minimumFractionDigits based on actual decimal digits typed
    // This preserves trailing zeros (e.g., .00 shows both zeros)
    const minFractionDigits = Math.min(decimalDigits, maxDecimals);

    const formatted = new Intl.NumberFormat(i18next.language || 'en', {
      minimumFractionDigits: minFractionDigits,
      maximumFractionDigits: maxDecimals,
    }).format(numericValue);

    // If user is typing a decimal point, append the locale-appropriate separator
    if (hasTrailingDecimal && !formatted.includes(localeDecimalSeparator)) {
      return formatted + localeDecimalSeparator;
    }

    return formatted;
  } catch (err) {
    console.log('format balance amount error', err);
    return '0';
  }
}
