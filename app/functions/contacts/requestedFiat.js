import { fiatCurrencies } from '../currencyOptions';
import { isFreshRate, RATE_MAX_INPUT_AGE_MS } from '../money';
import loadNewFiatData from '../saveAndUpdateFiatData';

const RATE_TIMEOUT_MS = 30000;

// Written by the other side: only a plain amount in a currency the app knows.
const isValid = fiat =>
  /^\d+(\.\d+)?$/.test(fiat?.amount) &&
  Number(fiat.amount) > 0 &&
  fiatCurrencies.some(({ id }) => id === fiat.currency);

// The fiat amount a contact's request is for ({ amount: '50', currency: 'BRL' }),
// or null when it is for sats. `requestedFiat` is what it was typed in; requests
// from older apps don't have it, but dollar ones carry their dollars. amountMsat
// is only what the request was worth when it was made, for older apps.
export const getRequestedFiat = message =>
  [
    message?.requestedFiat,
    message?.paymentDenomination === 'USD' && {
      amount: message.amountDollars,
      currency: 'USD',
    },
  ].find(isValid) || null;

// Today's rate for a request, or null. `usdRate` is useDisplayUsdRate's, the
// one the send pages price dollars with.
export async function loadRequestRate(currency, usdRate, ...keysAndSettings) {
  let rate = usdRate;
  if (currency !== 'USD') {
    let timer;
    const loaded = await Promise.race([
      loadNewFiatData(currency, ...keysAndSettings),
      new Promise(resolve => {
        timer = setTimeout(() => resolve(null), RATE_TIMEOUT_MS);
      }),
    ]);
    clearTimeout(timer);
    rate = { ...loaded?.fiatRateResponse, fetchedAt: loaded?.fetchedAt };
  }
  return isFreshRate(rate, currency, Date.now(), RATE_MAX_INPUT_AGE_MS)
    ? rate
    : null;
}
