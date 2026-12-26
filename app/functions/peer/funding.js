// BTC or Dollars on Spark -> USDC on the user's own Base address, through the
// existing Flashnet callables. Quotes are exact-in, so the input is re-sized
// until the guaranteed output covers what the payment needs.
import fetchBackend from '../../../db/handleBackend';
import { USDB_TOKEN_ID } from '../../constants';
import { sendSparkPayment, sendSparkTokens } from '../spark';
import { isSparkDepositAddress } from '../spark/orchestraSwaps';
import { bulkUpdateSparkTransactions } from '../spark/transactions';
import { baseError } from './baseClient';
import { FLASHNET_SLIPPAGE_BPS } from './constants';

const MAX_QUOTES = 3;
const MIN_QUOTE_LIFETIME_MS = 15_000;
const WHOLE_NUMBER = /^[1-9]\d*$/;

const ceilDiv = (a, b) => (a + b - 1n) / b;

/** Least USDC a quote can deliver, after the slippage the backend allows. */
export const guaranteedOut = estimatedOut =>
  (BigInt(estimatedOut) * (10_000n - FLASHNET_SLIPPAGE_BPS)) / 10_000n;

/**
 * @param {bigint} need - USDC micros that must reach Base
 * @param {'BTC'|'USD'} method
 * @param {number} priceMicrosPerSat - only sizes the first BTC quote
 * @param {number} spendable - sats, or USDB micros
 */
export async function quoteFunding({
  need,
  method,
  priceMicrosPerSat,
  spendable,
  baseAddress,
  sparkAddress,
  auth,
}) {
  const sized = (need * 101n) / 100n;
  if (method === 'BTC' && !(priceMicrosPerSat > 0))
    throw baseError('PRICE_UNAVAILABLE');
  let amountIn =
    method === 'BTC'
      ? BigInt(Math.ceil(Number(sized) / priceMicrosPerSat))
      : sized;

  for (let i = 0; i < MAX_QUOTES; i++) {
    if (amountIn > BigInt(Math.floor(spendable)))
      throw baseError('INSUFFICIENT_BALANCE');
    const quote = await fetchBackend(
      'createFlashnetStablecoinQuoteV2',
      {
        recipientAddress: baseAddress,
        destinationChain: 'base',
        destinationAsset: 'USDC',
        amountSats: Number(amountIn),
        sourceMethod: method === 'BTC' ? 'spark' : 'usdb',
        refundAddress: sparkAddress,
        isUsingMax: true,
      },
      auth.contactsPrivateKey,
      auth.publicKey,
    );
    if (!quote) throw baseError('FLASHNET_UNAVAILABLE');
    if (quote.error) {
      throw baseError(
        quote.error.code === 'amount_too_small'
          ? 'AMOUNT_TOO_SMALL'
          : 'FLASHNET_UNAVAILABLE',
        quote.error.message,
      );
    }
    if (
      !quote.quoteId ||
      !isSparkDepositAddress(quote.depositAddress) ||
      String(quote.amountIn) !== amountIn.toString() ||
      !WHOLE_NUMBER.test(String(quote.estimatedOut)) ||
      !(quote.expiresAt >= Date.now() + MIN_QUOTE_LIFETIME_MS)
    )
      throw baseError('FLASHNET_UNAVAILABLE', 'Invalid quote');

    const out = guaranteedOut(quote.estimatedOut);
    // Good enough: covers the payment and overshoots by at most ~2%.
    if (out >= need && out * 100n <= need * 102n)
      return {
        quoteId: quote.quoteId,
        depositAddress: quote.depositAddress,
        amountIn: amountIn.toString(),
        estimatedOut: String(quote.estimatedOut),
        expiresAt: quote.expiresAt,
        method,
      };
    if (out <= 0n) throw baseError('AMOUNT_TOO_SMALL');
    amountIn = ceilDiv(amountIn * need * 1005n, out * 1000n);
  }
  throw baseError('PRICE_CHANGED');
}

/** The one deposit for an operation. Never call twice for the same intent. */
export const sendFunding = ({ funding, mnemonic }) =>
  funding.method === 'USD'
    ? sendSparkTokens({
        tokenIdentifier: USDB_TOKEN_ID,
        tokenAmount: Number(funding.amountIn),
        receiverSparkAddress: funding.depositAddress,
        mnemonic,
        intentId: funding.intentId,
      })
    : sendSparkPayment({
        receiverSparkAddress: funding.depositAddress,
        amountSats: Number(funding.amountIn),
        mnemonic,
        intentId: funding.intentId,
      });

/** History row for the deposit. The existing stablecoin poller completes it. */
export const writeFundingRow = ({ op, sparkTxId, baseAddress }) =>
  bulkUpdateSparkTransactions(
    [
      {
        id: sparkTxId,
        paymentStatus: 'pending',
        paymentType: 'spark',
        accountId: op.funding.accountId,
        details: {
          amount: Number(op.funding.amountIn),
          fee: 0,
          totalFee: 0,
          supportFee: 0,
          description: op.title,
          address: op.funding.depositAddress,
          sourceSparkAddress: op.funding.sparkAddress,
          time: op.createdAt,
          createdAt: op.createdAt,
          direction: 'OUTGOING',
          isFlashnetStablecoin: true,
          peerOperationId: op.id,
          quoteId: op.funding.quoteId,
          destinationAddress: baseAddress,
          destinationChain: 'base',
          destinationAsset: 'USDC',
          sourceMethod: op.funding.method,
          isLRC20Payment: op.funding.method === 'USD',
          ...(op.funding.method === 'USD' ? { LRC20Token: USDB_TOKEN_ID } : {}),
        },
      },
    ],
    'fullUpdate',
  );

export const submitFundingOrder = ({ op, sparkTxId, auth }) =>
  fetchBackend(
    'submitFlashnetStablecoinOrder',
    {
      quoteId: op.funding.quoteId,
      sparkTxHash: sparkTxId,
      sourceSparkAddress: op.funding.sparkAddress,
    },
    auth.contactsPrivateKey,
    auth.publicKey,
  );

/** Also re-submits an order Flashnet never heard of (idempotent per tx). */
export const getFundingStatus = ({ op, auth }) =>
  fetchBackend(
    'checkFlashnetStablecoinStatus',
    {
      quoteId: op.funding.quoteId,
      sparkTxHash: op.funding.sparkTxId,
      sourceSparkAddress: op.funding.sparkAddress,
    },
    auth.contactsPrivateKey,
    auth.publicKey,
  );
