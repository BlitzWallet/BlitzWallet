import { getFunctions, httpsCallable } from '@react-native-firebase/functions';
import { blitzProxyFetch } from '../app/functions/blitzProxyFetch';
import {
  decryptMessage,
  encriptMessage,
} from '../app/functions/messaging/encodingAndDecodingMessages';

const TIMEOUT_MS = 60000;
const FIREBASE_FALLBACK = new Set(['customToken']);
const FALLBACK_PROXY_TIMEOUT_MS = 15000;
// Read-only methods, safe to resend if the first attempt is lost in transit.
// Anything that creates/moves/deletes stays single-shot (no idempotency keys).
const RETRY_SAFE = new Set([
  'bitcoinPriceData',
  'serverTime',
  'getTotalUserCount',
  'checkFlashnetStablecoinStatus',
]);
// customToken is left out: its Firebase fallback is its retry, and a second
// proxy attempt wouldn't fit inside FALLBACK_PROXY_TIMEOUT_MS.

export default async function fetchBackend(
  method,
  data,
  privateKey,
  publicKey,
) {
  try {
    const em = encodeRequest(privateKey, data);
    if (!em) throw new Error('Unable to encode request');

    const hasFallback = FIREBASE_FALLBACK.has(method);
    let responseEm;
    try {
      responseEm = await withTimeout(
        signal => callProxy(method, em, publicKey, signal),
        hasFallback ? FALLBACK_PROXY_TIMEOUT_MS : TIMEOUT_MS,
      );
    } catch (err) {
      if (!hasFallback || !err?.proxyUnavailable) throw err;
      console.log('proxy unavailable, falling back to Firebase', method);
      responseEm = await withTimeout(async () => {
        const response = await httpsCallable(
          getFunctions(),
          method,
        )({
          em,
          publicKey,
        });
        return response.data;
      }, TIMEOUT_MS);
    }
    return decodeRequest(privateKey, responseEm);
  } catch (err) {
    console.log('backend fetch wrapper error', method, err?.message);
    return false;
  }
}

const unavailable = message =>
  Object.assign(new Error(message), { proxyUnavailable: true });

async function callProxy(method, em, publicKey, signal) {
  let response;
  try {
    response = await blitzProxyFetch(`/app/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ em, publicKey }),
      signal,
      retry: RETRY_SAFE.has(method),
    });
  } catch (err) {
    // No signed-in user is a client problem; anything else is transport.
    if (err?.message === 'not_authenticated') throw err;
    throw unavailable(`proxy unreachable: ${err?.message}`);
  }
  if (!response.ok) {
    const message = `backend ${method} failed: ${response.status}`;
    // 4xx (incl. 429 per-IP limit) never falls back: routing around the
    // proxy's limits would defeat them.
    throw response.status >= 500 ? unavailable(message) : new Error(message);
  }
  const body = await response.json();
  return body?.em;
}

async function withTimeout(run, ms) {
  const controller = new AbortController();
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(unavailable(`Request timed out after ${ms / 1000} seconds`));
    }, ms);
  });
  const work = run(controller.signal);
  work.catch(() => {}); // the loser of the race must not go unhandled
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
function encodeRequest(privateKey, data) {
  try {
    const encription = encriptMessage(
      privateKey,
      process.env.BACKEND_PUB_KEY,
      JSON.stringify(data),
    );

    return encription;
  } catch (err) {
    console.log('backend fetch wrapper error', err);
    return false;
  }
}
function decodeRequest(privateKey, data) {
  try {
    const message = decryptMessage(
      privateKey,
      process.env.BACKEND_PUB_KEY,
      data,
    );
    const parsedMessage = JSON.parse(message);

    return parsedMessage;
  } catch (err) {
    console.log('backend fetch wrapper error', err);
    return false;
  }
}
