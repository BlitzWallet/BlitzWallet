// Runs every payment-app operation to its end and resumes it after a restart.
//
//   send / cashout:  funding -> depositing -> live -> delivered
//   taken back:      live -> withdrawing -> returning -> returned
//   buy:             checkout -> returning -> delivered
//   sweep:           returning -> returned
//
// Rules that keep money safe:
// - Every intent is saved before it is acted on; if saving fails, nothing moves.
// - A step is decided by the chain, never by a local call succeeding. While its
//   outcome is unknown it is only ever signed again under the same nonce, so
//   two copies cannot both execute.
// - A step that reverted stops the operation until the user chooses.
// - Passes run one at a time, so operations never race for the same balance.
import { useSyncExternalStore } from 'react';
import { AppState, Platform } from 'react-native';
import { v4 as uuidv4 } from 'uuid';
import { ACCUMULATION_DESTINATIONS } from '../../constants/accumulationAddresses';
import { createStandingAddress } from '../accumulationAddresses/createStandingAddress';
import { checkSendIntentStatus } from '../spark';
import { sparkIdFor } from '../spark/paymentMapper';
import { getBaseAddress, withBaseSigner } from './baseAccount';
import {
  baseError,
  getStepOutcome,
  getUsdcAllowance,
  getUsdcBalance,
  previewFee,
  stepNonceKey,
  submitStep,
  usdcTransferCall,
} from './baseClient';
import {
  getFundingStatus,
  quoteFunding,
  sendFunding,
  submitFundingOrder,
  writeFundingRow,
} from './funding';
import {
  MAX_GAS_FEE_MICROS,
  MIN_SALE_MICROS,
  PAYMENT_APPS_ENABLED,
} from './constants';
import {
  getMinimumMicros,
  getOrder,
  listOrders,
  prepareSale,
  saleAmountFor,
  prepareWithdrawal,
  resolveDeposit,
} from './peerClient';
import { getBuyOrder } from './peerPay';
import { isFinished, loadOperations, saveOperations } from './peerStore';

const MOVING_POLL_MS = 6_000;
const LIVE_POLL_MS = 60_000;
const MAX_BACKOFF_MS = 5 * 60_000;
// How long a submitted step may stay unseen before it is signed again.
const RESUBMIT_MS = 2 * 60_000;
// Flashnet reported delivery but the USDC is still not on Base.
const MISSING_FUNDS_MS = 15 * 60_000;
// How long a balance read may trail the transaction that changed it.
const BALANCE_LAG_MS = 2 * 60_000;
// A sweep waits this long for a payment whose USDC may just have landed.
const FUNDING_WAIT_MS = 30 * 60_000;
const FIRST_SCAN_DELAY_MS = 20_000;
// Covers several operations at normal Base gas prices.
const MIN_GAS_BUDGET = 100_000n;
const WHOLE = /^[1-9]\d*$/;
const FUNDING_ENDED = ['refunded', 'failed', 'expired'];

let session = null;
let state = { operations: [], scanned: false, loaded: false, address: null };
let generation = 0;
let timer = null;
let scanTimer = null;
let appSub = null;
let passing = null;
let passAgain = false;
// Deposits being sent by this process right now; the pass leaves them alone.
const sending = new Set();
const listeners = new Set();

const maxOf = (a, b) => (a > b ? a : b);

const publish = next => {
  state = { ...state, ...next };
  listeners.forEach(fn => fn());
};

const subscribe = fn => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};
const getSnapshot = () => state;
export const usePeerOperations = () =>
  useSyncExternalStore(subscribe, getSnapshot);
export const getOperation = id => state.operations.find(op => op.id === id);
/** One operation, live; undefined when there is none with this id. */
export const usePeerOperation = id =>
  useSyncExternalStore(subscribe, () => getOperation(id));
export const getEngineAddress = () => state.address;

/** Latest payment to each payee that got as far as a sale, newest first. */
export function recentPayees(operations, limit = 5) {
  const seen = new Set();
  return operations
    .filter(op => op.payee && op.depositId && op.label)
    .sort((a, b) => b.createdAt - a.createdAt)
    .filter(op => {
      const key = `${op.kind}:${op.platform}:${op.label}`;
      return !seen.has(key) && seen.add(key);
    })
    .slice(0, limit);
}

