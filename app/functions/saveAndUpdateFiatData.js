import { getLocalStorageItem, setLocalStorageItem } from './localStorage';
import getFiatPrice from './getFiatPrice';
import { RATE_REFRESH_MS } from './money';

export async function getCachedFiatRate(selectedCurrency) {
  try {
    const cacheKey = `fiatRate_${selectedCurrency.toLowerCase()}`;
    const cached = JSON.parse(await getLocalStorageItem(cacheKey));
    if (
      cached?.fiatRate?.coin?.toLowerCase() ===
        selectedCurrency.toLowerCase() &&
      Number.isFinite(cached.fiatRate.value) &&
      cached.fiatRate.value > 0
    ) {
      return {
        ...cached,
        lastFetched: Number.isFinite(cached.lastFetched)
          ? cached.lastFetched
          : 0,
      }; // { lastFetched, fiatRate: { coin, value } }
    }
    return null;
  } catch (err) {
    return null;
  }
}

const inFlight = new Map();

export default function loadNewFiatData(selectedCurrency, ...rest) {
  const key = selectedCurrency.toLowerCase();
  if (!inFlight.has(key)) {
    inFlight.set(
      key,
      fetchFiatData(selectedCurrency, ...rest).finally(() =>
        inFlight.delete(key),
      ),
    );
  }
  return inFlight.get(key);
}

async function fetchFiatData(
  selectedCurrency,
  contactsPrivateKey,
  publicKey,
  masterInfoObject,
) {
  try {
    // Use currency-specific cache key
    const cacheKey = `fiatRate_${selectedCurrency.toLowerCase()}`;
    const cachedResponse = await getCachedFiatRate(selectedCurrency);
    const isMainCurrency =
      selectedCurrency.toLowerCase() ===
      (masterInfoObject.fiatCurrency?.toLowerCase() || 'usd');

    if (
      cachedResponse &&
      Date.now() - cachedResponse.lastFetched < RATE_REFRESH_MS
    ) {
      if (isMainCurrency) await updateMainCurrency(cachedResponse.fiatRate);
      return {
        didWork: true,
        fiatRateResponse: cachedResponse.fiatRate,
        usingCache: true,
        fetchedAt: cachedResponse.lastFetched,
      };
    }

    let fiatRateResponse = false;
    for (let attempt = 0; attempt < 3 && !fiatRateResponse; attempt++) {
      if (attempt > 0) await new Promise(res => setTimeout(res, 1000));
      fiatRateResponse = await getFiatPrice(
        selectedCurrency,
        contactsPrivateKey,
        publicKey,
      );
    }

    if (!fiatRateResponse) throw new Error('error loading fiat rates');

    // The server reports how old its quote is; date the rate from the quote,
    // not from receipt, or a cached server price reads as brand new.
    const ageMs = Number(fiatRateResponse.ageMs);
    const fetchedAt =
      Date.now() - (Number.isFinite(ageMs) && ageMs > 0 ? ageMs : 0);
    fiatRateResponse = {
      coin: fiatRateResponse.coin,
      value: fiatRateResponse.value,
    };
    await setLocalStorageItem(
      cacheKey,
      JSON.stringify({
        lastFetched: fetchedAt,
        fiatRate: fiatRateResponse,
      }),
    );

    if (isMainCurrency) {
      await updateMainCurrency(fiatRateResponse);
    }

    return { didWork: true, fiatRateResponse, usingCache: false, fetchedAt };
  } catch (err) {
    console.log('error loading fiat rates', err);
    return { didWork: false, error: err.message, usingCache: false };
  }
}

async function updateMainCurrency(fiatRateResponse) {
  await Promise.all([
    setLocalStorageItem(
      'didFetchFiatRateToday',
      JSON.stringify({
        lastFetched: new Date().getTime(),
        fiatRate: fiatRateResponse,
      }),
    ),
    setLocalStorageItem('cachedBitcoinPrice', JSON.stringify(fiatRateResponse)),
  ]);
}
