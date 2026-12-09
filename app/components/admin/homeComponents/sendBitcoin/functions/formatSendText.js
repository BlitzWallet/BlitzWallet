import {
  formatSats,
  formatTyped,
} from '../../../../../functions/displayAmount';
import formatBalanceAmount from '../../../../../functions/formatNumber';
import isFiatDustAmount from '../../../../../functions/isFiatDustAmount';

// Display strings for the send pages' redesign heroes and rows. Same
// denomination and rounding the old FormattedBalanceInput / FormattedSatText
// lines used, in the display locked by useSendPaymentDetails. Text only: no
// amount sent is derived from these.
const satsInDisplay = (sats, display, { masterInfoObject, fiatStats }) =>
  formatSats(
    sats,
    { masterInfoObject, fiatStats },
    {
      as: display?.denomination === 'fiat' ? 'fiat' : 'sats',
      currency: display?.forceCurrency,
      rate: display?.forceFiatStats || fiatStats,
    },
  );

// The typed or fixed amount, in the primary display (or the token's own unit).
// `sats` is the same amount in sats: `amount` is already rounded to cents, so
// only `sats` can tell that sub-cent fiat should not read "0.00".
export function formatAmountText(amount, details, sats) {
  const {
    masterInfoObject,
    primaryDisplay,
    isUsingLRC20,
    tokenDecimals,
    displayTokenTicker,
  } = details;
  // Typed, so shown as typed ("5." stays "5."), at the token's own precision.
  if (isUsingLRC20) {
    return `${formatBalanceAmount(
      amount,
      false,
      masterInfoObject,
      tokenDecimals,
    )} ${(displayTokenTicker || '').toUpperCase()}`.trim();
  }
  if (
    isFiatDustAmount({
      amount: sats,
      denomination: primaryDisplay?.denomination,
      fiatStats: primaryDisplay?.forceFiatStats,
    })
  ) {
    return formatFeeText(sats, details);
  }
  return formatTyped(amount, primaryDisplay, { masterInfoObject });
}

// The other denomination under the hero; a token shows its name instead.
export function formatSecondaryText(sats, details) {
  const { secondaryDisplay, isUsingLRC20, seletctedToken } = details;
  if (isUsingLRC20) return seletctedToken?.tokenMetadata?.tokenName || '';
  if (!secondaryDisplay) return '';
  return satsInDisplay(sats, secondaryDisplay, details);
}

// A sat amount (the fee) in the primary display.
export function formatFeeText(sats, details) {
  return satsInDisplay(sats, details.primaryDisplay, details);
}

// A sat amount shown in sats, whatever the display.
export function formatSatsText(sats, details) {
  return satsInDisplay(sats, { denomination: 'sats' }, details);
}
