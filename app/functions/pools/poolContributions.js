import EventEmitter from 'events';
import i18next from 'i18next';
import { addContributionWithTransaction } from '../../../db';
import { checkSendIntentStatus } from '../spark';
import {
  countSettleAttempt,
  deleteOpenContribution,
  getOpenContributions,
  markContributionPaid,
  openContribution,
  saveContributionLocal,
} from './poolsStorage';

export const poolContributionEmitter = new EventEmitter();
// An attempt ended or was refused: look up whatever is still open.
export const CONTRIBUTION_ATTEMPT_EVENT = 'POOL_CONTRIBUTION_ATTEMPT';
// A contribution reached the pool. Param: poolId.
export const CONTRIBUTION_RECORDED_EVENT = 'POOL_CONTRIBUTION_RECORDED';

// Contribution ids this app is paying right now: too early to judge them.
const sending = new Set();

// The money is in the pool's wallet. Stays saved until the pool counts it.
async function recordContribution(contribution) {
  const { contributionId, poolId, amount } = contribution;
  await markContributionPaid(contribution);
  await saveContributionLocal(contribution);
  if (!(await addContributionWithTransaction(poolId, contribution, amount))) {
    return false;
  }
  await deleteOpenContribution(contributionId);
  poolContributionEmitter.emit(CONTRIBUTION_RECORDED_EVENT, poolId);
  return true;
}

/**
 * Pays a contribution and records it with the pool. It is saved before
 * `send(intentId)` runs and only a definite failure takes it back, so a lost
 * reply or an app kill can still be settled later. Throws, without sending,
 * while an earlier payment to this pool has an unknown result.
 */
export async function payPoolContribution(contribution, send) {
  const { contributionId } = contribution;
  sending.add(contributionId);
  try {
    if (!(await openContribution(contribution))) {
      throw new Error(
        i18next.t('screens.inAccount.confirmTxPage.statusUnknownMessage'),
      );
    }
    const result = await send(contributionId);
    if (result.didWork) {
      await recordContribution({
        ...contribution,
        amount: result.amountOutSats,
      });
    } else if (result.outcome !== 'unknown') {
      await deleteOpenContribution(contributionId);
    }
    return result;
  } finally {
    sending.delete(contributionId);
    poolContributionEmitter.emit(CONTRIBUTION_ATTEMPT_EVENT);
  }
}

/**
 * Looks up what became of a saved contribution; never sends. Resolves true once
 * there is nothing left to do: recorded with the pool, known to have never been
 * paid, or out of attempts.
 */
export async function settleContribution({ contribution, paid }) {
  const { contributionId } = contribution;
  if (sending.has(contributionId)) return false;
  if (!(await countSettleAttempt(contributionId))) return true;
  if (paid) return recordContribution(contribution);

  const { status, payment } = await checkSendIntentStatus({
    intentId: contributionId,
  });
  if (status === 'completed') {
    return recordContribution({
      ...contribution,
      amount: Number(payment.amount),
    });
  }
  if (status === 'failed') {
    await deleteOpenContribution(contributionId);
    return true;
  }
  return false;
}

/**
 * Settles every saved contribution it can. Resolves true only when a fresh read
 * finds none, so a failed read or delete is tried again too.
 */
export async function settleOpenContributions() {
  const open = await getOpenContributions();
  await Promise.allSettled(open.map(settleContribution));
  return open.length === 0;
}
