import { STARTING_INDEX_FOR_GIFTS_DERIVE } from '../../../../constants';
import { formatSats, formatUsd } from '../../../../functions/displayAmount';
import formatDate from '../../../../functions/formatDate';

// Shared display helpers for gift rows, cards and sheets.

// '#004'
export function giftNumberLabel(giftNum) {
  return `#${(giftNum - STARTING_INDEX_FOR_GIFTS_DERIVE)
    .toString()
    .padStart(3, '0')}`;
}

// Dollar gifts always show USD; bitcoin gifts always show sats. Finished
// text ("<$0.01" included).
export function formatGiftAmount({ gift, masterInfoObject, fiatStats }) {
  const ctx = { masterInfoObject, fiatStats };
  return gift?.denomination === 'USD'
    ? formatUsd(gift?.dollarAmount, ctx)
    : formatSats(gift?.amount, ctx, { as: 'sats' });
}

// 'Oct 27'
export function giftShortDate(ms) {
  return formatDate(ms, 'monthDay');
}

// 'asset' value for AssetDisc (savingsSheetParts).
export function giftAsset(gift) {
  return gift?.denomination === 'USD' ? 'dollar' : 'bitcoin';
}
