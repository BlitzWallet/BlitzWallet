import { satsToDollars } from './flashnet';
import { getDollarBalanceToken } from './balanceStore';
import { dollarsToMicros } from './swapAmountUtils';
import { checkSendIntentStatus, sendSparkTokens } from '.';
import { USDB_TOKEN_ID } from '../../constants';
import {
  bulkUpdateSparkTransactions,
  runSerializedSparkDbWrite,
} from './transactions';
import { linkTxs } from './handleFlashnetTransferIds';
import { getSwapMarketPrice, isSparkDepositAddress } from './orchestraSwaps';
import fetchBackend from '../../../db/handleBackend';
import { getPublicKey } from 'nostr-tools';
import { privateKeyFromSeedWords } from '../nostrCompatability';
import {
  getEligiblePayments,
  claimIntents,
  resolveIntents,
  releaseIntents,
  getUnresolvedDeposits,
} from './spendAndReplaceStorage';

const MIN_SWAP_MICRODOLLARS = 1_000_000; // $1.00

// Transient/network failures are safe to retry only when nothing was sent: the
// quote step moves no funds; for the USDB deposit the send's `outcome` decides
// that, never this text. Match on the message since the Spark SDK and fetch
// layer surface errors as plain strings.
const NETWORK_ERROR_PATTERNS = [
  'network',
  'timed out',
  'timeout',
  'connection',
  'econn',
  'socket',
  'fetch',
  'offline',
  'unreachable',
  'temporarily unavailable',
];

const isRetryableError = errLike => {
  const msg = (
    typeof errLike === 'string' ? errLike : errLike?.message || ''
  ).toLowerCase();
  return NETWORK_ERROR_PATTERNS.some(p => msg.includes(p));
};

// Writes the outgoing USDB deposit leg for a submitted USD→BTC replacement so it
// renders like a swap and so the resume re-check (restore.js
// checkFlashnetStablecoinStatusLogic) can finalize it. Keyed by the real
// deposit sparkTxHash and marked isFlashnetStablecoin. The incoming BTC arrives
// at the user's Spark address and is recorded by normal Spark sync.
// Best-effort: never throws (the order is already submitted to the backend).
const writeReplacementLeg = async ({
  accountId,
  sparkAddress,
  t,
  quote,
  sparkTxHash,
  amountInMicro,
  time = Date.now(),
}) => {
  try {
    if (!accountId || !sparkAddress || !t || !sparkTxHash) return;

    const outgoingLeg = {
      id: sparkTxHash,
      paymentStatus: 'pending',
      paymentType: 'spark',
      accountId,
      details: {
        fee: 0,
        totalFee: 0,
        supportFee: 0,
        amount: amountInMicro,
        description: t('screens.inAccount.sendAndReplace.fundingDescription'),
        address: quote.depositAddress,
        sourceSparkAddress: sparkAddress,
        time,
        createdAt: time,
        direction: 'OUTGOING',
        isLRC20Payment: true,
        LRC20Token: USDB_TOKEN_ID,
        showSwapLabel: true,
        isFlashnetStablecoin: true,
        quoteId: quote.quoteId,
        destinationAddress: sparkAddress,
        destinationChain: 'spark',
        destinationAsset: 'BTC',
        sarFundingTx: true,
      },
    };

    await bulkUpdateSparkTransactions([outgoingLeg], 'fullUpdate');
    // One row per action: the deposit is the lead; the incoming BTC that
    // correlation later finds becomes its step.
    await linkTxs({ groupId: sparkTxHash, kind: 'sar', lead: sparkTxHash });
  } catch (err) {
    console.warn('SpendAndReplace: failed to write replacement leg:', err);
  }
};

