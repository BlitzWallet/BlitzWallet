import { documentDirectory } from 'expo-file-system/legacy';
import { retrieveData } from '../secureStore';
import { NWC_SECURE_STORE_MNEMOINC } from '../../constants';
import {
  acquire,
  release,
  identityFor,
  peek,
  withTimeout,
} from '../spark/walletRuntime';
import { legacyTransfer } from '../spark/breezNormalize';
import {
  asSendResult,
  classifyBreezError,
  isMissingPaymentError,
} from '../spark/breezErrors';
import { decode as decodeBolt11 } from '../decodeBolt11';

// JS NWC fallback on the Breez runtime. Every call opens the NWC identity in
// SERVER mode (request + TTL release) unless the main app already holds
// it as the active client wallet, in which case that handle is reused. Storage
// is `breez-nwc/<identity>`, never the native handler's store (Android
// <filesDir>/SQLite/breez-0.28, iOS app-group nwc/breez-0.28) or the main `breez/` dir.
// Results keep the old Spark-SDK shapes so backgroundNofifications.js is
// unchanged.

// Truthy once initializeNWCWallet succeeded (the handler only tests presence).
export let nwcWallet = null;

const NWC_TTL_MS = 20000;
// How old the wallet state may be, per kind of request. Server mode never syncs
// by itself. A client polling for a payment needs near-live state; making an
// invoice reads none (NO_SYNC).
const SYNC_MIN_INTERVAL_MS = 15000;
const FRESH = { maxAgeMs: 2000 };
const NO_SYNC = { maxAgeMs: Infinity };
// The handler runs one request at a time, so an SDK call that never settles
// would block every later one.
const CALL_TIMEOUT_MS = 25000;
const SEND = { timeoutMs: 45000 }; // above completionTimeoutSecs
const DEFAULT_PAGE = 50;

let seedCache = null;
const lastSyncAt = new Map(); // identity -> ms of last successful sync

export function clearNwcWalletCache() {
  seedCache = null;
  nwcWallet = null;
  lastSyncAt.clear();
}

const nwcStorageDir = identity =>
  documentDirectory
    ? `${decodeURIComponent(
        documentDirectory.replace(/^file:\/\//, ''),
      )}breez-nwc/${identity}`
    : `blitz-breez-nwc/${identity}`;

async function getSeed() {
  if (seedCache) return seedCache;
  const seed = (await retrieveData(NWC_SECURE_STORE_MNEMOINC)).value;
  if (!seed) throw new Error('No seed created');
  seedCache = seed;
  return seed;
}

async function syncWallet(handle) {
  const startedAt = Math.floor(Date.now() / 1000);
  const synced = await handle.sync();
  if (synced.timedOut) throw new Error('Wallet sync timed out');
  if (synced.syncError) throw new Error('Wallet sync failed');
  if (!synced.error) return;
  // syncWallet also collects unilateral-exit backup data and throws when that
  // fails, after the wallet itself synced. Only the wallet sync matters here.
  const info = await handle.getInfo();
  if (info.lastSyncError || !(info.lastSyncedAt >= startedAt)) {
    throw new Error(synced.error.message || 'Wallet sync failed');
  }
}

async function withNwcWallet(
  fn,
  { maxAgeMs = SYNC_MIN_INTERVAL_MS, timeoutMs = CALL_TIMEOUT_MS } = {},
) {
  const mnemonic = await getSeed();
  const identity = await identityFor(mnemonic);

  const run = handle =>
    withTimeout(Promise.resolve(fn(handle)), timeoutMs, 'NWC wallet call');

  // Active account: the main client wallet is already live and synced.
  const live = peek(identity);
  if (live?.mode === 'client') return run(live);

  const handle = await acquire(mnemonic, {
    mode: 'server',
    storageDir: nwcStorageDir(identity),
  });
  try {
    if (
      maxAgeMs !== Infinity &&
      Date.now() - (lastSyncAt.get(identity) ?? -Infinity) > maxAgeMs
    ) {
      // A failed sync must not be served as a (stale) answer.
      await syncWallet(handle);
      lastSyncAt.set(identity, Date.now());
    }
    return await run(handle);
  } finally {
    release(handle, { ttlMs: NWC_TTL_MS });
  }
}

const errMsg = err => classifyBreezError(err).message;
const fieldsOf = method => method?.inner ?? method;

// Amountless invoices need an explicit amount; fixed ones must not get one.
const explicitAmount = (invoice, amount) => {
  try {
    // Not `.satoshis`: that is also null for a fixed sub-sat amount.
    if (decodeBolt11(invoice).millisatoshis != null) return undefined;
  } catch {}
  return amount ? Number(amount) : undefined;
};

