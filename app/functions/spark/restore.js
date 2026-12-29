import { querySparkHodlLightningPayments } from '.';
import { acquire } from './walletRuntime';
import { findSwapPayout } from './waitForSwapCompletion';
import {
  isStuckPendingLightning,
  markFullPassDone,
  getMigrationMarker,
  projectBreezPayments,
} from './paymentIngest';
import {
  bulkUpdateSparkTransactions,
  deleteUnpaidSparkLightningTransaction,
  getAllPendingSparkPayments,
  getBulkSparkTransactions,
  getAllUnpaidSparkLightningInvoices,
  getAllUnpaidHoldInvoicesFromTxs,
} from './transactions';
import fetchBackend from '../../../db/handleBackend';
import {
  BTC_TO_USDB_ROUTE,
  getSwap,
  resolveUnknownSwapDeposits,
  submitSwapDeposit,
} from './orchestraSwaps';
import { sparkIdFor } from './paymentMapper';
import { baseId } from './handleFlashnetTransferIds';
import i18next from 'i18next';

// Orchestra order states that end the order without delivering. None of them
// says where the funds are: only a verified refund row does.
const ORDER_FAILED_STATES = ['refunded', 'failed', 'expired'];

const parseDetails = d => {
  try {
    return typeof d === 'string' ? JSON.parse(d || '{}') : d || {};
  } catch {
    return {};
  }
};

// A backend refund id only labels a row the wallet itself holds: an incoming
// transfer (token ids may be stored as the bare hash). Swap rows also need the
// deposit's asset and at most the deposited amount (both in the source unit,
// as writeDepositLeg stores them); legacy quote rows don't carry that unit.
export async function findVerifiedRefundRow(refundTxId, deposit, accountId) {
  if (!refundTxId || typeof refundTxId !== 'string') return null;
  const ids = [...new Set([refundTxId, baseId(refundTxId)])];
  const rows = await getBulkSparkTransactions(ids, accountId);
  for (const id of ids) {
    const row = rows?.get?.(id);
    if (!row) continue;
    const d = parseDetails(row.details);
    if (d.direction !== 'INCOMING') continue;
    if (deposit.swapId) {
      if (!!d.isLRC20Payment !== !!deposit.isLRC20Payment) continue;
      const amount = Number(d.amount);
      if (!(amount > 0) || amount > Number(deposit.amount)) continue;
    }
    return row;
  }
  return null;
}

const PAGE_SIZE = 100;
// Breather between pages so a big history doesn't flood the SDK and SQLite.
const PAGE_PAUSE_MS = 400;
const SYNC_TIMEOUT_MS = 60000;
// Newest payments inspected by the pending-status sweep (local Breez DB read).
const PENDING_SWEEP_WINDOW = 100;

let isRestoringState = false;
// Latest restore requested while one was running: run it once afterwards so a
// balance commit that lands mid-restore (e.g. a spend from another device)
// still gets a pass that can see its payment.
let queuedRestore = null;
export async function fullRestoreSparkState(options) {
  if (isRestoringState) {
    queuedRestore = options;
    return;
  }
  try {
    return await runFullRestoreSparkState(options);
  } finally {
    const next = queuedRestore;
    queuedRestore = null;
    if (next) setTimeout(() => fullRestoreSparkState(next), PAGE_PAUSE_MS * 5);
  }
}