// ── Persistence ──────────────────────────────────────────────────────────────

// Writes are serialized: a slow earlier save must not land over a later one.
let writes = Promise.resolve();
async function commit(operations, extra = {}) {
  if (!session) throw new Error('Payment engine is not running');
  const { publicKey } = session;
  const scanned = extra.scanned ?? state.scanned;
  const write = writes.then(() =>
    saveOperations(publicKey, { operations, scanned }),
  );
  writes = write.catch(() => {});
  publish({ operations, ...extra });
  await write;
}

const addOperation = op => commit([op, ...state.operations]);

const patchOperation = async (id, patch) => {
  await commit(
    state.operations.map(op =>
      op.id === id ? { ...op, ...patch, updatedAt: Date.now() } : op,
    ),
  );
  return getOperation(id);
};

const startReturning = (id, extra) =>
  patchOperation(id, { phase: 'returning', returningAt: Date.now(), ...extra });

const patchStep = (id, name, patch) => {
  const { steps } = getOperation(id);
  return patchOperation(id, {
    steps: { ...steps, [name]: { ...steps[name], ...patch } },
  });
};

// ── Steps ────────────────────────────────────────────────────────────────────

// Stops an operation until the user retries or takes the money back.
const blocked = (code, cause) =>
  Object.assign(baseError(code, undefined, cause), { blocking: true });

/**
 * Settles what is known about a step.
 * @returns {Promise<'new'|'success'|'waiting'|'resend'>}
 */
async function reconcileStep(id, name) {
  const step = getOperation(id).steps[name];
  if (!step) return 'new';
  if (step.status === 'success') return 'success';
  if (step.status === 'reverted' || step.status === 'used') return 'new';
  const outcome = await getStepOutcome({
    sender: state.address,
    nonceKey: stepNonceKey(id, name, step.attempt),
    userOpHash: step.userOpHash,
    startBlock: step.startBlock,
  });
  if (outcome.status === 'absent')
    return Date.now() - step.submittedAt > RESUBMIT_MS ? 'resend' : 'waiting';
  if (outcome.status === 'unindexed') return 'waiting';

  const result = {
    status: outcome.status,
    transactionHash: outcome.transactionHash,
    fee: outcome.feeMicros.toString(),
  };
  if (outcome.status === 'success' && name.startsWith('createDeposit')) {
    // Resolved together with the step, so a crash cannot separate them.
    let depositId;
    try {
      depositId = resolveDeposit({
        sender: state.address,
        transactionHash: outcome.transactionHash,
        logs: outcome.logs,
      });
    } catch (err) {
      if (!step.cancelling) throw err;
      // The no-op took the nonce, so the deposit can never execute.
      await patchStep(id, name, { ...result, status: 'used' });
      return 'new';
    }
    const { steps } = getOperation(id);
    await patchOperation(id, {
      depositId,
      steps: { ...steps, [name]: { ...steps[name], ...result } },
    });
  } else {
    await patchStep(id, name, result);
  }
  if (outcome.status === 'reverted') throw blocked('STEP_REVERTED');
  return 'success';
}

/** @returns {Promise<boolean>} true once the chain confirms the step */
async function runStep(id, name, getCalls) {
  const known = await reconcileStep(id, name);
  if (known === 'success') return true;
  if (known === 'waiting') return false;

  const previous = getOperation(id).steps[name];
  // A copy that may still land keeps its nonce; only a settled revert gets a
  // new one.
  const attempt =
    known === 'resend' ? previous.attempt : (previous?.attempt ?? -1) + 1;
  try {
    await withBaseSigner(session.mnemonic, signer => {
      if (signer.address !== state.address) throw blocked('OPERATION_REJECTED');
      return submitStep(
        signer,
        getCalls,
        stepNonceKey(id, name, attempt),
        ({ userOpHash, startBlock, maxFee }) =>
          patchStep(id, name, {
            attempt,
            userOpHash,
            // Search from the first copy: any of them may be the one that lands.
            startBlock: known === 'resend' ? previous.startBlock : startBlock,
            maxFee,
            submittedAt: Date.now(),
            status: 'submitted',
          }),
      );
    });
  } catch (err) {
    // An earlier copy is still in the mempool: keep waiting for it.
    if (err.code !== 'ALREADY_SUBMITTED') throw err;
  }
  return false;
}