const lightningTag = (invoice, name) => {
  try {
    return decodeBolt11(invoice).tags.find(t => t.tagName === name)?.data;
  } catch {
    return undefined;
  }
};

// Payment by Breez id, else by payment hash (stored as the invoice's id, or
// passed as fallback for pre-upgrade rows whose sparkID was an SSP UUID).
// sinceSecs: invoice creation time. Incoming invoices are looked up by payment
// hash, so scan every receive since then rather than a fixed recent page.
async function findPayment(h, id, sinceSecs, fallbackPaymentHash) {
  let p = null;
  try {
    p = await h.getPayment(id);
  } catch (e) {
    if (!isMissingPaymentError(e)) throw e;
  }
  const hash = /^[0-9a-f]{64}$/i.test(String(id))
    ? String(id)
    : /^[0-9a-f]{64}$/i.test(String(fallbackPaymentHash || ''))
    ? String(fallbackPaymentHash)
    : null;
  if (p || !hash) return p;
  const recent = await h.listPayments(
    sinceSecs != null
      ? { typeFilter: ['receive'], fromTimestamp: sinceSecs }
      : { limit: 200 },
  );
  return recent.find(x => x.details?.htlcDetails?.paymentHash === hash) || null;
}

const preimageOf = p =>
  p?.details?.htlcDetails?.preimage || p?.details?.preimage || '';

export const initializeNWCWallet = async () => {
  try {
    if (nwcWallet) return { isConnected: true };
    // Opens the wallet only; each request syncs as far as it needs.
    await withNwcWallet(h => h.getInfo(), NO_SYNC);
    console.log('Connected to nwc wallet');
    nwcWallet = { ready: true };
    return { isConnected: true };
  } catch (err) {
    console.log('Initialize spark wallet error nwc', err);
    nwcWallet = null;
    return { isConnected: false, error: errMsg(err) };
  }
};

// Breez has no read-only client: balance reads use the same server-mode open.
export const initializeNWCWalletViewer = initializeNWCWallet;

export const getNWCSparkViewerBalance = async () => {
  try {
    return await withNwcWallet(async h => ({
      balance: Number((await h.getInfo()).balanceSats),
    }));
  } catch (err) {
    console.log('Get spark viewer balance error', err);
    return 0;
  }
};

export const getNWCSparkIdentityPubKey = async () => {
  try {
    return await withNwcWallet(async h => (await h.getInfo()).identityPubkey);
  } catch (err) {
    console.log('Get spark balance error', err);
  }
};

export const getNWCSparkBalance = async () => {
  try {
    return await withNwcWallet(async h => (await h.getInfo()).balanceSats);
  } catch (err) {
    console.log('Get spark balance error', err);
    return 0;
  }
};

export const getNWCSparkAddress = async () => {
  try {
    const response = await withNwcWallet(
      async h => (await h.receive({ type: 'sparkAddress' })).request,
    );
    return { didWork: true, response };
  } catch (err) {
    console.log('Get spark address error', err);
    return { didWork: false, error: errMsg(err) };
  }
};

export const getNWCSparkLightningPaymentFeeEstimate = async (
  invoice,
  amountSat,
) => {
  try {
    const lowered = invoice.toLowerCase();
    const response = await withNwcWallet(async h => {
      const prep = await h.prepare(lowered, {
        amount: explicitAmount(lowered, amountSat),
      });
      return Number(fieldsOf(prep.paymentMethod).lightningFeeSats);
    });
    return { didWork: true, response };
  } catch (err) {
    console.log('Get lightning payment fee error', err);
    return { didWork: false, error: errMsg(err) };
  }
};

export const receiveNWCSparkLightningPayment = async ({
  amountSats,
  memo,
  expirySeconds = 60 * 60 * 12,
}) => {
  try {
    const response = await withNwcWallet(async h => {
      const { request } = await h.receive({
        type: 'bolt11Invoice',
        description: memo || '',
        amountSats,
        expirySecs: expirySeconds,
      });
      const paymentHash = lightningTag(request, 'payment_hash');
      const createdAt = Date.now();
      return {
        // The payment hash doubles as the lookup id (Breez has no SSP id).
        id: paymentHash,
        invoice: {
          encodedInvoice: request,
          paymentHash,
          createdAt: new Date(createdAt).toISOString(),
          expiresAt: new Date(createdAt + expirySeconds * 1000).toISOString(),
        },
      };
    }, NO_SYNC);
    return { didWork: true, response };
  } catch (err) {
    console.log('Receive lightning payment error', err);
    return { didWork: false, error: errMsg(err) };
  }
};