// Connect-time diff between Breez history and the Blitz table. Breez imports
// history silently on its first sync after a restart (no events), so this
// paged listPayments pass is what makes that history visible. Newest first;
// once a complete pass has happened, a page with nothing to write ends the run.
// Returns the number of rows written (false on failure, including an initial
// sync that could not reach Spark or rows that could not be saved).
async function runFullRestoreSparkState({
  isSendingPayment,
  mnemonic,
  identityPubKey,
  isInitialRestore = true,
}) {
  isRestoringState = true;
  try {
    const handle = await acquire(mnemonic, { mode: 'client', borrow: true });
    // Snapshot the pre-Breez DB marker BEFORE awaiting sync so early deposit
    // claims or sends cannot poison hadRows / newestRowAt.
    const marker = await getMigrationMarker(identityPubKey);
    // A timed-out sync still leaves the local Breez store readable.
    const sync = isInitialRestore ? await handle.sync(SYNC_TIMEOUT_MS) : null;
    const didSyncFail = !!(sync?.error || sync?.syncError);
    // Until a sync has landed, the local store can be empty or partial: it must
    // not count as the first full pass (that marker means "history is here").
    const isStoreSynced =
      !!handle.lastVerifiedAt?.() || (!!sync && !sync.timedOut && !didSyncFail);

    let lastWalk = marker.fullPassDone ? marker.fullWalk : null;
    let offset = 0;
    let written = 0;
    let reachedEnd = false;
    let newestTs = 0;
    let newerSeen = 0;
    let didWriteFail = false;
    for (;;) {
      const page = await handle.listPayments({ limit: PAGE_SIZE, offset });
      if (!page.length) {
        reachedEnd = true;
        break;
      }
      if (!offset) newestTs = page[0].timestamp;
      if (lastWalk) {
        newerSeen += page.filter(p => p.timestamp > lastWalk.newestTs).length;
      }
      const result = await projectBreezPayments(page, {
        accountId: identityPubKey,
        updateType: 'transactions',
        skipOutgoing: isSendingPayment,
      });
      written += result.written;
      // The database is failing, not a payment: stop here, the next pass retries.
      if (result.records.length > result.written) {
        didWriteFail = true;
        break;
      }
      offset += page.length;
      if (page.length < PAGE_SIZE) {
        reachedEnd = true;
        break;
      }
      if (lastWalk && result.records.length === 0) {
        const surplus = await handle.listPayments({
          limit: 1,
          offset: lastWalk.count + newerSeen,
        });
        if (!surplus.length) {
          // Store size confirmed: record it so the next pass compares from here.
          if (!isSendingPayment) {
            await markFullPassDone(identityPubKey, {
              count: lastWalk.count + newerSeen,
              newestTs,
            });
          }
          break;
        }
        lastWalk = null; // gap below: walk to the end
      }
      await new Promise(r => setTimeout(r, PAGE_PAUSE_MS));
    }
    // A pass that skipped sends is not full: later passes stop early once one
    // is, and would never get back to them.
    if (
      reachedEnd &&
      !isSendingPayment &&
      (marker.fullPassDone || isStoreSynced)
    ) {
      await markFullPassDone(identityPubKey, { count: offset, newestTs });
    }
    return (didSyncFail || didWriteFail) && !marker.fullPassDone
      ? false
      : written;
  } catch (err) {
    console.log('full restore spark state error', err);
    return false;
  } finally {
    isRestoringState = false;
  }
}

// Swap rows (runSwap) stay pending until the swap is terminal: a held or slow
// swap must not read as failed, and its refund must still be recorded. After
// the first minutes they're polled every 5 min, for up to 7 days.
const SWAP_POLL_MS = 5 * 60_000;
const SWAP_TRACK_MS = 7 * 24 * 60 * 60 * 1000;
const SWAP_RESUBMIT_MS = 5 * 60_000;
const lastSwapResubmit = new Map(); // swapId -> ms; in-memory is enough
function shouldRunSwapTick(runcount, lastRunTimestamp) {
  if (runcount < 10 || !lastRunTimestamp) return true;
  return Date.now() - lastRunTimestamp >= SWAP_POLL_MS;
}