// Submits a single USD→BTC replacement swap covering the combined spent sats
// through the Flashnet orchestration backend (quote → send USDB → submit). Once
// submitted, the backend completes the swap server-side even if the app closes.
// The market rate is read only for its USDB↔BTC price (to size the USDB input); the
// long-running swap itself runs on the backend.
// Returns one of:
//   { status: 'skipped', reason }   — combined < $1 (terminal)
//   { status: 'completed', swapRequestId, amountSwappedMicro } — order placed
//   { status: 'retry', reason }     — transient/network failure or no price yet,
//                                     before any funds moved; the caller
//                                     releases the claim
//   { status: 'failed', reason }    — backend rejection / non-retryable (terminal)
//   { status: 'unknown', reason }   — the deposit may have left; the caller
//                                     keeps the claim and never sends again
// `onQuote(quote)` runs before the deposit; if it throws, nothing is sent.
// Never throws for these expected outcomes; an unexpected throw is classified by
// the caller.
export const runSpendAndReplace = async ({
  paymentAmountsSats,
  mnemonic,
  accountId,
  sparkAddress,
  t,
  poolInfoRef,
  onQuote,
  isSameActiveAccount = () => true,
}) => {
  if (!isSameActiveAccount()) {
    return { status: 'retry', reason: 'account_changed_before_send' };
  }

  // The live swap price first: callers may hold a poolInfo captured before the
  // price loaded. Without any price we can't size the USDB input yet: retry.
  const currentPriceAInB =
    getSwapMarketPrice() || poolInfoRef?.currentPriceAInB;
  if (!currentPriceAInB) {
    return { status: 'retry', reason: 'no_price' };
  }
  const dollarBalanceMicro = getDollarBalanceToken();
  const totalSats = paymentAmountsSats.reduce((a, b) => a + b, 0);
  const totalUSDNeededMicro = dollarsToMicros(
    satsToDollars(totalSats * 1.0125, currentPriceAInB),
  );
  // Cap at available balance: 'completed' means an order was submitted, not that
  // the full BTC amount was replaced.
  const swapMicro = Math.min(totalUSDNeededMicro, dollarBalanceMicro);

  if (swapMicro < MIN_SWAP_MICRODOLLARS) {
    return { status: 'skipped', reason: 'amount_too_small' };
  }

  const amountIn = Math.round(swapMicro);
  const privateKey = await privateKeyFromSeedWords(mnemonic);
  const publicKey = getPublicKey(privateKey);
  if (!isSameActiveAccount()) {
    return { status: 'retry', reason: 'account_changed_before_send' };
  }

  const quote = await fetchBackend(
    'createSpendAndReplaceQuote',
    {
      amountTokenMicro: amountIn,
      recipientAddress: sparkAddress,
      refundAddress: sparkAddress,
    },
    privateKey,
    publicKey,
  );
  if (!isSameActiveAccount()) {
    return { status: 'retry', reason: 'account_changed_before_send' };
  }

  // fetchBackend returns false on a transport/network/timeout failure (it never
  // throws). No funds have moved, so this is safe to retry.
  if (quote === false) {
    return { status: 'retry', reason: 'quote_network_error' };
  }
  // A truthy-but-malformed response or an explicit backend error is a logical
  // rejection — terminal, not retryable.
  if (!quote.quoteId || !quote.depositAddress || quote.error) {
    return {
      status: 'failed',
      reason: quote.error?.message || 'invalid_quote',
    };
  }
  // The quote is exact-in: never send more than was asked for, and only to a
  // Spark address. Nothing has moved yet.
  if (
    Number(quote.amountIn) !== amountIn ||
    !isSparkDepositAddress(quote.depositAddress)
  ) {
    return { status: 'failed', reason: 'invalid_quote' };
  }

  await onQuote?.(quote);
  if (!isSameActiveAccount()) {
    return { status: 'retry', reason: 'account_changed_before_send' };
  }

  const tokenPayment = await sendSparkTokens({
    tokenIdentifier: USDB_TOKEN_ID,
    tokenAmount: Number(quote.amountIn),
    receiverSparkAddress: quote.depositAddress,
    mnemonic,
    intentId: quote.quoteId, // one quote can fund one deposit only
  });

  if (!tokenPayment.didWork) {
    // Only 'failed' proves the deposit never left the wallet. A lost reply is
    // not a failure: sending again would buy the same Bitcoin twice.
    if (tokenPayment.outcome !== 'failed') {
      return { status: 'unknown', reason: tokenPayment.error };
    }
    // Retry only transient/network failures; everything else is terminal.
    return isRetryableError(tokenPayment.error)
      ? { status: 'retry', reason: 'token_send_network_error' }
      : { status: 'failed', reason: tokenPayment.error || 'token_send_failed' };
  }

  const sparkTxHash = tokenPayment.response;
  // Fire-and-forget: this only speeds the swap up. The backend completes (or
  // refunds) the deposit server-side even if this call never lands, so we don't
  // await it or fail on it.
  fetchBackend(
    'submitFlashnetStablecoinOrder',
    {
      quoteId: quote.quoteId,
      sparkTxHash,
      sourceSparkAddress: sparkAddress,
    },
    privateKey,
    publicKey,
  );

  // The deposit is in motion from here — the backend finishes it server-side.
  // Label the deposit leg so it shows as a swap and the resume poll finalizes it.
  await writeReplacementLeg({
    accountId,
    sparkAddress,
    t,
    quote,
    sparkTxHash,
    amountInMicro: Number(quote.amountIn),
  });

  return {
    status: 'completed',
    swapRequestId: quote.quoteId,
    amountSwappedMicro: Number(quote.amountIn),
  };
};