// No idempotency key on purpose: the handler's payment_hash claim is the guard
// (a fixed per-invoice key would replay an old failed payment).
export const sendNWCSparkLightningPayment = async ({ invoice, amountSats }) => {
  let sendStarted = false;
  try {
    const lowered = invoice.toLowerCase();
    const paymentResponse = await withNwcWallet(async h => {
      const prep = await h.prepare(lowered, {
        amount: explicitAmount(lowered, amountSats),
      });
      sendStarted = true;
      const payment = await h.send(prep, {
        bolt11: { preferSpark: false, completionTimeoutSecs: 20 },
      });
      return {
        id: payment.id,
        status: payment.status,
        paymentPreimage: preimageOf(payment),
        fee: { originalValue: Number(payment.fees), originalUnit: 'SATOSHI' },
      };
    }, SEND);
    return { didWork: true, paymentResponse };
  } catch (err) {
    console.log('Send lightning payment error', err);
    // A throw once sendPayment started may still have paid: report unknown so
    // the handler keeps the budget reservation and the pending marker.
    return {
      didWork: false,
      error: errMsg(err),
      outcome: sendStarted ? asSendResult(err).outcome : 'failed',
    };
  }
};

// What the Spark operators know about our payment of `invoice`: 'completed',
// 'failed', 'pending' or 'none' (never started). They see every NWC send, since
// those never use a direct Spark transfer. Throws when they cannot be asked.
export const getNWCSendOutcome = invoice =>
  withNwcWallet(h => h.lightningSendOutcome(invoice.toLowerCase()), NO_SYNC);

const paymentStatus = async (id, sinceSecs, fallbackPaymentHash) => {
  try {
    const paymentResponse = await withNwcWallet(async h => {
      const p = await findPayment(h, id, sinceSecs, fallbackPaymentHash);
      if (!p) throw new Error('Payment not found');
      return { id: p.id, status: p.status, paymentPreimage: preimageOf(p) };
    }, FRESH);
    return { didWork: true, paymentResponse };
  } catch (err) {
    console.log('Get lightning payment status error', err);
    return { didWork: false, error: errMsg(err) };
  }
};

export const NWCSparkLightningPaymentStatus = (id, fallbackPaymentHash) =>
  paymentStatus(id, undefined, fallbackPaymentHash);
// An unpaid incoming invoice has no SDK payment yet: report it as pending.
// createdAtMs: the stored invoice created_at; 60s slack for clock skew.
export const getNWCLightningReceiveRequest = async (
  id,
  createdAtMs,
  fallbackPaymentHash,
) => {
  const res = await paymentStatus(
    id,
    createdAtMs ? Math.floor(createdAtMs / 1000) - 60 : undefined,
    fallbackPaymentHash,
  );
  if (!res.didWork && res.error === 'Payment not found')
    return { didWork: true, paymentResponse: { status: 'pending' } };
  return res;
};

// Old SDK transfer shape; lightning payments also carry `userRequest`.
// Plain Spark transfers come back as type 'TRANSFER' and are dropped by the
// handler, so page counts keep their old meaning.
export const getNWCSparkTransactions = async (
  transferCount = DEFAULT_PAGE,
  offsetIndex = 0,
  { fresh = false } = {},
) => {
  const maxAge = fresh ? FRESH : undefined;
  try {
    return await withNwcWallet(async h => {
      const payments = await h.listPayments({
        offset: offsetIndex,
        limit: transferCount,
      });
      return {
        transfers: payments.map(p => {
          const t = legacyTransfer(p);
          if (p.method !== 'lightning') return t;
          const invoice = p.details?.invoice;
          const isSend = p.paymentType === 'send';
          return {
            ...t,
            expiryTime: p.status === 'completed' ? t.createdTime : undefined,
            userRequest: isSend
              ? {
                  typename: 'LightningSendRequest',
                  id: p.id,
                  encodedInvoice: invoice,
                  paymentPreimage: preimageOf(p),
                  fee: {
                    originalValue: Number(p.fees),
                    originalUnit: 'SATOSHI',
                  },
                }
              : {
                  typename: 'LightningReceiveRequest',
                  id: p.id,
                  invoice: { encodedInvoice: invoice },
                  paymentPreimage: preimageOf(p),
                },
          };
        }),
      };
    }, maxAge);
  } catch (err) {
    console.log('get spark transactions error', err);
  }
};

export const sendNWCSparkPayment = async (amount, address) => {
  try {
    const paymentResponse = await withNwcWallet(async h => {
      const prep = await h.prepare(address.toLowerCase(), { amount });
      return legacyTransfer(await h.send(prep, {}));
    });
    return { didWork: true, paymentResponse };
  } catch (err) {
    console.log('Send lightning payment error', err);
    return { didWork: false, error: errMsg(err) };
  }
};
