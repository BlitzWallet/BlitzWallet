import {
  BITCOIN_SAT_TEXT,
  BITCOIN_SATS_ICON,
  CUSTOM_TOKEN_CURRENCY_OPTIONS,
  DUST_PREFIX,
} from '../constants';
import { formatCurrency } from './formatCurrency';
import formatBalanceAmount from './formatNumber';
import formatTokensLabel from './lrc20/formatTokensLabel';
import { tokenDisplayDecimals } from './lrc20/formatTokensBalance';
import truncateToTwoDecimals from './truncateNumber';
import numberConverter from './numberConverter';
import isFiatDustAmount from './isFiatDustAmount';
import { fiatDecimals, fiatMinorUnitText, isUsableRate } from './money';

export default function displayCorrectDenomination({
  amount,
  masterInfoObject,
  fiatStats,
  useCustomLabel = false,
  customLabel = '',
  useMillionDenomination = false,
  forceCurrency = null,
  convertAmount = true,
  // Sub-cent fiat never reads "0.00". Left unset, a converted amount comes back
  // as "<0.01"; true means 0.01 only, because the caller places the "<".
  roundUpDust,
  onDust,
}) {
  try {
    const currencyText = forceCurrency
      ? forceCurrency
      : masterInfoObject.fiatCurrency || 'USD';
    // A fiat label only ever sits next to a number from a rate of that same coin.
    const localBalanceDenomination =
      masterInfoObject.userBalanceDenomination === 'fiat' &&
      convertAmount &&
      !useCustomLabel &&
      !isUsableRate(fiatStats, currencyText)
        ? 'sats'
        : masterInfoObject.userBalanceDenomination;

    const showSymbol = masterInfoObject.satDisplay === 'symbol';
    const showSats =
      localBalanceDenomination === 'sats' ||
      localBalanceDenomination === 'hidden';

    const addsDustPrefix = roundUpDust === undefined && convertAmount;

    if (useCustomLabel) {
      const showCustomCurrencyLabel = CUSTOM_TOKEN_CURRENCY_OPTIONS.find(
        item => item.token === customLabel,
      );
      // A currency token (USDB) under one cent, as satTextDisplay shows it.
      const isTokenDust =
        (roundUpDust || addsDustPrefix) &&
        !!showCustomCurrencyLabel &&
        Number(amount) > 0 &&
        Number(amount) < 0.01;
      const tokenPrefix = isTokenDust && addsDustPrefix ? DUST_PREFIX : '';
      if (onDust) onDust(isTokenDust);
      // USDB floors to the cent like formatDollarBalance; other tokens keep
      // their full precision.
      const formattedBalance = showCustomCurrencyLabel
        ? formatBalanceAmount(
            truncateToTwoDecimals(isTokenDust ? '0.01' : amount),
            useMillionDenomination,
            masterInfoObject,
          )
        : formatBalanceAmount(
            amount,
            useMillionDenomination,
            masterInfoObject,
            tokenDisplayDecimals(amount),
          );

      if (showCustomCurrencyLabel) {
        const currencyOptions = formatCurrency({
          amount: formattedBalance,
          code: showCustomCurrencyLabel.currency,
        });

        const isSymbolInFront = currencyOptions[3];
        const currencySymbol = currencyOptions[2];

        if (showSymbol && isSymbolInFront) {
          return `${tokenPrefix}${currencySymbol}${currencyOptions[1]}`;
        }
        if (showSymbol && !isSymbolInFront) {
          return `${tokenPrefix}${currencyOptions[1]}${currencySymbol}`;
        }
        return `${tokenPrefix}${currencyOptions[1]} ${showCustomCurrencyLabel.currency}`;
      }

      const labelText = formatTokensLabel(customLabel);
      return `${formattedBalance} ${labelText}`;
    }

    const decimals = fiatDecimals(currencyText);
    const isRoundedUpDust =
      (roundUpDust || addsDustPrefix) &&
      isFiatDustAmount({
        amount,
        denomination: localBalanceDenomination,
        fiatStats,
        convertAmount,
        currency: currencyText,
      });
    if (onDust) onDust(isRoundedUpDust);

    const formattedBalance = isRoundedUpDust
      ? formatBalanceAmount(
          fiatMinorUnitText(currencyText),
          false,
          masterInfoObject,
          decimals,
        )
      : convertAmount
      ? formatBalanceAmount(
          numberConverter(
            amount,
            localBalanceDenomination,
            localBalanceDenomination === 'fiat' ? decimals : 0,
            fiatStats,
          ),
          useMillionDenomination,
          masterInfoObject,
          decimals,
        )
      : amount;

    if (showSats) {
      return showSymbol
        ? `${BITCOIN_SATS_ICON}${formattedBalance}`
        : `${formattedBalance} ${BITCOIN_SAT_TEXT}`;
    }

    // Fiat display
    const currencyOptions = formatCurrency({
      amount: formattedBalance,
      code: currencyText,
    });
    const isSymbolInFront = currencyOptions[3];
    const currencySymbol = currencyOptions[2];
    const prefix = isRoundedUpDust && addsDustPrefix ? DUST_PREFIX : '';

    if (showSymbol && isSymbolInFront) {
      return `${prefix}${currencySymbol}${currencyOptions[1]}`;
    }
    if (showSymbol && !isSymbolInFront) {
      return `${prefix}${currencyOptions[1]}${currencySymbol}`;
    }
    return `${prefix}${currencyOptions[1]} ${currencyText}`;
  } catch (err) {
    console.log('display correct denomination error', err);
    return '';
  }
}

// Text plus whether sub-cent fiat was shown as 0.01, so the caller can add a
// "<" prefix (DustText, ListRow valueDust/subDust, CircularProgress
// fundedDust). Same arguments as displayCorrectDenomination.
export function displayDenominationWithDust(args) {
  let isDust = false;
  const text = displayCorrectDenomination({
    ...args,
    roundUpDust: true,
    onDust: value => (isDust = value),
  });
  return { text, isDust };
}

// A fixed fiat amount (a price, a stored value) at the currency's precision
// (JPY 0, USD 2, BHD 3) with the user's separators. S-8: one path for prices.
export function formatFiatAmount({ amount, currency, masterInfoObject }) {
  const decimals = fiatDecimals(currency);
  return displayCorrectDenomination({
    amount: formatBalanceAmount(
      Number(amount).toFixed(decimals),
      false,
      masterInfoObject,
      decimals,
    ),
    masterInfoObject: { ...masterInfoObject, userBalanceDenomination: 'fiat' },
    forceCurrency: currency,
    convertAmount: false,
  });
}