// ── Money accounting ─────────────────────────────────────────────────────────

const RESERVING_PHASES = ['funding', 'depositing'];

// Taking a sale back costs gas, paid in USDC before the sale's own is released.
const needsGas = op =>
  ['live', 'withdrawing'].includes(op.phase) ||
  // Only the free part is coming back; a buyer still holds the rest.
  (op.phase === 'returning' && BigInt(op.order?.pendingAmount || '0') > 0n);

/** USDC on Base that no other unfinished payment is about to use. */
export async function getFreeBalance(exceptId) {
  const balance = await getUsdcBalance(state.address);
  const reserved = state.operations.reduce((sum, op) => {
    if (needsGas(op) && (op.id !== exceptId || op.phase === 'returning'))
      return sum + MIN_GAS_BUDGET;
    return op.id !== exceptId && RESERVING_PHASES.includes(op.phase)
      ? sum + BigInt(op.amount) + BigInt(op.gasBudget)
      : sum;
  }, 0n);
  return balance > reserved ? balance - reserved : 0n;
}

// ── Phases ───────────────────────────────────────────────────────────────────
// Each returns true when it made progress and should run again right away.

async function advanceFunding(op) {
  if (!op.funding.sparkTxId) {
    if (sending.has(op.id)) return false;
    const { status, payment } = await checkSendIntentStatus({
      intentId: op.funding.intentId,
    });
    if (status === 'failed') {
      await patchOperation(op.id, { phase: 'failed', reason: 'NOT_SENT' });
      return true;
    }
    if (!payment?.id) return false;
    await recordFunding(op, sparkIdFor(payment));
    return true;
  }

  const result = await getFundingStatus({ op, auth: session });
  if (!result || result.error) throw baseError('FLASHNET_UNAVAILABLE');
  if (result.status === 'completed') {
    await patchOperation(op.id, {
      phase: 'depositing',
      fundedAt: Date.now(),
      funding: {
        ...op.funding,
        status: result.status,
        destinationTxHash: result.txHash ?? null,
      },
    });
    return true;
  }
  if (FUNDING_ENDED.includes(result.status)) {
    await patchOperation(op.id, {
      phase: 'failed',
      reason: 'FUNDING_RETURNED',
      funding: {
        ...op.funding,
        status: result.status,
        refundTxHash: result.refundTxHash || null,
      },
    });
    return true;
  }
  return false;
}

async function recordFunding(op, sparkTxId) {
  await writeFundingRow({ op, sparkTxId, baseAddress: state.address });
  const next = await patchOperation(op.id, {
    funding: { ...op.funding, sparkTxId },
  });
  // Deposits are also detected by Flashnet itself; a lost submit is retried by
  // every status check.
  Promise.resolve(
    submitFundingOrder({ op: next, sparkTxId, auth: session }),
  ).catch(() => {});
}

