// BTC <-> USDB swaps through (Orchestra). The backend uid is
// the MAIN account's contacts key, even when the active wallet is a
// sub-account, so auth is held here instead of being derived from the swap's
// mnemonic. Deposits and refunds go to the active wallet's own Spark address.
import { v4 as uuidv4 } from 'uuid';
import i18next from 'i18next';
import fetchBackend from '../../../db/handleBackend';
import { USDB_TOKEN_ID } from '../../constants';
import { getSparkIdentityPublicKey } from '../gift/deriveGiftWallet';
import { getSparkAddress, sendSparkPayment, sendSparkTokens } from '.';
import { waitForSwapCompletion } from './waitForSwapCompletion';
import { bulkUpdateSparkTransactions } from './transactions';

export const BTC_TO_USDB_ROUTE = 'spark:BTC->spark:USDB';
export const USDB_TO_BTC_ROUTE = 'spark:USDB->spark:BTC';

const CREATE_ATTEMPTS = 3;
const MIN_QUOTE_LIFETIME_MS = 15_000;
const PRICE_TOLERANCE = 0.99;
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
let swapMarketPrice = 0;
export const setSwapMarketPrice = priceAInB => {
  const price = Number(priceAInB);
  swapMarketPrice = Number.isFinite(price) && price > 0 ? price : 0;
};
export const getSwapMarketPrice = () => swapMarketPrice;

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
  } catch (err) {
    console.warn('Swap: failed to write deposit leg', err?.message);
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

/**
 * Quote, deposit and wait for one swap.
 * Never auto-retries the deposit send. Backend unreachability after the deposit
 * is `pending`, never a failure.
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
    waitMs = 90_000,
    pollMs = 3_000,
    retryDelayMs = 1_000,
  },
) => {
  const isUsdbSource = routeId === USDB_TO_BTC_ROUTE;
  if (!isUsdbSource && routeId !== BTC_TO_USDB_ROUTE) {
    return failure('unsupported_route');
  }
  const amountInStr = String(Math.round(Number(amountIn)));
  if (!/^[1-9]\d*$/.test(amountInStr)) return failure('invalid_amount');

  const addressResponse = await getSparkAddress(mnemonic);
  if (!addressResponse?.didWork || !addressResponse.response) {
    return failure('address_unavailable', { error: addressResponse?.error });
  }
  const sparkAddress = addressResponse.response;

  // 1. Quote. The same key on every retry: a timeout never creates a 2nd swap.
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
  if (swap === false || swap == null) {
    return failure('backend_unreachable');
  }
  if (swap.error) {
    return failure(swap.error.code || 'create_failed', {
      error: swap.error.message,
    });
  }

  // 2. Validate before any funds move.
  if (
    swap.status !== 'awaiting_deposit' ||
    !swap.swapId ||
    !swap.depositAddress ||
    String(swap.amountIn) !== amountInStr
  ) {
    return failure('invalid_quote', { swapId: swap.swapId });
  }
  if (!(Number(swap.expiresAt) >= Date.now() + MIN_QUOTE_LIFETIME_MS)) {
    return failure('quote_expired', { swapId: swap.swapId });
  }
  if (
    expectedOut != null &&
    Number(swap.estimatedOut) < Number(expectedOut) * PRICE_TOLERANCE
  ) {
    return failure('price_changed', { swapId: swap.swapId });
  }

  // 3. Deposit, exactly once.
  const send = isUsdbSource
    ? await sendSparkTokens({
        tokenIdentifier: USDB_TOKEN_ID,
        tokenAmount: Number(amountInStr),
        receiverSparkAddress: swap.depositAddress,
        mnemonic,
      })
    : await sendSparkPayment({
        receiverSparkAddress: swap.depositAddress,
        amountSats: Number(amountInStr),
        mnemonic,
      });
  if (!send?.didWork) {
    // 'failed' provably sent nothing. Anything else may have left the wallet;
    // the swap auto-detects a deposit, so report it as still processing.
    if (send?.outcome === 'failed') {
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

  // 4. Local row, then best-effort submit (deposits are auto-detected anyway).
  const accountId = (await getSparkIdentityPublicKey(mnemonic))?.publicKeyHex;
  await writeDepositLeg({
    accountId,
    sparkAddress,
    swap,
    depositTxId,
    isUsdbSource,
  });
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
      if (!current.destinationTxId) {
        return pendingResult(swap.swapId, { reason: 'destination_unknown' });
      }
      try {
        await waitForSwapCompletion(mnemonic, current.destinationTxId);
      } catch (err) {
        return pendingResult(swap.swapId, {
          reason: 'incoming_pending',
          error: err?.message,
        });
      }
      await completeDepositLeg({ accountId, depositTxId, swap: current });
      return {
        didWork: true,
        swap: current,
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
        swap: current,
      };
    }
  }
  return pendingResult(swap.swapId, { reason: 'timeout', depositTxId });
};
