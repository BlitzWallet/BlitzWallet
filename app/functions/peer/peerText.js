// What an operation or an error means to the user, as translation keys. The
// order's own state decides; a local success never reads as "paid".
import { platformName } from './constants';

const ERROR_KEYS = {
  PAYEE_NOT_FOUND: 'payeeNotFound',
  VENMO_HANDLE_MISMATCH: 'payeeNotFound',
  PAYEE_VERIFICATION_REQUIRED: 'payeeUnavailable',
  PAYEE_UNAVAILABLE: 'payeeUnavailable',
  AMOUNT_BELOW_MINIMUM: 'amountTooSmall',
  AMOUNT_TOO_SMALL: 'amountTooSmall',
  INSUFFICIENT_BALANCE: 'insufficientBalance',
  INSUFFICIENT_USDC: 'fundsMissing',
  INSUFFICIENT_TOKEN_BALANCE: 'fundsMissing',
  FEE_TOO_HIGH: 'feeTooHigh',
  PAYMASTER_UNAVAILABLE: 'networkBusy',
  BUNDLER_UNAVAILABLE: 'networkBusy',
  ESCROW_PAUSED: 'paused',
  PRICE_CHANGED: 'priceChanged',
  PRICE_UNAVAILABLE: 'priceChanged',
  QUOTE_EXPIRED: 'priceChanged',
  FLASHNET_UNAVAILABLE: 'conversionUnavailable',
  RETURN_UNAVAILABLE: 'conversionUnavailable',
  RETURN_TOO_SMALL: 'returnTooSmall',
  ACTIVE_INTENT_BLOCKS_WITHDRAWAL: 'buyerActive',
  NOTHING_TO_WITHDRAW: 'nothingToReturn',
  UNSUPPORTED_PLATFORM: 'unsupported',
  UNSUPPORTED_PLATFORM_CURRENCY: 'unsupported',
  ORACLE_UNSUPPORTED_CURRENCY: 'unsupported',
  STEP_REVERTED: 'rejected',
  TRANSACTION_FAILED: 'rejected',
  OPERATION_REJECTED: 'rejected',
  PLAN_REJECTED: 'rejected',
  NOT_SENT: 'notSent',
  NOT_READY: 'notReady',
  PEER_PAY_UNAVAILABLE: 'buyUnavailable',
};

export const errorKey = err =>
  `paymentApps.errors.${
    ERROR_KEYS[typeof err === 'string' ? err : err?.code] || 'generic'
  }`;

const LIVE_KEYS = {
  'awaiting-buyer': 'waiting',
  matched: 'matched',
  delivering: 'delivering',
  returned: 'unmatched',
};
const DONE_KEYS = { send: 'sent', cashout: 'cashedOut', buy: 'added' };
const FAILED_KEYS = {
  NOT_SENT: 'notSent',
  FUNDING_RETURNED: 'fundingReturned',
  BUY_CANCELLED: 'buyCancelled',
};

function stateOf(op) {
  if (op.blocked) return ['warn', 'attention'];
  switch (op.phase) {
    case 'checkout':
      return ['pending', 'checkout'];
    case 'funding':
    case 'depositing':
      return ['pending', op.cancelRequested ? 'returning' : 'starting'];
    case 'live': {
      if (op.cancelRequested) return ['pending', 'returning'];
      const known = LIVE_KEYS[op.order?.state ?? 'awaiting-buyer'];
      return ['pending', known || 'unknown'];
    }
    case 'delivered':
      return BigInt(op.order?.returnedAmount || '0') > 0n
        ? ['warn', op.reason === 'LEFT_ON_BASE' ? 'partlyLeft' : 'partly']
        : ['success', DONE_KEYS[op.kind] || 'sent'];
    case 'returned':
      return op.reason === 'LEFT_ON_BASE'
        ? ['warn', 'leftOver']
        : ['success', 'returned'];
    case 'failed':
      return ['error', FAILED_KEYS[op.reason] || 'notSent'];
    default:
      return ['pending', 'returning'];
  }
}

/**
 * @returns {{kind: 'pending'|'success'|'warn'|'error', state: string,
 *   titleKey: string, bodyKey: string|null, bodyText: string|null,
 *   noteKey: string|null, canTakeBack: boolean, canRetry: boolean}}
 */