function shouldRunOnThisTick(runcount, lastRunTimestamp) {
  if (runcount < 10) return true; // first 10 calls: let the 10s interval handle it naturally
  if (runcount > 22) return false; // after 21 calls, stop backoff and check every tick to avoid infinite backoff

  if (!lastRunTimestamp) return true;

  const backoffRun = runcount - 10; // 0-indexed backoff phase
  const backoffMs = Math.min(
    10_000 * Math.pow(2, backoffRun), // 10s, 20s, 40s, 80s...
    300_000, // cap at 5 minutes
  );

  return Date.now() - lastRunTimestamp >= backoffMs;
}

export async function checkFlashnetStablecoinStatusLogic(
  tx,
  contactsPrivateKey,
  publicKey,
  findPayout,
) {
  try {
    const details =
      typeof tx.details === 'string' ? JSON.parse(tx.details) : tx.details;
    if (!details?.isFlashnetStablecoin) return null;
    if (!details.swapId && !details.quoteId) return null;

    const runcount = details.runcount || 0;
    const isSwapRow = !!details.swapId;
    // Swap rows: give up (timeout marker) only after SWAP_TRACK_MS.
    const swapStartedAt = details.createdAt || details.time;
    const timedOut = isSwapRow
      ? !!swapStartedAt && Date.now() - swapStartedAt > SWAP_TRACK_MS
      : details.runcount === 21;
    // isOrchestraSwapFailed reads runcount > 20 as the timeout marker.
    const nextRuncount = timedOut ? Math.max(runcount + 1, 21) : runcount + 1;

    // Skip this tick if we haven't waited long enough
    if (
      isSwapRow
        ? !shouldRunSwapTick(runcount, details.lastRunTimestamp)
        : !shouldRunOnThisTick(runcount, details.lastRunTimestamp)
    )
      return null;

    let statusResult;
    if (details.swapId) {
      // Swaps started through runSwap: map the backend swap onto the quote
      // status shape so the finalize/refund-row logic below is shared.
      const swap = await getSwap({ swapId: details.swapId });
      // Deposit sent but no order yet: resubmit it (idempotent per tx).
      if (
        swap?.status === 'awaiting_deposit' &&
        details.sourceSparkAddress &&
        Date.now() - (lastSwapResubmit.get(details.swapId) || 0) >=
          SWAP_RESUBMIT_MS
      ) {
        lastSwapResubmit.set(details.swapId, Date.now());
        submitSwapDeposit({
          swapId: details.swapId,
          depositTxId: tx.sparkID,
          sourceAddress: details.sourceSparkAddress,
        }).catch(() => {});
      }
      // The local row id of an id-less payout (sparkIdFor: bare hash for the
      // USDB token payout), so it merges with the ingested row.
      const payout =
        !swap?.destinationTxId && swap?.status === 'completed' && findPayout
          ? await findPayout({
              amount: swap.amountOut,
              since: swapStartedAt,
              token: details.routeId === BTC_TO_USDB_ROUTE,
            }).catch(() => null)
          : null;
      statusResult =
        swap && !swap.error
          ? {
              status: swap.status,
              sparkTxHash:
                swap.destinationTxId || (payout ? sparkIdFor(payout) : null),
              refundTxHash: swap.refundTxId,
              swapAmountOut: swap.amountOut ?? null,
              swapFee: swap.fee?.amount ?? null,
              swapFeeAsset: swap.fee?.asset ?? null,
            }
          : swap;
    } else {
      statusResult = await fetchBackend(
        'checkFlashnetStablecoinStatus',
        {
          quoteId: details.quoteId,
          sourceSparkAddress: details.sourceSparkAddress,
          sparkTxHash: tx.sparkID,
        },
        contactsPrivateKey,
        publicKey,
      );
    }

    if (!statusResult || statusResult.error)
      return {
        id: tx.sparkID,
        paymentStatus: timedOut ? 'completed' : 'pending',
        paymentType: tx.paymentType,
        accountId: tx.accountId,
        details: {
          ...details,
          runcount: nextRuncount,
          lastRunTimestamp: Date.now(), // <-- persist when we last fetched
        },
      };

    // swapId and quoteId rows share one mapping: refunded / failed / expired
    // end the order. A refund id is only labeled once its row is verified
    // locally; until then the row stays pending (bounded by the timeout).
    let newStatus =
      statusResult.status === 'completed' || timedOut
        ? 'completed'
        : ORDER_FAILED_STATES.includes(statusResult.status)
        ? 'failed'
        : null;

    const refundId = statusResult.refundTxHash;
    if (newStatus === 'failed' && refundId && refundId !== tx.sparkID) {
      const refundRow = await findVerifiedRefundRow(
        refundId,
        details,
        tx.accountId,
      ).catch(() => null);
      if (refundRow) {
        await bulkUpdateSparkTransactions([
          {
            id: refundRow.sparkID,
            paymentStatus: refundRow.paymentStatus,
            paymentType: refundRow.paymentType,
            accountId: refundRow.accountId,
            updateOnly: true,
            details: {
              description: i18next.t('constants.stablecoinRefundReceived'),
            },
          },
        ]).catch(err =>
          console.error('Error updating refund tx description:', err),
        );
      } else {
        newStatus = null; // refund not landed yet: keep tracking
      }
    }

    // Swap rows (and quote rows waiting on a refund) record the tick so the
    // backoff applies.
    if (!newStatus)
      return isSwapRow || refundId
        ? {
            id: tx.sparkID,
            paymentStatus: 'pending',
            paymentType: tx.paymentType,
            accountId: tx.accountId,
            details: {
              ...details,
              runcount: nextRuncount,
              lastRunTimestamp: Date.now(),
            },
          }
        : null;

    // Only on a real backend 'completed': the runcount-21 timeout marker must
    // not fabricate a settled incoming row.
    if (
      details.sarFundingTx &&
      statusResult.status === 'completed' &&
      statusResult.sparkTxHash &&
      statusResult.sparkTxHash !== tx.sparkID
    ) {
      bulkUpdateSparkTransactions([
        {
          id: statusResult.sparkTxHash,
          paymentStatus: 'completed',
          paymentType: 'unknown',
          accountId: tx.accountId,
          details: {
            description: i18next.t(
              'screens.inAccount.sendAndReplace.acceptingDescription',
            ),
            isSARIncoming: true,
          },
        },
      ]).catch(err =>
        console.error('Error updating SAR incoming tx description:', err),
      );
    }

    return {
      id: tx.sparkID,
      paymentStatus: newStatus,
      paymentType: tx.paymentType,
      accountId: tx.accountId,
      details: {
        ...details,
        runcount: nextRuncount,
        lastRunTimestamp: Date.now(), // <-- persist when we last fetched
        // A real backend completion must never read as the runcount timeout
        // marker (isOrchestraSwapFailed).
        ...(statusResult.status === 'completed'
          ? { orchestraCompleted: true }
          : {}),
        ...(details.swapId && statusResult.status === 'completed'
          ? {
              swapAmountOut: statusResult.swapAmountOut,
              swapFee: statusResult.swapFee,
              swapFeeAsset: statusResult.swapFeeAsset ?? null,
              destinationTxId: statusResult.sparkTxHash ?? null,
            }
          : {}),
      },
    };
  } catch {
    return null;
  }
}