// Looks up deposits whose outcome was unknown. One that left is finished like a
// normal one; one that never did is closed. Never sends: a missed replacement is
// better than a second purchase.
const resolveUnknownDeposits = async ({
  db,
  accountId,
  sparkAddress,
  t,
  isSameActiveAccount,
}) => {
  const rows = await getUnresolvedDeposits(db, accountId);
  for (const quoteId of new Set(rows.map(r => r.quote_id))) {
    if (!isSameActiveAccount()) return;
    const { status, payment } = await checkSendIntentStatus({
      intentId: quoteId,
    });
    const batch = rows.filter(r => r.quote_id === quoteId);
    const ids = batch.map(r => r.payment_id);

    if (status === 'failed') {
      await runSerializedSparkDbWrite(() =>
        resolveIntents(db, accountId, ids, { status: 'failed' }),
      );
    } else if (payment?.id) {
      const amountInMicro = Number(batch[0].amount_micro);
      // The backend finds the deposit on its own; this row lets the status
      // poll track it.
      await writeReplacementLeg({
        accountId,
        sparkAddress,
        t,
        quote: { quoteId },
        sparkTxHash: payment.details?.txHash ?? payment.id,
        amountInMicro,
        time: payment.timestamp * 1000,
      });
      await runSerializedSparkDbWrite(() =>
        resolveIntents(db, accountId, ids, {
          status: 'completed',
          swapRequestId: quoteId,
          amountSwappedMicro: amountInMicro,
        }),
      );
    }
    // else still unknown: keep the claim, look again next pass
  }
};

// Plain async orchestrator (no React). Discovers eligible payments, claims them,
// runs one batched swap, and resolves the claimed intents to a terminal state.
// Returns { processed } so the caller's drain loop can decide whether to rerun.
export const processSpendAndReplaceIntents = async ({
  db,
  accountId,
  mnemonic,
  sparkAddress,
  t,
  poolInfoRef,
  isSameActiveAccount = () => true,
}) => {
  if (!isSameActiveAccount()) return { processed: 0 };

  await resolveUnknownDeposits({
    db,
    accountId,
    sparkAddress,
    t,
    isSameActiveAccount,
  }).catch(err =>
    console.warn('SpendAndReplace: deposit lookup failed:', err?.message),
  );
  if (!isSameActiveAccount()) return { processed: 0 };

  const rows = await getEligiblePayments(db, accountId);
  if (!rows.length) return { processed: 0 };
  if (!isSameActiveAccount()) return { processed: 0 };

  const claimed = await runSerializedSparkDbWrite(() =>
    claimIntents(db, accountId, rows),
  );
  if (!claimed.length) return { processed: 0 };

  const ids = claimed.map(r => r.payment_id);
  if (!isSameActiveAccount()) {
    await runSerializedSparkDbWrite(() => releaseIntents(db, accountId, ids));
    return { processed: 0 };
  }

  let result;
  try {
    result = await runSpendAndReplace({
      paymentAmountsSats: claimed.map(r => Number(r.amount_sats)),
      mnemonic,
      accountId,
      sparkAddress,
      t,
      poolInfoRef,
      isSameActiveAccount,
      // Recovery evidence, saved before any money moves.
      onQuote: quote =>
        runSerializedSparkDbWrite(() =>
          resolveIntents(db, accountId, ids, {
            status: 'pending',
            swapRequestId: quote.quoteId,
            amountSwappedMicro: Number(quote.amountIn),
          }),
        ),
    });
  } catch (err) {
    // Unexpected throw from the swap pipeline. Retry transient/network failures
    // (no funds have moved at the points that can throw here); otherwise mark
    // terminal so we never loop forever.
    console.error('SpendAndReplace swap error:', err);
    result = isRetryableError(err) ? { status: 'retry' } : { status: 'failed' };
  }

  if (result.status === 'completed') {
    await runSerializedSparkDbWrite(() =>
      resolveIntents(db, accountId, ids, {
        status: 'completed',
        swapRequestId: result.swapRequestId,
        amountSwappedMicro: result.amountSwappedMicro,
      }),
    );
  } else if (result.status === 'retry') {
    // Transient/network failure before any funds moved — undo the claim so the
    // payments are rediscovered and retried on the next pass.
    await runSerializedSparkDbWrite(() => releaseIntents(db, accountId, ids));
  } else if (result.status !== 'unknown') {
    // 'skipped' (no pool / amount too small) or 'failed' (backend rejection /
    // non-retryable) — terminal, never reprocessed.
    await runSerializedSparkDbWrite(() =>
      resolveIntents(db, accountId, ids, { status: result.status }),
    );
  }
  // 'unknown': the claim stays 'pending' for resolveUnknownDeposits.

  return { processed: claimed.length };
};