export function describeOperation(op) {
  const [kind, state] = stateOf(op);
  const free =
    op.phase === 'live' &&
    (!op.order || op.order.nextActions.includes('withdraw'));
  return {
    kind,
    state,
    titleKey: `paymentApps.states.${state}`,
    bodyKey:
      state === 'attention'
        ? errorKey(op.blocked)
        : state === 'unknown'
        ? null
        : `paymentApps.states.${state}Sub`,
    // A state this build does not know: the SDK's own (English) sentence.
    bodyText: state === 'unknown' ? op.order.explanation : null,
    noteKey: !op.blocked && op.error ? errorKey(op.error.code) : null,
    canTakeBack:
      !op.cancelRequested &&
      (free || (op.phase === 'depositing' && op.kind !== 'buy')),
    canRetry: !!op.blocked,
  };
}

/** Who or what an operation is for, e.g. "@maria-lopez" or "Venmo". */
export const operationName = op =>
  op.label || (op.platform ? platformName(op.platform) : null);

/** Localized "about 14 hr"; null when there is no recent sample. */
export function etaText(seconds, t, key = 'paymentApps.eta') {
  if (!(seconds > 0)) return null;
  const minutes = Math.max(1, Math.round(seconds / 60));
  return minutes < 90
    ? t(`${key}Minutes`, { minutes })
    : t(`${key}Hours`, { hours: Math.round(minutes / 60) });
}

const STEP_KEYS = [
  'paymentApps.progress.converting',
  'paymentApps.states.starting',
  'paymentApps.progress.waiting',
  'paymentApps.states.matched',
];
const AGAIN_KEY = 'paymentApps.progress.again';

/** Where a payment on its way stands; null when there is no progress to show. */
export function describeProgress(op, now = Date.now()) {
  const live = op.phase === 'live';
  const order = live ? op.order : null;
  if (
    !['send', 'cashout'].includes(op.kind) ||
    op.blocked ||
    op.cancelRequested ||
    !(live || op.phase === 'funding' || op.phase === 'depositing') ||
    (order &&
      !['awaiting-buyer', 'matched', 'delivering'].includes(order.state))
  )
    return null;

  // With a buyer matched, "withdraw" is only offered once their time is up.
  const expired = !!order?.nextActions.includes('withdraw');
  const backedOut =
    order?.state === 'matched'
      ? expired
      : order?.state === 'awaiting-buyer' &&
        !!order.fills?.some(f => f.status === 'PRUNED');
  const filled = BigInt(order?.filledAmount || '0');
  const total = BigInt(order?.totalAmount || '0');
  const fill = !!order && (op.kind === 'cashout' || !!op.split || filled > 0n);

  const step = !live
    ? op.phase === 'funding'
      ? 1
      : 2
    : order?.state === 'matched' && !backedOut
    ? 4
    : 3;
  let labelKey = backedOut ? AGAIN_KEY : STEP_KEYS[step - 1];
  if (fill) {
    if (BigInt(order.pendingAmount || '0') > 0n && !expired)
      labelKey = STEP_KEYS[3];
    else labelKey = backedOut && filled === 0n ? AGAIN_KEY : STEP_KEYS[2];
  }

  return {
    mode: fill ? 'fill' : 'steps',
    step,
    total: STEP_KEYS.length,
    fraction: total > 0n ? Number((filled * 10_000n) / total) / 10_000 : 0,
    labelKey,
    slow:
      (labelKey === STEP_KEYS[2] || labelKey === AGAIN_KEY) &&
      op.etaSeconds > 0 &&
      !!op.liveAt &&
      now - op.liveAt > op.etaSeconds * 1000,
    canClose: live,
  };
}

/** An example of the payments that arrive: one, or parts of at least 1 each. */
export function splitExample(total, split) {
  if (!split) return [total];
  const rest = (total >= 5 ? [0.3, 0.2] : [0.5]).map(
    share => Math.round(total * share * 100) / 100,
  );
  return [total - rest.reduce((sum, part) => sum + part, 0), ...rest];
}

const FILL_KEYS = {
  FULFILLED: 'paid',
  MANUALLY_RELEASED: 'paid',
  SIGNALED: 'pending',
  PRUNED: 'cancelled',
};

/** A payout's status, as a translation key. */
export const describeFill = fill =>
  FILL_KEYS[fill.status]
    ? `paymentApps.payouts.${FILL_KEYS[fill.status]}`
    : null;

/** What the payee actually got; null unless every paid fill says, in one currency. */
export function receivedFiat(op) {
  const paid = (op.order?.fills || []).filter(
    f => FILL_KEYS[f.status] === 'paid',
  );
  const currency = paid[0]?.paidCurrency ?? paid[0]?.currency;
  if (
    !currency ||
    !paid.every(
      f => f.fiatPaid != null && (f.paidCurrency ?? f.currency) === currency,
    )
  )
    return null;
  return { amount: paid.reduce((sum, f) => sum + f.fiatPaid, 0), currency };
}