let isUpdatingSparkTxStatus = false;
// Resolves pending rows against Breez: direct lookup by payment id, plus the
// newest payments (catches legacy rows keyed by SSP request ids / txids), all
// through the same projection as live events. Applies the 16-day rule to
// outgoing Lightning rows that never resolve.
export const updateSparkTxStatus = async (
  mnemoninc,
  accountId,
  forceRefresh = false,
  contactsPrivateKey = null,
  publicKey = null,
) => {
  try {
    if (isUpdatingSparkTxStatus) {
      console.log('updateSparkTxStatus skipped: already running');
      return { shouldCheck: false };
    }
    isUpdatingSparkTxStatus = true;

    // Swap deposits not yet backed by a row (unknown send outcome, or a crash
    // between the send and the row write): write their row once the send
    // resolves, so the checker below can track them. Runs before the
    // empty-pending return: such a deposit has no pending row of its own yet.
    await resolveUnknownSwapDeposits(accountId).catch(err =>
      console.log('resolve unknown swap deposits error', err),
    );

    const { didWork, response } = await getAllPendingSparkPayments(accountId);

    // sparkIDs the DB currently reports as pending, threaded back so callers can
    // detect a stale in-memory "pending" row after a lost SPARK_TX_UPDATE event.
    // undefined when the DB read itself failed: callers skip the drift backstop.
    const pendingIds = didWork ? response.map(tx => tx.sparkID) : undefined;

    if (!response.length)
      return {
        updated: [],
        shouldCheck: true,
        pendingIds: didWork ? response : undefined,
      };

    const rows = response.map(row => ({
      row,
      details: JSON.parse(row.details || '{}'),
    }));
    const flashnetUpdates = [];

    // Stablecoin sends via Flashnet orchestration have their own checker.
    if (contactsPrivateKey && publicKey) {
      for (const { row, details } of rows) {
        if (!details.isFlashnetStablecoin) continue;
        const update = await checkFlashnetStablecoinStatusLogic(
          row,
          contactsPrivateKey,
          publicKey,
          // The order may report no payout id: find the payout locally.
          expected => findSwapPayout(mnemoninc, expected),
        );
        if (update) flashnetUpdates.push(update);
      }
    }

    const handle = await acquire(mnemoninc, { mode: 'client', borrow: true });
    const candidates = new Map();
    for (const { row, details } of rows) {
      if (details.isFlashnetStablecoin || details.isHoldInvoice) continue;
      // Incoming placeholders are resolved by the payment event itself.
      if (row.paymentType === 'unknown' && !details.amount) continue;
      try {
        const payment = await handle.getPayment(
          details.breezPaymentId || row.sparkID,
        );
        if (payment) candidates.set(payment.id, payment);
      } catch (err) {
        console.log('pending payment lookup error', row.sparkID, err);
      }
    }
    try {
      for (const payment of await handle.listPayments({
        limit: PENDING_SWEEP_WINDOW,
      })) {
        candidates.set(payment.id, payment);
      }
    } catch (err) {
      console.log('pending sweep list error', err);
    }

    const projected = await projectBreezPayments([...candidates.values()], {
      accountId,
      updateType: 'txStatusUpdate',
    });
    // Still pending after the sweep: apply the wedged-Lightning-send rule.
    const resolved = new Set(projected.records.map(r => r.tempId || r.id));
    const stuck = rows
      .filter(
        ({ row, details }) =>
          !resolved.has(row.sparkID) &&
          isStuckPendingLightning(
            details.direction,
            row.paymentType,
            row.paymentStatus,
            details.time ?? details.createdAt,
          ),
      )
      .map(({ row, details }) => ({
        id: row.sparkID,
        tempId: row.sparkID,
        paymentStatus: 'failed',
        paymentType: row.paymentType,
        accountId: row.accountId,
        details,
      }));

    const direct = [...flashnetUpdates, ...stuck];
    if (direct.length)
      await bulkUpdateSparkTransactions(direct, 'txStatusUpdate');

    const updatedTxs = [...projected.records, ...direct];
    return { updated: updatedTxs, shouldCheck: false, pendingIds };
  } catch (error) {
    console.error('Error in spark restore:', error);
    return { updated: [], shouldCheck: true };
  } finally {
    isUpdatingSparkTxStatus = false;
  }
};

