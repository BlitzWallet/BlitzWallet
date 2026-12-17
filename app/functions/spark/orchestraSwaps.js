// BTC <-> USDB swaps through (Orchestra). The backend uid is
// the MAIN account's contacts key, even when the active wallet is a
// sub-account, so auth is held here instead of being derived from the swap's
// mnemonic. Deposits and refunds go to the active wallet's own Spark address.
import { v4 as uuidv4 } from 'uuid';
import i18next from 'i18next';
import fetchBackend from '../../../db/handleBackend';
import { USDB_TOKEN_ID } from '../../constants';
import { getSparkIdentityPublicKey } from '../gift/deriveGiftWallet';
import {
  checkSendIntentStatus,
  getSparkAddress,
  sendSparkPayment,
  sendSparkTokens,
} from '.';
import { waitForSwapCompletion } from './waitForSwapCompletion';
import {
  bulkUpdateSparkTransactions,
  getBulkSparkTransactions,
} from './transactions';
import { getLocalStorageItem, setLocalStorageItem } from '../localStorage';
import { sparkIdFor } from './paymentMapper';
import { RATE_MAX_INPUT_AGE_MS } from '../money';

export const BTC_TO_USDB_ROUTE = 'spark:BTC->spark:USDB';
export const USDB_TO_BTC_ROUTE = 'spark:USDB->spark:BTC';

const CREATE_ATTEMPTS = 3;
const MIN_QUOTE_LIFETIME_MS = 15_000;
const PRICE_TOLERANCE = 0.99;
// marketGuard (auto-convert, no reviewed estimate): the quote's guaranteed
// output must be at least 97% of the fresh market rate. Tunable: if Orchestra
// fees on small amounts exceed ~2%, auto-converts fail safe (funds stay BTC).
const MARKET_TOLERANCE_PCT = 97;
// Headroom when re-sizing a quote that can't cover `requiredOut`.
const RESIZE_PAD = 1.002;
// A re-size never deposits more than this multiple of the approved amount, so
// an anomalous quote (floor near 0) can't escalate the deposit to the balance.
const MAX_RESIZE = 1.03;
const TERMINAL_FAILURES = new Set(['refunded', 'failed', 'expired']);

// ── Auth + price (set by KeysContext / FlashnetProvider) ──────────────────────

let swapAuth = { contactsPrivateKey: '', publicKey: '' };
export const setSwapAuthKeys = ({ contactsPrivateKey, publicKey }) => {
  swapAuth = {
    contactsPrivateKey: contactsPrivateKey || '',
    publicKey: publicKey || '',
  };
};

// Micro-dollars per sat (same unit as the old pool's currentPriceAInB).
// `fetchedAt` is the rate's quote time: without it the rate is never used as
// a price reference (marketGuard).
let swapMarketPrice = 0;
let swapMarketPriceAt = 0;
export const setSwapMarketPrice = (priceAInB, fetchedAt) => {
  const price = Number(priceAInB);
  swapMarketPrice = Number.isFinite(price) && price > 0 ? price : 0;
  const at = Number(fetchedAt);
  swapMarketPriceAt = swapMarketPrice && at > 0 ? at : 0;
};
export const getSwapMarketPrice = () => swapMarketPrice;
const freshSwapMarketPrice = () =>
  swapMarketPrice &&
  swapMarketPriceAt &&
  Date.now() - swapMarketPriceAt <= RATE_MAX_INPUT_AGE_MS
    ? swapMarketPrice
    : 0;

// Mainnet Spark address (same shape the backend enforces). Every deposit the
// device sends goes to an address the backend supplied, so check its form.
const SPARK_ADDR_RE = /^(spark1|sp1)[02-9ac-hj-np-z]{20,}$/;
export const isSparkDepositAddress = address =>
  typeof address === 'string' && SPARK_ADDR_RE.test(address);

// ── Backend callables ─────────────────────────────────────────────────────────

// fetchBackend resolves to the decrypted result, or false on transport failure.
// In-band failures arrive as { error: { code, message, retryable? } }.
const call = async (method, payload) => {
  const { contactsPrivateKey, publicKey } = swapAuth;
  if (!contactsPrivateKey || !publicKey) {
    return {
      error: { code: 'not_authenticated', message: 'Swap auth not ready' },
    };
  }
  return fetchBackend(method, payload, contactsPrivateKey, publicKey);
};

