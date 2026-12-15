import {
  SMALL_BTC_PAYMENT_LIMIT,
  SMALL_USD_PAYMENT_LIMIT,
  USDB_TOKEN_ID,
} from '../../constants';
import { baseId } from './handleFlashnetTransferIds';

const shouldHideSmallPayment = ({
  hideSmallPaymentsHomepage,
  paymentDetails,
  isLRC20Payment,
  tokenDecimals,
}) => {
  if (!hideSmallPaymentsHomepage) return false;

  const amount = Math.abs(Number(paymentDetails?.amount));
  if (!Number.isFinite(amount)) return false;

  if (isLRC20Payment) {
    if (paymentDetails?.LRC20Token !== USDB_TOKEN_ID) return false;
    const decimals = Number(tokenDecimals ?? 6);
    const usdAmount = amount / 10 ** decimals;
    return usdAmount < SMALL_USD_PAYMENT_LIMIT;
  }

  return amount < SMALL_BTC_PAYMENT_LIMIT;
};

// One side of a two-sided action: a manual BTC<->USD swap (Buy/Sell) or
// spend-and-replace (Funding/Replacement). Both sides always show. Mirrors
// twoSidedRowSql in transactions.js.
export const isTwoSidedRow = details =>
  !!details &&
  ((details.showSwapLabel && !details.ln_funding_id) ||
    !!details.isSARIncoming);

// Title key for a two-sided row, null for everything else.
export const twoSidedTitleKey = details => {
  if (!isTwoSidedRow(details)) return null;
  if (details.sarFundingTx) return 'constants.funding';
  if (details.isSARIncoming) return 'constants.replacement';
  return details.direction === 'INCOMING' ? 'constants.buy' : 'constants.sell';
};

// The static "can this row render at all" rules, shared by the homepage card and
// the full activity list. `includeFailed` is the one intentional difference: the
// full list shows failed rows, the homepage hides them. Duplicate dedup stays in
// each caller.
export function isDisplayableRow({
  tx,
  details,
  enabledLRC20,
  tokens,
  actionIndex,
  includeFailed = true,
}) {
  if (!tx || !details || typeof details !== 'object') return false;

  const paymentType = tx.paymentType;
  const isLRC20Payment = details.isLRC20Payment;
  const hasSavedTokenData = tokens?.[details.LRC20Token];

  if (
    !enabledLRC20 &&
    isLRC20Payment &&
    details.LRC20Token !== USDB_TOKEN_ID
  )
    return false;
  if (paymentType === 'unknown') return false;
  if (details.senderIdentityPublicKey === process.env.SPARK_IDENTITY_PUBKEY)
    return false;
  if (isLRC20Payment && !hasSavedTokenData) return false;
  if (!includeFailed && tx.paymentStatus === 'failed') return false;
  if (
    paymentType === 'lightning' &&
    tx.status === 'LIGHTNING_PAYMENT_INITIATED'
  )
    return false;
  // Payment-action swap legs never render as their own row unless the action
  // failed (see SUPPRESSED_IDS_SQL). Manual-swap / spend-and-replace sides show.
  if (actionIndex?.suppressedIds?.has?.(baseId(tx.sparkID))) return false;

  return true;
}

export function filterDisplayableTransactions({
  transactions,
  scrollPosition,
  enabledLRC20,
  tokens,
  limit = 25,
  hideSmallPaymentsHomepage,
  actionIndex,
  getDetails = tx => JSON.parse(tx.details),
  toRow,
}) {
  if (!transactions?.length) return [];

  const shownTxs = new Set();
  const lnFundingTxIds = new Set();
  const result = [];

  for (let i = 0; i < transactions.length && result.length < limit; i++) {
    const tx = transactions[i];

    let paymentDetails;
    try {
      paymentDetails = getDetails(tx);
    } catch {
      continue;
    }

    if (!paymentDetails || typeof paymentDetails !== 'object') continue;

    const isLRC20Payment = paymentDetails.isLRC20Payment;
    const hasSavedTokenData = tokens?.[paymentDetails.LRC20Token];

    if (paymentDetails?.ln_funding_id) {
      lnFundingTxIds.add(paymentDetails.ln_funding_id);
    }

    if (
      shouldHideSmallPayment({
        hideSmallPaymentsHomepage,
        paymentDetails,
        isLRC20Payment,
        tokenDecimals: hasSavedTokenData?.tokenMetadata?.decimals,
      })
    )
      continue;

    const showSwapConversion =
      paymentDetails.performSwaptoUSD &&
      (!paymentDetails.completedSwaptoUSD || !lnFundingTxIds.has(tx.sparkID));

    // Static filters
    if (shownTxs.has(tx.sparkID)) continue;
    if (
      !isDisplayableRow({
        tx,
        details: paymentDetails,
        enabledLRC20,
        tokens,
        actionIndex,
        includeFailed: false,
      })
    )
      continue;

    // Scroll position filters
    if (
      (scrollPosition === 'sats' && isLRC20Payment) ||
      (scrollPosition === 'sats' && showSwapConversion)
    )
      continue;
    if (
      (scrollPosition === 'usd' &&
        isLRC20Payment &&
        paymentDetails.LRC20Token !== USDB_TOKEN_ID) ||
      (scrollPosition === 'usd' && !isLRC20Payment && !showSwapConversion)
    )
      continue;

    shownTxs.add(tx.sparkID);

    result.push(
      toRow ? toRow(tx, paymentDetails, showSwapConversion) : tx,
    );
  }

  return result;
}
