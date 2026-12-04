import displayCorrectDenomination from './displayCorrectDenomination';
import formatBalanceAmount from './formatNumber';

// A keypad's string, shown in the unit it is being typed in (`display` is
// useCurrencyDisplay's primaryDisplay). Formatted as typed, so fiat reads
// "0" -> "0." -> "0.0" -> "0.01", and never converted through sats. Text only:
// screens still submit their own sats value.
export default function formatTypedAmount(amount, display, masterInfoObject) {
  return displayCorrectDenomination({
    amount: formatBalanceAmount(amount || 0, false, masterInfoObject),
    masterInfoObject: {
      ...masterInfoObject,
      userBalanceDenomination:
        display?.denomination === 'fiat' ? 'fiat' : 'sats',
    },
    forceCurrency: display?.forceCurrency,
    convertAmount: false,
  });
}