export const getSwapRoutes = () => call('getSwapRoutes', {});
export const estimateSwap = params => call('estimateSwap', params);
export const createSwap = params => call('createSwap', params);
export const submitSwapDeposit = params => call('submitSwapDeposit', params);
export const getSwap = params => call('getSwap', params);

const sleep = ms => new Promise(res => setTimeout(res, ms));

const isValidSwap = swap => !!swap && !swap.error && !!swap.swapId;

const failure = (reason, extra = {}) => ({
  didWork: false,
  error: extra.error || reason,
  reason,
  fundsMoved: false,
  ...extra,
});

// The deposit left (or may have left) the wallet but the swap isn't confirmed:
// never a failure, funds are safe with the swap service.
const pendingResult = (swapId, extra = {}) => ({
  didWork: false,
  pending: true,
  fundsMoved: true,
  swapId,
  ...extra,
});

// Pending deposit leg, keyed by the deposit tx id. isFlashnetStablecoin makes
// only the status poller (restore.js) able to complete it.
const writeDepositLeg = async ({
  accountId,
  sparkAddress,
  swap,
  depositTxId,
  isUsdbSource,
}) => {
  try {
    if (!accountId || !depositTxId) return;
    const now = Date.now();
    const swapDirection = i18next.t(
      isUsdbSource
        ? 'screens.inAccount.swapsPage.swapDirection_usdbtc'
        : 'screens.inAccount.swapsPage.swapDirection_btcusd',
    );
    await bulkUpdateSparkTransactions(
      [
        {
          id: depositTxId,
          paymentStatus: 'pending',
          paymentType: 'spark',
          accountId,
          details: {
            fee: 0,
            totalFee: 0,
            supportFee: 0,
            amount: Number(swap.amountIn),
            description: i18next.t(
              'screens.inAccount.swapsPage.paymentDescription_outgoing',
              { swapDirection },
            ),
            address: swap.depositAddress,
            sourceSparkAddress: sparkAddress,
            time: now,
            createdAt: now,
            direction: 'OUTGOING',
            isLRC20Payment: isUsdbSource,
            LRC20Token: isUsdbSource ? USDB_TOKEN_ID : '',
            showSwapLabel: true,
            isFlashnetStablecoin: true,
            swapId: swap.swapId,
            routeId: swap.routeId,
            // Field names the tx details sheet reads for isFlashnetStablecoin.
            quoteId: swap.swapId,
            destinationAddress: swap.recipientAddress ?? sparkAddress,
            destinationAsset: isUsdbSource ? 'BTC' : 'USDB',
            destinationChain: 'spark',
          },
        },
      ],
      'fullUpdate',
    );
    return true;
  } catch (err) {
    console.warn('Swap: failed to write deposit leg', err?.message);
    return false;
  }
};

// Completes the deposit row. runcount is what lets the write through the
// "stablecoin rows are completed by the poller only" guard in transactions.js.
const completeDepositLeg = async ({ accountId, depositTxId, swap }) => {
  try {
    if (!accountId || !depositTxId) return;
    await bulkUpdateSparkTransactions(
      [
        {
          id: depositTxId,
          paymentStatus: 'completed',
          paymentType: 'spark',
          accountId,
          updateOnly: true,
          details: {
            runcount: 1,
            lastRunTimestamp: Date.now(),
            orchestraCompleted: true,
            swapAmountOut: swap.amountOut ?? null,
            swapFee: swap.fee?.amount ?? null,
            swapFeeAsset: swap.fee?.asset ?? null,
            destinationTxId: swap.destinationTxId ?? null,
          },
        },
      ],
      'fullUpdate',
    );
  } catch (err) {
    console.warn('Swap: failed to complete deposit leg', err?.message);
  }
};

// Deposits not yet backed by a swap row. Recorded BEFORE every deposit send
// and removed once the row is written (or the send provably failed), so a
// crash or unknown send outcome between the send and the row still leaves
// recovery evidence. resolveUnknownSwapDeposits() writes the row once the
// send intent resolves.
const UNKNOWN_DEPOSITS_KEY = 'unknownSwapDeposits';
const UNKNOWN_DEPOSIT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

