import { getAuth, getIdToken } from '@react-native-firebase/auth';

// The mobile→proxy base URL. Not secret: the proxy is a public HTTPS endpoint
// whose per-IP + per-uid rate limiters are the security control. Single source
// of truth for every proxy fetch (db/index.js and btcMapContext.js each used
// to duplicate this constant). A plain module constant (not app/constants) so
// lightweight consumers can load this module without pulling the
// constants→icons→assets graph.
export const BLITZ_PROXY_URL = 'https://proxy.blitz-wallet.com';

/**
 * fetch() against the Blitz proxy with the signed-in user's Firebase ID token
 * attached as a Bearer Authorization header — the proxy verifies the token and
 * applies its per-uid rate limits. `path` is appended to BLITZ_PROXY_URL
 * (leading slash included by the caller, e.g. '/btcmap/sync'); any other fetch
 * options (method, body, extra headers) pass through untouched. Rejects with
 * 'not_authenticated' when no user is signed in, and returns the raw Response
 * so each caller keeps its own status/json handling.
 */
export async function blitzProxyFetch(path, options = {}) {
  const { retry = !options.method || options.method === 'GET', ...rest } =
    options;
  const currentUser = getAuth().currentUser;
  if (!currentUser) throw new Error('not_authenticated');
  const token = await getIdToken(currentUser);
  const init = {
    ...rest,
    headers: {
      ...rest.headers,
      Authorization: `Bearer ${token}`,
    },
  };
  const url = `${BLITZ_PROXY_URL}${path}`;
  if (!retry) return fetch(url, init);
  return fetchWithRetry(url, init);
}

// Flaky networks (home routers silently dropping idle pooled connections, DNS
// hiccups, brief drops) make the first request hang or fail while a fresh one
// succeeds. Standard practice: short per-attempt timeout, retry transient
// failures with exponential backoff + full jitter, and only for requests that
// are safe to repeat (GET by default; POST callers opt in with retry: true).
// Worst case is bounded: 3 attempts x 15s + <1.5s backoff (< fetchBackend's 60s).
// ponytail: no shared retry budget; add a token bucket if retries ever
// amplify a server outage (AWS SDK / gRPC style).
const ATTEMPTS = 3;
const ATTEMPT_TIMEOUT_MS = 15000; // until response headers, not body download
const BASE_DELAY_MS = 500;

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function fetchWithRetry(url, init) {
  const outer = init.signal;
  for (let attempt = 1; ; attempt++) {
    if (outer?.aborted) throw new Error('Aborted');
    const controller = new AbortController();
    const onAbort = () => controller.abort();
    outer?.addEventListener?.('abort', onAbort);
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, ATTEMPT_TIMEOUT_MS);
    try {
      const res = await fetch(url, { ...init, signal: controller.signal });
      // 408 and 5xx (incl. Cloudflare 52x/530) are transient per AWS/Google
      // retry guidance. 429 is not retried: it's our own per-IP limiter.
      const transient = res.status === 408 || res.status >= 500;
      // Listener stays on the returned response so the caller can still abort
      // its body download.
      if (!transient || attempt >= ATTEMPTS) return res;
      outer?.removeEventListener?.('abort', onAbort);
    } catch (err) {
      outer?.removeEventListener?.('abort', onAbort);
      if (outer?.aborted || attempt >= ATTEMPTS) {
        throw timedOut ? new Error('Request timed out') : err;
      }
    } finally {
      clearTimeout(timer);
    }
    await sleep(Math.random() * BASE_DELAY_MS * 2 ** (attempt - 1));
  }
}