async function advanceDepositing(op) {
  const amount = BigInt(op.amount);

  // An unresolved deposit comes first: nothing else may be signed before it.
  let known = 'new';
  if (op.steps.createDeposit) {
    known = await reconcileStep(op.id, 'createDeposit');
    if (known === 'success') {
      await patchOperation(op.id, { phase: 'live', liveAt: Date.now() });
      return true;
    }
    if (known === 'waiting') return false;
  }
  if (op.cancelRequested) {
    if (known === 'new') {
      await startReturning(op.id, { cancelRequested: false });
      return true;
    }
    // A signed deposit was never seen but could still execute. Spend its nonce
    // on a transfer of nothing: exactly one of the two can land.
    await patchStep(op.id, 'createDeposit', { cancelling: true });
    return runStep(op.id, 'createDeposit', () => [
      usdcTransferCall(state.address, 0n),
    ]);
  }

  // One allowance and one balance: older deposits finish (or stop) first.
  if (
    state.operations.some(
      other =>
        other.phase === 'depositing' &&
        !other.blocked &&
        other.createdAt < op.createdAt,
    )
  )
    return false;

  const balance = await getUsdcBalance(state.address);
  if (balance < amount) {
    if (Date.now() - op.fundedAt > MISSING_FUNDS_MS)
      throw blocked('INSUFFICIENT_USDC');
    return false; // delivered, but this RPC has not caught up yet
  }

  const steps = await prepareSale({
    amount,
    platform: op.platform,
    currency: op.currency,
    payee: op.payee,
    premiumBps: op.premiumBps,
    singleBuyer: op.kind === 'send' && !op.split,
  });
  const approve = steps.find(s => s.kind === 'approve');
  const deposit = steps.find(s => s.kind === 'createDeposit');
  if (!deposit) throw blocked('PLAN_REJECTED');
  if ((await getUsdcAllowance(state.address, deposit.call.to)) < amount) {
    if (!approve) throw baseError('ALLOWANCE_NOT_VISIBLE');
    if (await runStep(op.id, 'approve', () => [approve.call])) {
      // Confirmed but not visible: the read is behind. Once it cannot be, the
      // allowance was used by another payment and a new approval is needed.
      if (
        Date.now() - getOperation(op.id).steps.approve.submittedAt >
        BALANCE_LAG_MS
      )
        await patchStep(op.id, 'approve', { status: 'used' });
      throw baseError('ALLOWANCE_NOT_VISIBLE');
    }
    return false;
  }
  return runStep(op.id, 'createDeposit', () => [deposit.call]);
}

async function refreshOrder(op) {
  try {
    const order = await getOrder(op.depositId);
    await patchOperation(op.id, { order });
    return order;
  } catch (err) {
    // The deposit is confirmed on chain; the indexer just has not caught up.
    if (err.code === 'ORDER_NOT_FOUND') return null;
    throw err;
  }
}

// Paid in parts, with less left than the smallest order: no buyer can take it,
// so the sale would stay open forever.
function isUnsellable(op, order) {
  const filled = BigInt(order.filledAmount);
  const left =
    BigInt(order.totalAmount) - filled - BigInt(order.returnedAmount);
  return (
    !op.recovered &&
    filled > 0n &&
    left > 0n &&
    left < getMinimumMicros() &&
    order.pendingAmount === '0' &&
    order.nextActions.includes('withdraw')
  );
}

async function advanceLive(op) {
  const order = await refreshOrder(op);
  if (!order) return false;
  const unswept = BigInt(order.returnedAmount) > BigInt(op.swept || '0');
  if (order.withdrawn || order.state === 'delivered') {
    if (unswept) {
      await startReturning(op.id);
      return true;
    }
    await patchOperation(op.id, {
      phase: BigInt(order.filledAmount) > 0n ? 'delivered' : 'returned',
    });
    return true;
  }
  if (op.cancelRequested || isUnsellable(op, order)) {
    await patchOperation(op.id, {
      phase: 'withdrawing',
      withdrawal: null,
      cancelRequested: false,
    });
    return true;
  }
  return false;
}

const roundStep = (op, kind) => `${kind}#${op.round}`;

async function advanceWithdrawing(op) {
  let plan = op.withdrawal;
  if (!plan) {
    try {
      const steps = await prepareWithdrawal(op.depositId);
      plan = steps.map(({ kind, call }) => ({
        kind,
        to: call.to,
        data: call.data,
      }));
    } catch (err) {
      if (
        ['ACTIVE_INTENT_BLOCKS_WITHDRAWAL', 'NOTHING_TO_WITHDRAW'].includes(
          err.code,
        )
      ) {
        await patchOperation(op.id, {
          phase: 'live',
          error: { code: err.code, at: Date.now() },
        });
        return false;
      }
      throw err;
    }
    // Saved, so a resume finishes this exact plan instead of making another.
    await patchOperation(op.id, { withdrawal: plan });
  }
  for (const { kind, to, data } of plan) {
    const done = await runStep(op.id, roundStep(op, kind), () => [
      { to, data, value: 0n },
    ]);
    if (!done) return false;
  }
  await startReturning(op.id, { withdrawal: null });
  return true;
}