const readUnknownDeposits = async () => {
  try {
    return JSON.parse(
      (await getLocalStorageItem(UNKNOWN_DEPOSITS_KEY)) || '{}',
    );
  } catch {
    return {};
  }
};

// Throws when it can't persist: the caller must then not send.
const rememberUnknownDeposit = async entry => {
  const all = await readUnknownDeposits();
  all[entry.intentId] = entry;
  await setLocalStorageItem(UNKNOWN_DEPOSITS_KEY, JSON.stringify(all));
};

const forgetUnknownDeposit = async intentId => {
  try {
    const all = await readUnknownDeposits();
    if (!(intentId in all)) return;
    delete all[intentId];
    await setLocalStorageItem(UNKNOWN_DEPOSITS_KEY, JSON.stringify(all));
  } catch (err) {
    console.warn('Swap: failed to forget deposit entry', err?.message);
  }
};

/**
 * Writes the swap row for deposits whose send outcome was unknown, once the
 * send intent resolves (the status poller then tracks the swap). Never sends.
 * @param {string} accountId - only this wallet's entries are resolved
 */
export const resolveUnknownSwapDeposits = async accountId => {
  const all = await readUnknownDeposits();
  let changed = false;
  for (const [intentId, e] of Object.entries(all)) {
    if (e.accountId !== accountId) continue;
    const { status, payment } = await checkSendIntentStatus({ intentId });
    if (payment?.id && status !== 'failed') {
      // Never rewrite a row runSwap (or the poller) already has: it may be
      // further along than 'pending'.
      const existing = await getBulkSparkTransactions([payment.id], accountId);
      if (!existing?.has?.(payment.id)) {
        const wrote = await writeDepositLeg({ ...e, depositTxId: payment.id });
        if (!wrote) continue; // keep the entry, try again next pass
      }
    } else if (
      status !== 'failed' &&
      Date.now() - (e.createdAt || 0) < UNKNOWN_DEPOSIT_MAX_AGE_MS
    ) {
      continue; // still unknown: keep checking
    }
    delete all[intentId];
    changed = true;
  }
  if (changed) {
    await setLocalStorageItem(UNKNOWN_DEPOSITS_KEY, JSON.stringify(all));
  }
};

const quoteSwap = async ({
  routeId,
  amountInStr,
  sparkAddress,
  retryDelayMs,
}) => {
  // The same key on every retry: a timeout never creates a 2nd swap.
  const idempotencyKey = uuidv4();
  let swap = false;
  for (let attempt = 0; attempt < CREATE_ATTEMPTS; attempt++) {
    swap = await createSwap({
      idempotencyKey,
      routeId,
      amountIn: amountInStr,
      recipientAddress: sparkAddress,
      refundAddress: sparkAddress,
    });
    const retryable = swap === false || !!swap?.error?.retryable;
    if (!retryable) break;
    if (attempt < CREATE_ATTEMPTS - 1)
      await sleep(retryDelayMs * (attempt + 1));
  }
  if (swap === false || swap == null) return failure('backend_unreachable');
  if (swap.error) {
    return failure(swap.error.code || 'create_failed', {
      error: swap.error.message,
    });
  }
  if (
    swap.status !== 'awaiting_deposit' ||
    !swap.swapId ||
    !isSparkDepositAddress(swap.depositAddress) ||
    String(swap.amountIn) !== amountInStr
  ) {
    return failure('invalid_quote', { swapId: swap.swapId });
  }
  if (!(Number(swap.expiresAt) >= Date.now() + MIN_QUOTE_LIFETIME_MS)) {
    return failure('quote_expired', { swapId: swap.swapId });
  }
  return { didWork: true, swap };
};

// The least a quote guarantees to deliver (falls back to the estimate).
const quoteFloor = swap => Number(swap.minAmountOut ?? swap.estimatedOut);