export const checkHodlInvoicePaymentStatuses = async (
  mnemonic,
  identityPubKey,
) => {
  try {
    const [unpaidInvoices, pendingHoldInvoices] = await Promise.all([
      getAllUnpaidSparkLightningInvoices(),
      getAllUnpaidHoldInvoicesFromTxs(),
    ]);

    if (!unpaidInvoices?.length && !pendingHoldInvoices?.length) return;

    const holdInvoices = unpaidInvoices
      .map(inv => ({
        ...inv,
        details:
          typeof inv.details === 'string'
            ? JSON.parse(inv.details)
            : inv.details,
      }))
      .filter(inv => inv.details?.isHoldInvoice === true);

    if (!holdInvoices.length && !pendingHoldInvoices.length) return;

    const paymentHashes = [...holdInvoices, ...pendingHoldInvoices]
      .map(inv => inv.details.paymentHash)
      .filter(Boolean);

    const queryResult = await querySparkHodlLightningPayments({
      paymentHashes,
      mnemonic,
    });
    console.log(queryResult, 'query result');
    if (!queryResult.didWork || !queryResult?.paidPreimages?.length) return;

    const txsToAdd = [];
    const txsToUpdate = [];
    const idsToDelete = [];

    const unpaidByHash = new Map(
      holdInvoices
        .filter(inv => inv.details?.paymentHash)
        .map(inv => [inv.details.paymentHash, inv]),
    );

    const pendingByHash = new Map(
      pendingHoldInvoices
        .filter(inv => inv.details?.paymentHash)
        .map(inv => [inv.details.paymentHash, inv]),
    );

    for (const preimageRequest of queryResult.paidPreimages) {
      console.log(preimageRequest, 'reimagme requset in array');
      const hashHex =
        typeof preimageRequest.paymentHash === 'string'
          ? preimageRequest.paymentHash
          : Buffer.from(preimageRequest.paymentHash).toString('hex');

      // Check both lists for a match
      const matchFromUnpaid = unpaidByHash.get(hashHex);
      const matchFromPending = pendingByHash.get(hashHex);

      // Handle unpaid invoice matches (existing logic)
      if (matchFromUnpaid) {
        if (!preimageRequest.transferId) continue;

        if (preimageRequest.status === 0) {
          txsToAdd.push({
            id: preimageRequest.transferId,
            paymentStatus: 'pending',
            paymentType: 'lightning',
            accountId: identityPubKey,
            details: {
              amount: matchFromUnpaid.amount || preimageRequest.satValue,
              fee: 0,
              time: preimageRequest.createdTime
                ? new Date(preimageRequest.createdTime).getTime()
                : Date.now(),
              direction: 'INCOMING',
              description: matchFromUnpaid.description,
              isHoldInvoice: true,
              encryptedPreimage: matchFromUnpaid.details.encryptedPreimage,
              paymentHash: matchFromUnpaid.details.paymentHash,
              dateAddedToDb: Date.now(),
            },
          });
        }

        if (preimageRequest.status === 0 || preimageRequest.status === 2) {
          idsToDelete.push(matchFromUnpaid.sparkID);
        }
      }

      // Handle pending hold invoice matches (new logic)
      if (matchFromPending) {
        if (preimageRequest.status === 1) {
          txsToUpdate.push({
            id: matchFromPending.sparkID,
            paymentStatus: 'completed',
            paymentType: matchFromPending.paymentType,
            accountId: identityPubKey,
            details: {
              ...matchFromPending.details,
            },
          });
        } else if (preimageRequest.status === 2) {
          txsToUpdate.push({
            id: matchFromPending.sparkID,
            paymentStatus: 'failed',
            paymentType: matchFromPending.paymentType,
            accountId: identityPubKey,
            details: {
              ...matchFromPending.details,
            },
          });
        }
      }
    }

    const allTxChanges = [...txsToAdd, ...txsToUpdate];

    if (allTxChanges.length > 0) {
      await bulkUpdateSparkTransactions(allTxChanges);
    }

    for (const sparkID of idsToDelete) {
      await deleteUnpaidSparkLightningTransaction(sparkID);
    }
  } catch (err) {
    console.error('Error checking hold invoice payment statuses:', err);
  }
};