// Money goes back as what it was paid with where a route exists, else Dollars.
async function getReturnAddress(op) {
  const asset =
    op.returnAsset ?? (op.funding?.method === 'BTC' ? 'BTC' : 'USDB');
  const { address, stale } = await createStandingAddress({
    sourceChain: 'base',
    sourceAsset: 'USDC',
    destinationAsset: ACCUMULATION_DESTINATIONS.includes(asset)
      ? asset
      : 'USDB',
    ...session,
  });
  if (!address || stale || !/^0x[0-9a-fA-F]{40}$/.test(address.depositAddress))
    throw baseError('RETURN_UNAVAILABLE');
  const cents = address.effectiveMinimum?.usdCents;
  return {
    address: address.depositAddress,
    minimum: /^\d+$/.test(cents) ? BigInt(cents) * 10_000n : 0n,
  };
}

// Below the route's minimum, money taken back would be stranded on Base. An
// unknown minimum does not stop anyone: the return waits for the route.
async function assertReturnable(op) {
  // Partly paid: closing it is the point, and a small rest pays later fees.
  if (BigInt(op.order?.filledAmount || '0') > 0n) return;
  const route = await getReturnAddress(op).catch(() => null);
  if (!route) return;
  let amount = await getFreeBalance(op.id);
  if (op.phase === 'live') {
    const { order } = op;
    amount += order
      ? BigInt(order.totalAmount) -
        BigInt(order.filledAmount) -
        BigInt(order.pendingAmount) -
        BigInt(order.returnedAmount)
      : BigInt(op.amount);
  } else {
    // The conversion may still be on its way to Base.
    amount = maxOf(amount, BigInt(op.amount));
  }
  if (amount < route.minimum + MIN_GAS_BUDGET)
    throw baseError('RETURN_TOO_SMALL');
}

// Base USDC -> the user's own Flashnet deposit address -> Blitz balance.
async function advanceReturning(op) {
  const name = roundStep(op, 'sweep');
  const known = await reconcileStep(op.id, name);
  if (known === 'success') return finishReturning(op);
  if (known === 'waiting') return false;

  // Never sweep USDC that just landed for a payment still being funded.
  if (
    state.operations.some(
      other =>
        other.phase === 'funding' &&
        Date.now() - other.createdAt < FUNDING_WAIT_MS,
    )
  )
    return false;
  const { address, minimum } = await getReturnAddress(op);
  const free = await getFreeBalance(op.id);
  if (free <= minimum) {
    if (Date.now() - op.returningAt < BALANCE_LAG_MS) return false;
    if (free === 0n && !op.depositId) throw blocked('INSUFFICIENT_USDC');
    // Too little for the route: it stays on Base and pays for later fees.
    return finishReturning(op, { reason: 'LEFT_ON_BASE' });
  }
  await runStep(op.id, name, fee => {
    if (fee == null) return [usdcTransferCall(address, 1n)];
    if (free - fee < minimum || free <= fee) throw blocked('AMOUNT_TOO_SMALL');
    return [usdcTransferCall(address, free - fee)];
  });
  return false;
}

async function finishReturning(op, extra) {
  const order = op.depositId ? await refreshOrder(op) : null;
  if (op.depositId && !order) return false;
  await patchOperation(op.id, {
    round: op.round + 1,
    swept: order?.returnedAmount ?? op.swept,
    phase: order
      ? 'live' // settles to delivered/returned, or keeps waiting for a buyer
      : op.kind === 'buy'
      ? 'delivered'
      : 'returned',
    ...extra,
  });
  return !!order;
}

