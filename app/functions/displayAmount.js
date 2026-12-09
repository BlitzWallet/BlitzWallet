import { DUST_PREFIX, HIDDEN_BALANCE_CLOSE } from '../constants';
import displayCorrectDenomination from './displayCorrectDenomination';
import formatBalanceAmount from './formatNumber';
import isFiatDustAmount from './isFiatDustAmount';
import {
  fiatDecimals,
  fiatMinorUnitText,
  floorFiatTotal,
  isUsableRate,
  satsToFiat,
} from './money';

// The one place an amount becomes text. Screens call these four and nothing
// else: no masterInfoObject overrides, no toFixed, no "<" of their own.
// `ctx` is { masterInfoObject, fiatStats }. Every result is finished text:
// sub-unit amounts read "<$0.01" ("<¥1"), unless `roundUpDust` asks for a
// bare minimum unit ("$0.01", for "send at least ..." messages).

const dustOption = roundUpDust => (roundUpDust ? true : undefined);

// A bitcoin amount in sats. `as`: 'user' (the user's choice; hidden reads as
// the mask unless `reveal`), 'sats' or 'fiat'. A display passed through as
// `as` that is 'hidden' reads as sats: only 'user' ever masks. `currency` + `rate` show it in
// a fiat other than the user's (a tx's stored rate, the device currency).
// `compact`: 12.3M / 1.2B. `floor` for a balance the user holds: its fiat
// never reads above what it converts back to (a rounded $2.61 for $2.606
// can't be sent, #1068). Not combined with `compact`.
export function formatSats(
  sats,
  { masterInfoObject, fiatStats },
  {
    as = 'user',
    currency,
    rate,
    compact = false,
    roundUpDust = false,
    reveal = false,
    floor = false,
  } = {},
) {
  // Unset (settings not loaded) masks, as FormattedSatText did.
  const user = masterInfoObject.userBalanceDenomination || 'hidden';
  const denomination =
    as !== 'user'
      ? as === 'hidden'
        ? 'sats'
        : as
      : user === 'hidden' && reveal
      ? 'sats'
      : user;
  if (denomination === 'hidden') return HIDDEN_BALANCE_CLOSE;
  const stats = rate || fiatStats;
  const code = currency || masterInfoObject.fiatCurrency || 'USD';
  // No usable rate: the engine below falls back to sats.
  if (floor && denomination === 'fiat' && isUsableRate(stats, code)) {
    return formatFiat(
      satsToFiat(sats, stats),
      code,
      { masterInfoObject },
      { floor: true },
    );
  }
  return displayCorrectDenomination({
    amount: sats,
    masterInfoObject: {
      ...masterInfoObject,
      userBalanceDenomination: denomination,
    },
    fiatStats: rate || fiatStats,
    forceCurrency: currency || null,
    useMillionDenomination: compact,
    roundUpDust: dustOption(roundUpDust),
  });
}

// A dollar (USDB) amount: floored to the cent like the balance it comes
// from, always in USD whatever the user's fiat.
export function formatUsd(
  dollars,
  { masterInfoObject },
  { compact = false, roundUpDust = false } = {},
) {
  const value = Number.isFinite(Number(dollars)) ? Number(dollars) : 0;
  // Positive sub-cent is dust: the engine shows it as "<$0.01". Zero or
  // negative under a cent reads 0.
  return displayCorrectDenomination({
    amount: value <= 0 && value > -0.01 ? 0 : value,
    masterInfoObject,
    useCustomLabel: true,
    customLabel: 'USDB',
    useMillionDenomination: compact,
    roundUpDust: dustOption(roundUpDust),
  });
}

// An amount already in fiat (a price, a total, a stored value) at the
// currency's precision (JPY 0, USD 2, BHD 3). `floor` for sums of holdings
// so a total never reads above its parts; otherwise rounded.
export function formatFiat(
  amount,
  currency,
  { masterInfoObject },
  { floor = false } = {},
) {
  const decimals = fiatDecimals(currency);
  const value = Number(amount) || 0;
  // Rounded: under half a unit would read "0.00", so it reads "<$0.01".
  const total = floor
    ? floorFiatTotal(value, currency)
    : isFiatDustAmount({
        amount: value,
        denomination: 'fiat',
        convertAmount: false,
        currency,
      })
    ? { amount: fiatMinorUnitText(currency), isDust: true }
    : { amount: value.toFixed(decimals), isDust: false };
  const text = displayCorrectDenomination({
    amount: formatBalanceAmount(
      total.amount,
      false,
      masterInfoObject,
      decimals,
    ),
    masterInfoObject: {
      ...masterInfoObject,
      userBalanceDenomination: 'fiat',
    },
    forceCurrency: currency,
    convertAmount: false,
  });
  return total.isDust ? `${DUST_PREFIX}${text}` : text;
}

// Any other token (not USDB), at its own precision, with its ticker.
// `ticker: false` for the number alone (the ticker sits in its own column).
export function formatToken(
  amount,
  ticker,
  { masterInfoObject },
  { compact = false } = {},
) {
  if (ticker === false) {
    return displayCorrectDenomination({
      amount,
      masterInfoObject,
      useCustomLabel: true,
      customLabel: '',
      useMillionDenomination: compact,
    }).trim();
  }
  return displayCorrectDenomination({
    amount,
    masterInfoObject,
    useCustomLabel: true,
    customLabel: ticker,
    useMillionDenomination: compact,
  });
}

// A keypad's string, shown in the unit it is being typed in (`display` is
// useCurrencyDisplay's primaryDisplay). Formatted as typed, so fiat reads
// "0" -> "0." -> "0.0" -> "0.01", and never converted through sats. Text only:
// screens still submit their own sats value.
export function formatTyped(amount, display, { masterInfoObject }) {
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
