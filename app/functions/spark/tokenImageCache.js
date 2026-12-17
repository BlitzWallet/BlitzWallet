import { Platform } from 'react-native';
import {
  cacheDirectory,
  downloadAsync,
  getInfoAsync,
  makeDirectoryAsync,
} from 'expo-file-system/legacy';
import { getLocalStorageItem, setLocalStorageItem } from '../localStorage';

// expo-file-system is unavailable on web — there the cache serves the remote
// URL directly instead of caching bytes on disk (mirrors
// context-store/imageCache.js).
const isWeb = () => Platform.OS === 'web';
const getFileDir = () => cacheDirectory + 'tokenImages/';
const CACHE_KEY = tokenId => `BLITZ_TOKEN_IMG_V2/${tokenId}`;
const IMAGE_PATHS = [
  { dir: 'MAINNET/', ext: 'png' },
  { dir: 'MAINNET/', ext: 'jpg' },
  { dir: '', ext: 'jpg' },
  { dir: '', ext: 'png' },
];
// How long to trust a "no image exists" result before re-checking the network.
const NEGATIVE_TTL = 7 * 24 * 60 * 60 * 1000; // 7 days
// Bounds batch lookups so a huge tokenId list (e.g. from a crafted token
// registry) can never exhaust sockets, memory, or disk: at most this many
// downloads run at once. Every id is still resolved, just in waves.
const CONCURRENCY_LIMIT = 10;
// One in-flight lookup per tokenId, so overlapping callers share a request
// instead of racing to download and write the same cache key twice.
const inFlight = new Map();

export function getCachedTokenImage(tokenId) {
  const existing = inFlight.get(tokenId);
  if (existing) return existing;

  const lookup = loadTokenImage(tokenId).finally(() =>
    inFlight.delete(tokenId),
  );
  inFlight.set(tokenId, lookup);
  return lookup;
}

async function loadTokenImage(tokenId) {
  try {
    const key = CACHE_KEY(tokenId);

    const cacheEntry = await getLocalStorageItem(key);
    const parsed = cacheEntry ? JSON.parse(cacheEntry) : null;

    if (parsed?.exists === true && parsed.localUri) {
      if (isWeb()) return parsed.localUri;
      const info = await getInfoAsync(parsed.localUri);
      console.log(info, 'image info');
      if (info.exists) return parsed.localUri;
    }

    if (
      parsed?.exists === false &&
      Date.now() - parsed.checkedAt < NEGATIVE_TTL
    ) {
      return null;
    }

    let hadError = false;
    for (const { dir, ext } of IMAGE_PATHS) {
      const url = `https://tokens.sparkscan.io/${dir}${tokenId}.${ext}`;
      try {
        const response = await fetch(url, { method: 'HEAD' });
        if (!response.ok) continue;

        if (isWeb()) {
          await setLocalStorageItem(
            key,
            JSON.stringify({
              localUri: url,
              exists: true,
              checkedAt: Date.now(),
            }),
          );
          return url;
        }

        const FILE_DIR = getFileDir();
        await makeDirectoryAsync(FILE_DIR, { intermediates: true });
        const localUri = `${FILE_DIR}${tokenId}.${ext}`;
        await downloadAsync(url, localUri);

        await setLocalStorageItem(
          key,
          JSON.stringify({ localUri, exists: true, checkedAt: Date.now() }),
        );
        return localUri;
      } catch (err) {
        console.log('Token image fetch error:', tokenId, err);
        hadError = true;
      }
    }

    // Only a clean "not found" on every path earns the negative TTL; a
    // network error must not suppress retries for days.
    if (hadError) return null;
    await setLocalStorageItem(
      key,
      JSON.stringify({ exists: false, checkedAt: Date.now() }),
    );
    return null;
  } catch (e) {
    console.log('Error caching token image', e);
    return null;
  }
}

export async function getCachedTokenImages(tokenIds) {
  const entries = [];
  for (let i = 0; i < tokenIds.length; i += CONCURRENCY_LIMIT) {
    const batch = tokenIds.slice(i, i + CONCURRENCY_LIMIT);
    const resolved = await Promise.all(
      batch.map(async tokenId => [tokenId, await getCachedTokenImage(tokenId)]),
    );
    entries.push(...resolved);
  }
  return Object.fromEntries(entries);
}