async function advanceCheckout(op) {
  const order = await getBuyOrder({ operationId: op.id, auth: session });
  await patchOperation(op.id, { buyStatus: order.status });
  if (order.status === 'CANCELLED') {
    await patchOperation(op.id, { phase: 'failed', reason: 'BUY_CANCELLED' });
    return true;
  }
  // Settled per the backend and visible on Base; either alone is not enough.
  if (
    order.status === 'FULFILLED' &&
    WHOLE.test(String(order.settledAmount)) &&
    (await getFreeBalance(op.id)) >= BigInt(order.settledAmount)
  ) {
    await startReturning(op.id, {
      settledAmount: String(order.settledAmount),
      settlementTxHash: order.transactionHash ?? null,
    });
    return true;
  }
  return false;
}

const PHASES = {
  checkout: advanceCheckout,
  funding: advanceFunding,
  depositing: advanceDepositing,
  live: advanceLive,
  withdrawing: advanceWithdrawing,
  returning: advanceReturning,
};

// ── Passes ───────────────────────────────────────────────────────────────────

// Codes where trying again unchanged can only fail or cost another fee.
const BLOCKING_CODES = new Set([
  'FEE_TOO_HIGH',
  'INSUFFICIENT_USDC',
  'OPERATION_REJECTED',
  'PLAN_REJECTED',
]);

// PeerErrors say themselves whether a retry can help.
const isBlocking = err =>
  !!err.blocking ||
  BLOCKING_CODES.has(err.code) ||
  (err.retryable === false && typeof err.code === 'string');

async function advance(id, gen) {
  try {
    let progressed = true;
    while (progressed) {
      const op = getOperation(id);
      if (gen !== generation || !op || op.blocked || !PHASES[op.phase]) return;
      if (op.nextAt > Date.now()) return;
      progressed = await PHASES[op.phase](op);
    }
    if (gen !== generation) return;
    const op = getOperation(id);
    if (op?.failures) await patchOperation(id, { failures: 0, error: null });
  } catch (err) {
    if (gen !== generation) return;
    const op = getOperation(id);
    if (!op) return;
    const failures = (op.failures || 0) + 1;
    await patchOperation(id, {
      failures,
      error: { code: err?.code || 'UNKNOWN', at: Date.now() },
      ...(isBlocking(err)
        ? { blocked: err.code }
        : {
            nextAt:
              Date.now() +
              Math.min(MOVING_POLL_MS * 2 ** (failures - 1), MAX_BACKOFF_MS),
          }),
    }).catch(() => {});
  }
}

const isActive = op => !isFinished(op) && !op.blocked;

/** Runs every unfinished operation once. Concurrent calls share the work. */
export function requestPass() {
  if (!session || !state.loaded) return Promise.resolve();
  if (passing) {
    passAgain = true;
    return passing;
  }
  const gen = generation;
  passing = (async () => {
    do {
      passAgain = false;
      for (const { id } of state.operations.filter(isActive)) {
        if (gen !== generation) return;
        await advance(id, gen);
      }
    } while (passAgain && gen === generation);
  })().finally(() => {
    if (gen !== generation) return;
    passing = null;
    schedule();
  });
  return passing;
}

function schedule() {
  clearTimeout(timer);
  const active = state.operations.filter(isActive);
  if (!session || !active.length) return;
  const moving = active.some(op => op.phase !== 'live');
  timer = setTimeout(
    () => {
      if (Platform.OS === 'web' || AppState.currentState === 'active')
        requestPass();
      else schedule();
    },
    moving ? MOVING_POLL_MS : LIVE_POLL_MS,
  );
}

const newOperation = fields => {
  // Unique per device, so "older" is never a tie.
  const now = Math.max(
    Date.now(),
    ...state.operations.map(op => op.createdAt + 1),
  );
  return {
    id: uuidv4(),
    userId: session.publicKey,
    createdAt: now,
    updatedAt: now,
    steps: {},
    round: 0,
    swept: '0',
    depositId: null,
    order: null,
    error: null,
    failures: 0,
    ...fields,
  };
};

/**
 * Adopts open sales this device has no record of: a restored wallet, a
 * reinstall, or a payment made on another device.
 */