/**
 * Quote, deposit and wait for one swap.
 * Never auto-retries the deposit send. Backend unreachability after the deposit
 * is `pending`, never a failure.
 * `requiredOut`: the output the caller must deliver onward (swap-then-pay). A
 * quote whose guaranteed minimum misses it is re-sized once (up to
 * 3% more and `maxAmountIn`); if it still misses, nothing is sent (`price_changed`).
 * `onQuote(swap)` runs before the deposit; if it throws, nothing is sent.
 * `onDeposit(depositTxId)` runs once the deposit left (best-effort).
 * @returns {Promise<
 *  {didWork:true, swap:object, swapId:string, depositTxId:string} |
 *  {didWork:false, pending:true, fundsMoved:true, swapId:string} |
 *  {didWork:false, fundsMoved:boolean, reason:string, error:string}>}
 */
export const runSwap = async (
  mnemonic,
  {
    routeId,
    amountIn,
    expectedOut,
    requiredOut,
    maxAmountIn,
    marketGuard = false,
    onQuote,
    onDeposit,
    waitMs = 90_000,
    pollMs = 4_000,
    retryDelayMs = 1_000,
  },
) => {
  const isUsdbSource = routeId === USDB_TO_BTC_ROUTE;
  if (!isUsdbSource && routeId !== BTC_TO_USDB_ROUTE) {
    return failure('unsupported_route');
  }
  let amountInStr = String(Math.round(Number(amountIn)));
  if (!/^[1-9]\d*$/.test(amountInStr)) return failure('invalid_amount');

  const addressResponse = await getSparkAddress(mnemonic);
  if (!addressResponse?.didWork || !addressResponse.response) {
    return failure('address_unavailable', { error: addressResponse?.error });
  }
  const sparkAddress = addressResponse.response;

  // 1. Quote (validated before any funds move).
  let quoted = await quoteSwap({
    routeId,
    amountInStr,
    sparkAddress,
    retryDelayMs,
  });
  if (!quoted.didWork) return quoted;
  let swap = quoted.swap;

  // 2. Price checks.
  if (
    expectedOut != null &&
    Number(swap.estimatedOut) < Number(expectedOut) * PRICE_TOLERANCE
  ) {
    return failure('price_changed', { swapId: swap.swapId });
  }
  const need = Number(requiredOut);
  if (requiredOut != null && quoteFloor(swap) < need) {
    // Re-size from the live quote; the unfunded first quote just expires.
    const resized = Math.min(
      Math.ceil(
        (Number(amountInStr) * need * RESIZE_PAD) /
          Math.max(quoteFloor(swap), 1),
      ),
      Math.floor(Number(amountInStr) * MAX_RESIZE),
      maxAmountIn != null ? Math.floor(Number(maxAmountIn)) : Infinity,
    );
    if (resized > Number(amountInStr)) {
      amountInStr = String(resized);
      quoted = await quoteSwap({
        routeId,
        amountInStr,
        sparkAddress,
        retryDelayMs,
      });
      if (!quoted.didWork) return quoted;
      swap = quoted.swap;
    }
    if (quoteFloor(swap) < need) {
      return failure('price_changed', { swapId: swap.swapId });
    }
  }
  if (marketGuard) {
    const price = freshSwapMarketPrice();
    if (!price) return failure('price_unavailable', { swapId: swap.swapId });
    // BTC->USDB: sats x micros/sat; USDB->BTC: micros / (micros/sat). Floored.
    const amount = Number(amountInStr);
    const floor = Math.floor(
      isUsdbSource
        ? (amount * MARKET_TOLERANCE_PCT) / (price * 100)
        : (amount * price * MARKET_TOLERANCE_PCT) / 100,
    );
    if (quoteFloor(swap) < floor) {
      return failure('price_changed', { swapId: swap.swapId });
    }
  }

  // Resolved before any funds move: nothing after the send may throw.
  const accountId = (await getSparkIdentityPublicKey(mnemonic))?.publicKeyHex;
  if (!accountId) return failure('address_unavailable');
  const depositIntentId = uuidv4();

  if (onQuote) {
    try {
      await onQuote(swap, { depositIntentId });
    } catch (err) {
      return failure('persist_failed', { error: err?.message });
    }
  }

  // Recovery evidence first: if this can't be saved, nothing is sent.
  try {
    await rememberUnknownDeposit({
      intentId: depositIntentId,
      accountId,
      sparkAddress,
      swap,
      isUsdbSource,
      createdAt: Date.now(),
    });
  } catch (err) {
    return failure('persist_failed', { error: err?.message });
  }

  // 3. Deposit, exactly once (the fixed intent id makes a replay a no-op).
  const send = isUsdbSource
    ? await sendSparkTokens({
        tokenIdentifier: USDB_TOKEN_ID,
        tokenAmount: Number(amountInStr),
        receiverSparkAddress: swap.depositAddress,
        mnemonic,
        intentId: depositIntentId,
      })
    : await sendSparkPayment({
        receiverSparkAddress: swap.depositAddress,
        amountSats: Number(amountInStr),
        mnemonic,
        intentId: depositIntentId,
      });
  if (!send?.didWork) {
    // 'failed' provably sent nothing. Anything else may have left the wallet;
    // the swap auto-detects a deposit, so report it as still processing (the
    // recorded entry lets resolveUnknownSwapDeposits write its row later).
    if (send?.outcome === 'failed') {
      await forgetUnknownDeposit(depositIntentId);
      return failure('deposit_failed', {
        error: send.error,
        swapId: swap.swapId,
      });
    }
    return pendingResult(swap.swapId, {
      reason: 'deposit_unknown',
      error: send?.error,
      outcome: send?.outcome || 'unknown',
    });
  }
  const depositTxId = isUsdbSource
    ? send.response
    : send.response?.id ?? send.payment?.id;
  const depositedAt = Date.now();

  // 4. Local row, then best-effort submit (deposits are auto-detected anyway).
  const wroteLeg = await writeDepositLeg({
    accountId,
    sparkAddress,
    swap,
    depositTxId,
    isUsdbSource,
  });
  // Row written: the recovery entry has served its purpose.
  if (wroteLeg) await forgetUnknownDeposit(depositIntentId);
  if (onDeposit) {
    await Promise.resolve()
      .then(() => onDeposit(depositTxId))
      .catch(err => console.warn('Swap: onDeposit failed', err?.message));
  }
  Promise.resolve(
    submitSwapDeposit({
      swapId: swap.swapId,
      depositTxId,
      sourceAddress: sparkAddress,
    }),
  ).catch(() => {});

  // 5. Poll.
  const deadline = Date.now() + waitMs;
  while (Date.now() < deadline) {
    await sleep(pollMs);
    let current;
    try {
      current = await getSwap({ swapId: swap.swapId });
    } catch {
      current = false;
    }
    if (!isValidSwap(current)) continue; // unreachable or in-band error: keep waiting

    if (current.status === 'completed') {
      // Orchestra documents the payout id only for BTC; without one the
      // payout is matched by amount.
      if (!current.destinationTxId && !current.amountOut) {
        return pendingResult(swap.swapId, { reason: 'destination_unknown' });
      }
      let payout;
      try {
        payout = await waitForSwapCompletion(
          mnemonic,
          current.destinationTxId || '',
          {
            amount: current.amountOut,
            since: depositedAt,
            token: !isUsdbSource,
          },
        );
      } catch (err) {
        return pendingResult(swap.swapId, {
          reason: 'incoming_pending',
          error: err?.message,
        });
      }
      // getSwap carries only the order's live fields: keep the quote's
      // amountIn/estimatedOut/depositAddress (and its fee until the order's).
      // The payout's id is the one ingest keys its row by (sparkIdFor: the
      // bare tx hash for token payments, whose Breez id is hash:vout), so the
      // swap's own row merges with the ingested one instead of duplicating it.
      const done = {
        ...swap,
        ...current,
        destinationTxId:
          (payout && sparkIdFor(payout)) || current.destinationTxId,
        fee: current.fee ?? swap.fee,
      };
      await completeDepositLeg({ accountId, depositTxId, swap: done });
      return {
        didWork: true,
        swap: done,
        swapId: swap.swapId,
        depositTxId,
      };
    }
    if (TERMINAL_FAILURES.has(current.status)) {
      return {
        didWork: false,
        fundsMoved: true,
        reason: current.status,
        error: current.errorCode || current.status,
        swapId: swap.swapId,
        depositTxId,
        swap: { ...swap, ...current, fee: current.fee ?? swap.fee },
      };
    }
  }
  return pendingResult(swap.swapId, { reason: 'timeout', depositTxId });
};
