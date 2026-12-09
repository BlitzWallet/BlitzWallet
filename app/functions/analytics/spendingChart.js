import { HIDDEN_BALANCE_CLOSE } from '../../constants';
import { formatSats, formatUsd } from '../displayAmount';
import { dollarsToSats } from '../spark/swapAmountUtils';
import {
  fiatToSats,
  homeTotalFiat,
  isUsableRate,
  resolveDisplayUsdRate,
} from '../money';

// The "Spent" headline in sats: dollars at the market rate like the bitcoin,
// so the fiat headline is the sum of its legend (aggregated.total values them
// at the pool price). Money tab and Analytics both show this, so they agree.
// ponytail: whole-sat count-up, so it can be off by <1 sat (~$0.001).
export function spentHeadlineSats(
  aggregated,
  { masterInfoObject, fiatStats, usdFiatStats, swapUSDPriceDollars },
) {
  if (!aggregated) return 0;
  // Sats (or hidden) has no fiat legend to sum to: keep the pool-price total
  // the chart, previous period and budget use.
  const usdSpentSats =
    masterInfoObject.userBalanceDenomination === 'fiat' &&
    isUsableRate(fiatStats, masterInfoObject.fiatCurrency)
    ? fiatToSats(
        homeTotalFiat({
          btcSats: 0,
          usdbDollars: aggregated.usdTotal,
          rate: fiatStats,
          usdRate: resolveDisplayUsdRate(usdFiatStats, swapUSDPriceDollars),
        }),
        fiatStats,
      )
    : null;
  return usdSpentSats == null
    ? aggregated.total
    : aggregated.btcTotal + usdSpentSats;
}

// BarChart props for the dollars + bitcoin spending chart. Bar heights share
// one unit (sats at the current price); the legend values are never converted:
// dollars show as USD, bitcoin as sats. A series with nothing spent is left out,
// so a one-asset wallet sees its own bars alone; with nothing at all both stay
// as empty stubs.
export default function buildSpendingChart({
  aggregated,
  priceAInB,
  tokens,
  t,
  masterInfoObject,
  fiatStats,
  hideValues = false,
}) {
  const { usdValues, btcValues, usdTotal, btcTotal } = aggregated;
  const dollars = {
    color: tokens.dollar,
    values: usdValues.map(value => dollarsToSats(value, priceAInB)),
    legend: {
      color: tokens.dollar,
      label: t('constants.dollars_upper'),
      value: hideValues
        ? HIDDEN_BALANCE_CLOSE
        : // Same reading as every USDB amount: floored, sub-cent "<$0.01".
          formatUsd(usdTotal, { masterInfoObject }),
    },
  };
  const bitcoin = {
    color: tokens.bitcoin,
    values: btcValues,
    legend: {
      color: tokens.bitcoin,
      label: t('constants.bitcoin_upper'),
      value: hideValues
        ? HIDDEN_BALANCE_CLOSE
        : formatSats(btcTotal, { masterInfoObject, fiatStats }, { as: 'sats' }),
    },
  };

  const spent = [usdTotal > 0 && dollars, btcTotal > 0 && bitcoin].filter(
    Boolean,
  );
  const stubs = masterInfoObject.bitcoinOnlyMode
    ? [bitcoin]
    : [dollars, bitcoin];
  const shown = spent.length ? spent : stubs;
  return {
    series: shown,
    legend: spent.map(item => item.legend),
  };
}