export async function discover() {
  if (!session || !state.loaded) return;
  // A deposit about to be resolved locally would look unknown here.
  if (state.operations.some(op => op.phase === 'depositing')) return;
  const gen = generation;
  const orders = await listOrders(state.address);
  const found = [];
  for (const { depositId } of orders) {
    const known = () => state.operations.some(op => op.depositId === depositId);
    if (known()) continue;
    const order = await getOrder(depositId);
    if (gen !== generation) return;
    if (known()) continue;
    found.push(
      newOperation({
        id: `recovered:${depositId}`,
        kind: 'send',
        recovered: true,
        phase: 'live',
        depositId,
        order,
        platform: order.payouts[0]?.platform ?? null,
        currency: order.payouts[0]?.currency ?? null,
        amount: order.totalAmount,
        gasBudget: '0',
      }),
    );
  }
  if (gen !== generation) return;
  if (found.length || !state.scanned)
    await commit([...found, ...state.operations], { scanned: true });
  if (found.length) requestPass();
}

// ── Lifecycle ────────────────────────────────────────────────────────────────

export function stopPeerEngine() {
  generation++;
  clearTimeout(timer);
  clearTimeout(scanTimer);
  appSub?.remove();
  appSub = null;
  session = null;
  passing = null;
  passAgain = false;
  publish({ operations: [], scanned: false, loaded: false, address: null });
}

/** @param keys - the MAIN account's mnemonic and backend auth keys */
export async function startPeerEngine({
  mnemonic,
  contactsPrivateKey,
  publicKey,
}) {
  if (!mnemonic || !contactsPrivateKey || !publicKey) return;
  if (session?.mnemonic === mnemonic) {
    requestPass();
    return;
  }
  stopPeerEngine();
  const gen = generation;
  session = { mnemonic, contactsPrivateKey, publicKey };
  const [loaded, address] = await Promise.all([
    loadOperations(publicKey),
    getBaseAddress(mnemonic),
  ]);
  if (gen !== generation) return;
  publish({ ...loaded, address, loaded: true });
  appSub = AppState.addEventListener('change', s => {
    if (s === 'active') requestPass();
  });
  if (!state.scanned)
    scanTimer = setTimeout(
      () => discover().catch(() => {}),
      FIRST_SCAN_DELAY_MS,
    );
  requestPass();
}

// ── Actions ──────────────────────────────────────────────────────────────────

/**
 * Everything the user has to see before authorizing: the exact deposit, and
 * the most gas can cost. Checks the payee and moves nothing.
 * @param {bigint} amount - USDC micros the payee's payout is worth
 * @returns `amount` is what has to be sold for that, speed fee included
 */
export async function quotePayment({
  amount,
  kind,
  platform,
  currency,
  payee,
  premiumBps,
  split,
  method,
  priceMicrosPerSat,
  spendable,
  sparkAddress,
}) {
  if (!PAYMENT_APPS_ENABLED || !session || !state.loaded)
    throw baseError('NOT_READY');
  if (amount < MIN_SALE_MICROS) throw baseError('AMOUNT_TOO_SMALL');
  const sale = saleAmountFor(amount, premiumBps);
  const steps = await prepareSale({
    amount: sale,
    platform,
    currency,
    payee,
    premiumBps,
    singleBuyer: kind === 'send' && !split,
  });
  const fee = await withBaseSigner(session.mnemonic, signer =>
    previewFee(
      signer,
      steps.map(s => s.call),
      { previewFunds: sale + MAX_GAS_FEE_MICROS },
    ),
  );
  // Gas is paid minutes from now, in up to two operations. What is not used
  // stays on Base and is taken off the next payment's budget.
  const gasBudget = maxOf(fee * 3n, MIN_GAS_BUDGET);
  const free = await getFreeBalance();
  const spare = free < gasBudget ? free : gasBudget;
  const quote = await quoteFunding({
    need: sale + gasBudget - spare,
    method,
    priceMicrosPerSat,
    spendable,
    baseAddress: state.address,
    sparkAddress,
    auth: session,
  });
  return { quote, gasBudget, amount: sale };
}

/**
 * Starts a send or cash-out: saves it, then sends the one Spark deposit that
 * funds it. Rejects only when no money left the wallet.
 */
export async function startPayment({
  kind,
  platform,
  currencies,
  currency,
  payee,
  label,
  title,
  amount,
  payAmount,
  gasBudget,
  premiumBps,
  split,
  expectedReceive,
  etaSeconds,
  total,
  quote,
  walletMnemonic,
  accountId,
  sparkAddress,
}) {
  if (!PAYMENT_APPS_ENABLED || !session || !state.loaded)
    throw baseError('NOT_READY');
  if (Date.now() >= quote.expiresAt) throw baseError('QUOTE_EXPIRED');
  const op = newOperation({
    kind,
    phase: 'funding',
    platform,
    currencies,
    currency,
    payee,
    label,
    title,
    amount: amount.toString(),
    // `amount` is the USDC sold; this is what the user typed.
    payAmount: payAmount.toString(),
    gasBudget: gasBudget.toString(),
    premiumBps,
    split: !!split,
    expectedReceive,
    etaSeconds,
    total,
    funding: { ...quote, intentId: uuidv4(), accountId, sparkAddress },
  });
  sending.add(op.id);
  try {
    // Throws if it cannot be saved; nothing has been sent then.
    await addOperation(op).catch(err => {
      publish({ operations: state.operations.filter(o => o.id !== op.id) });
      throw err;
    });
    const sent = await sendFunding({
      funding: op.funding,
      mnemonic: walletMnemonic,
    });
    if (!sent?.didWork && sent?.outcome === 'failed') {
      await commit(state.operations.filter(o => o.id !== op.id)).catch(
        () => {},
      );
      throw baseError('NOT_SENT', sent.error);
    }
    if (sent?.didWork) {
      // The money left: from here a local failure only delays the engine,
      // which finds the same send again through its intent.
      await recordFunding(op, sparkIdFor(sent.payment)).catch(() => {});
    }
  } finally {
    sending.delete(op.id);
  }
  requestPass();
  return op.id;
}

/**
 * Asks for the money back. The engine acts on it at the next safe point: a
 * deposit that may still execute is resolved first, then withdrawn.
 * @param {'BTC'} [returnAsset] - set when the user has no Dollar balance
 * Throws RETURN_TOO_SMALL, changing nothing, if it could not reach the balance.
 */
export async function takeBack(id, returnAsset) {
  const canTakeBack = op => ['depositing', 'live'].includes(op?.phase);
  const op = getOperation(id);
  if (!canTakeBack(op)) return;
  await assertReturnable({ ...op, returnAsset: returnAsset ?? op.returnAsset });
  if (!canTakeBack(getOperation(id))) return;
  await patchOperation(id, {
    cancelRequested: true,
    ...(returnAsset ? { returnAsset } : {}),
    blocked: null,
    error: null,
    nextAt: 0,
  });
  requestPass();
}

export async function retry(id) {
  await patchOperation(id, { blocked: null, nextAt: 0 });
  requestPass();
}

/** Brings USDC that no payment is using back to the user's balance. */
export async function returnFreeBalance(returnAsset) {
  const running = state.operations.find(
    op => op.kind === 'sweep' && !isFinished(op),
  );
  if (running) return running.id;
  const op = newOperation({
    kind: 'sweep',
    ...(returnAsset ? { returnAsset } : {}),
    phase: 'returning',
    returningAt: Date.now(),
    amount: (await getFreeBalance()).toString(),
    gasBudget: '0',
  });
  await addOperation(op);
  requestPass();
  return op.id;
}

/** Records a Peer Pay order before its checkout is opened. */
export async function startBuy({ createOrder, ...fields }) {
  if (!session || !state.loaded) throw baseError('NOT_READY');
  const op = newOperation({ kind: 'buy', phase: 'checkout', ...fields });
  const { orderId, checkoutUrl } = await createOrder({
    operationId: op.id,
    destinationAddress: state.address,
    auth: session,
  });
  await addOperation({ ...op, orderId, checkoutUrl });
  requestPass();
  return { id: op.id, checkoutUrl };
}
