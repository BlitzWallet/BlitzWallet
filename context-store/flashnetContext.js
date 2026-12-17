import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  USD_ASSET_ADDRESS,
  swapBitcoinToToken,
  currentPriceAinBToPriceDollars,
  addActiveSwap,
  removeActiveSwap,
  savePendingSwapConfirmation,
  completeSwapConfirmation,
  retryPendingSwapConfirmations,
  SEND_AMOUNT_INCREASE_BUFFER,
} from '../app/functions/spark/flashnet';
import { useAppStatus } from './appStatus';
import { useSparkWallet } from './sparkContext';
import { useActiveCustodyAccount } from './activeAccount';
import {
  checkSendIntentStatus,
  getSingleTxDetails,
  getSparkPaymentStatus,
} from '../app/functions/spark';
import {
  BTC_TO_USDB_ROUTE,
  USDB_TO_BTC_ROUTE,
  getSwap,
  getSwapRoutes,
  setSwapMarketPrice,
} from '../app/functions/spark/orchestraSwaps';
import { useKeysContext } from './keys';
import {
  bulkUpdateSparkTransactions,
  deleteUnpaidSparkLightningTransaction,
  getBulkSparkTransactions,
  flashnetAutoSwapsEventListener,
  getPendingAutoSwaps,
  getSingleSparkLightningRequest,
  HANDLE_FLASHNET_AUTO_SWAP,
  updateSparkTransactionDetails,
} from '../app/functions/spark/transactions';
import {
  ensureLinksLoaded,
  isFlashnetTransfer,
} from '../app/functions/spark/handleFlashnetTransferIds';
import { useAuthContext } from './authContext';
import { useNodeContext } from './nodeContext';
import { isFreshRate, RATE_MAX_INPUT_AGE_MS } from '../app/functions/money';
import { getLocalStorageItem, setLocalStorageItem } from '../app/functions';

const FlashnetContext = createContext(null);
const MAX_SWAP_RETRIES = 10;

// Swap limits refresh/retry cadence.
const ROUTES_REFRESH_MS = 60_000;
const ROUTES_RETRY_MS = 30_000;

const DEPOSIT_GRACE_MS = 10 * 60_000;
const AUTO_SWAP_TRACK_MS = 7 * 24 * 60 * 60 * 1000;
const REFUND_CLOCK_SKEW_MS = 60_000;

const verifiedRefundRow = async (swap, details) => {
  const refundId = swap.refundTxId;
  if (!refundId || typeof refundId !== 'string') return null;
  if ((details.autoSwapRefundIds || []).includes(refundId)) return null;
  const deposited = Number(details.autoSwapAmountIn);
  if (!(deposited > 0) || !details.autoSwapQuotedAt) return null;
  const row = (await getBulkSparkTransactions([refundId]))?.get?.(refundId);
  if (!row || row.paymentStatus !== 'completed') return null;
  let d;
  try {
    d = JSON.parse(row.details || '{}');
  } catch {
    return null;
  }
  const amount = Number(d.amount);
  if (
    d.direction !== 'INCOMING' ||
    d.isLRC20Payment ||
    !(amount > 0) ||
    amount > deposited ||
    !(Number(d.time) >= details.autoSwapQuotedAt - REFUND_CLOCK_SKEW_MS) ||
    (d.autoSwapRefundFor && d.autoSwapRefundFor !== details.autoSwapId)
  ) {
    return null;
  }
  return row;
};

export const resolveRecordedAutoSwap = async (sparkID, details) => {
  const swap = await getSwap({ swapId: details.autoSwapId });
  if (!swap || swap.error) return false; // unknown: ask again next tick
  const done = async () => {
    await updateSparkTransactionDetails(sparkID, {
      completedSwaptoUSD: true,
      swapExecuting: false,
    });
    return false;
  };
  const retry = async (extra = {}) => {
    const saved = await updateSparkTransactionDetails(sparkID, {
      autoSwapId: null,
      autoSwapExpiresAt: null,
      autoSwapDepositTxId: null,
      autoSwapIntentId: null,
      autoSwapAmountIn: null,
      autoSwapQuotedAt: null,
      swapExecuting: false,
      ...extra,
    });
    return saved !== false;
  };
  const expiresAt = Number(details.autoSwapExpiresAt) || 0;
  // No proof either way for too long: stop asking, never re-swap.
  const waitOrGiveUp = () =>
    Date.now() > expiresAt + AUTO_SWAP_TRACK_MS ? done() : false;

  // Delivered, or ended with the funds held/returned by the service: this
  // receive is never swapped again on the remote word alone.
  if (['completed', 'failed', 'expired'].includes(swap.status)) return done();

  if (swap.status === 'refunded') {
    const row = await verifiedRefundRow(swap, details);
    if (!row) return waitOrGiveUp();
    // Claim the refund so no other receive's swap can count it too.
    try {
      await bulkUpdateSparkTransactions([
        {
          id: row.sparkID,
          paymentStatus: row.paymentStatus,
          paymentType: row.paymentType,
          accountId: row.accountId,
          updateOnly: true,
          details: { autoSwapRefundFor: details.autoSwapId },
        },
      ]);
    } catch {
      return false;
    }
    return retry({
      autoSwapRefundIds: [
        ...(details.autoSwapRefundIds || []),
        swap.refundTxId,
      ],
    });
  }

  if (swap.status === 'awaiting_deposit') {
    // A recorded deposit is the poller's (it resubmits it to the service).
    if (details.autoSwapDepositTxId) return false;
    // The deposit may still be in flight until well past the quote's expiry.
    if (Date.now() <= expiresAt + DEPOSIT_GRACE_MS) return false;
    // Quotes recorded before deposits carried an intent id can't be proven.
    if (!details.autoSwapIntentId) return done();
    const { status } = await checkSendIntentStatus({
      intentId: details.autoSwapIntentId,
    });
    // The intent row is written before any send, in the same database as this
    // request, so 'failed' (abandoned / never sent) proves nothing left.
    if (status === 'failed') return retry();
    // The deposit left but the service has no order: resolveUnknownSwapDeposits
    // writes its row and the poller resubmits it. Never send again.
    if (status === 'completed' || status === 'pending') return done();
    return waitOrGiveUp(); // unknown: keep the evidence, ask again
  }
  return false; // processing / refunding: wait
};

export function FlashnetProvider({ children }) {
  const { currentWalletMnemoinc } = useActiveCustodyAccount();
  const { appState } = useAppStatus();
  const { sparkInformation, sparkInfoRef } = useSparkWallet();
  const { contactsPrivateKey, publicKey } = useKeysContext();
  const { usdFiatStats } = useNodeContext();
  // The swap price is the USD rate nodeContext already loads (and caches) for
  // every user, so it never waits on the slower swap limits.
  const poolInfo = useMemo(
    () =>
      isFreshRate(usdFiatStats, 'USD', Date.now(), RATE_MAX_INPUT_AGE_MS)
        ? {
            currentPriceAInB: usdFiatStats.value / 100,
            fetchedAt: usdFiatStats.fetchedAt,
          }
        : {},
    [usdFiatStats],
  );
  const [swapLimits, setSwapLimits] = useState({ usd: 1.03, bitcoin: 1030 });
  const swapLimitsRef = useRef(swapLimits);
  const limitsFreshRef = useRef(false);
  const poolInfoRef = useRef({});
  const currentWalletMnemoincRef = useRef(currentWalletMnemoinc);

  const triggeredSwapsRef = useRef(new Set());

  const swapMonitorIntervalRef = useRef(null);
  const retryTimeoutRef = useRef(null);

  const { authResetkey } = useAuthContext();
  const authResetKeyRef = useRef(authResetkey);
  const isInitialLoad = useRef(true);

  const SWAP_MONITOR_INTERVAL = 30_000;

  useEffect(() => {
    authResetKeyRef.current = authResetkey;
  }, [authResetkey]);

  useEffect(() => {
    currentWalletMnemoincRef.current = currentWalletMnemoinc;
  }, [currentWalletMnemoinc]);

  useEffect(() => {
    poolInfoRef.current = poolInfo;
  }, [poolInfo]);

  useEffect(() => {
    swapLimitsRef.current = swapLimits;
  }, [swapLimits]);

  // Seed limits from the last session's cache until the first fresh load lands.
  useEffect(() => {
    getLocalStorageItem('swapLimits')
      .then(saved => {
        const cached = JSON.parse(saved);
        if (cached?.usd > 0 && cached?.bitcoin > 0 && !limitsFreshRef.current) {
          setSwapLimits(cached);
        }
      })
      .catch(console.warn);
  }, []);

  useEffect(() => {
    if (retryTimeoutRef.current) {
      clearTimeout(retryTimeoutRef.current);
      retryTimeoutRef.current = null;
    }

    if (
      appState === 'active' &&
      sparkInformation.didConnect &&
      currentWalletMnemoincRef.current &&
      poolInfo?.currentPriceAInB
    ) {
      // Delay to ensure everything is initialized
      const capturedAuthKey = authResetKeyRef.current;

      retryTimeoutRef.current = setTimeout(() => {
        // Check if auth has changed before executing
        if (capturedAuthKey !== authResetKeyRef.current) {
          console.log('[Flashnet] Auth changed, skipping retry confirmations');
          return;
        }

        retryPendingSwapConfirmations(
          currentWalletMnemoincRef.current,
          sparkInfoRef,
        );
      }, 3000);
    }

    return () => {
      if (retryTimeoutRef.current) {
        clearTimeout(retryTimeoutRef.current);
        retryTimeoutRef.current = null;
      }
    };
  }, [appState, sparkInformation.didConnect, poolInfo?.currentPriceAInB]);

  const handleAutoSwap = async (sparkRequestID, retryCount = 0) => {
    let outboundTransferId;
    try {
      const MAX_RETRIES = 7;
      const RETRY_DELAY = 2000;
      console.log('Auto-swap triggered for sparkRequestID:', sparkRequestID);
      if (triggeredSwapsRef.current.has(sparkRequestID)) {
        console.warn(
          'Auto-swap already triggered for sparkRequestID:',
          sparkRequestID,
        );
        return;
      } else {
        triggeredSwapsRef.current.add(sparkRequestID);
      }

      await updateSparkTransactionDetails(sparkRequestID, {
        swapExecuting: true,
        lastSwapAttempt: Date.now(),
      });

      // Get the lightning request
      const lightningRequest = await getSingleSparkLightningRequest(
        sparkRequestID,
      );

      console.log(
        'found saved lightning requset invoice for',
        lightningRequest,
      );

      if (!lightningRequest) {
        console.error('Lightning request not found');
        triggeredSwapsRef.current.delete(sparkRequestID);
        await updateSparkTransactionDetails(sparkRequestID, {
          swapExecuting: false,
        });
        return;
      }

      // A recorded quote may already hold this payment's deposit: only the
      // monitor (which asks the swap service first) may act on it.
      if (lightningRequest.details?.autoSwapId) {
        console.warn('Auto-swap already quoted, leaving it to the monitor');
        triggeredSwapsRef.current.delete(sparkRequestID);
        await updateSparkTransactionDetails(sparkRequestID, {
          swapExecuting: false,
        });
        return;
      }

      // Check if we have the finalSparkID
      if (!lightningRequest.details?.finalSparkID) {
        console.error('No finalSparkID found in lightning request');
        triggeredSwapsRef.current.delete(sparkRequestID);
        await updateSparkTransactionDetails(sparkRequestID, {
          swapExecuting: false,
        });
        return;
      }

      // Get the transaction details
      const txDetails = await getSingleTxDetails(
        currentWalletMnemoincRef.current,
        lightningRequest.details.finalSparkID,
      );

      if (!txDetails) {
        console.error('Transaction details not found');
        triggeredSwapsRef.current.delete(sparkRequestID);
        await updateSparkTransactionDetails(sparkRequestID, {
          swapExecuting: false,
        });
        return;
      }

      const status = getSparkPaymentStatus(txDetails.status);

      // Check if payment is settled
      if (status !== 'completed') {
        console.log('Payment not yet settled, status:', status);

        // Retry logic
        if (retryCount < MAX_RETRIES) {
          setTimeout(() => {
            triggeredSwapsRef.current.delete(sparkRequestID);
            handleAutoSwap(sparkRequestID, retryCount + 1);
          }, RETRY_DELAY);
          return;
        } else {
          console.error('Max retries reached, payment still not settled');
          triggeredSwapsRef.current.delete(sparkRequestID);
          await updateSparkTransactionDetails(sparkRequestID, {
            swapExecuting: false,
          });
          return;
        }
      }

      const userRequest = txDetails.userRequest;
      const invoice = userRequest ? userRequest.invoice?.encodedInvoice : '';

      // Get the amount in sats
      const amountSats = txDetails.totalValue;

      if (
        !amountSats ||
        amountSats <= 0 ||
        amountSats < swapLimitsRef.current.bitcoin
      ) {
        console.error('Invalid amount for swap');
        triggeredSwapsRef.current.delete(sparkRequestID);
        deleteUnpaidSparkLightningTransaction(sparkRequestID);

        const tx = {
          id: lightningRequest.details?.finalSparkID,
          accountId: sparkInfoRef.current.identityPubKey,
          paymentStatus: 'pending',
          paymentType: 'lightning',
          details: {
            performSwaptoUSD: false,
          },
        };
        await bulkUpdateSparkTransactions([tx]);
        return;
      }

      // Check if we have pool info
      const currentPoolInfo = poolInfoRef.current;
      if (!currentPoolInfo?.currentPriceAInB) {
        console.error('Swap price not available');
        triggeredSwapsRef.current.delete(sparkRequestID);
        await updateSparkTransactionDetails(sparkRequestID, {
          swapExecuting: false,
        });
        return;
      }

      console.log('Executing auto-swap:', {
        amount: amountSats,
      });

      await updateSparkTransactionDetails(sparkRequestID, {
        swapInitiated: true,
        swapAmount: amountSats,
      });

      // Execute the swap. The quote and the deposit's send-intent id are
      // recorded on the request before any funds move, so a restart can prove
      // whether the deposit left (resolveRecordedAutoSwap) and never re-swaps
      // a deposited payment.
      const result = await swapBitcoinToToken(
        currentWalletMnemoincRef.current,
        {
          tokenAddress: USD_ASSET_ADDRESS,
          amountSats: amountSats,
          // No user reviewed this quote: bind it to the fresh market rate.
          marketGuard: true,
          onQuote: async (swap, { depositIntentId } = {}) => {
            const saved = await updateSparkTransactionDetails(sparkRequestID, {
              autoSwapId: swap.swapId,
              autoSwapExpiresAt: swap.expiresAt,
              autoSwapIntentId: depositIntentId ?? null,
              autoSwapAmountIn: swap.amountIn,
              autoSwapQuotedAt: Date.now(),
            });
            if (!saved) throw new Error('could not record auto-swap quote');
          },
          onDeposit: depositTxId =>
            updateSparkTransactionDetails(sparkRequestID, {
              autoSwapDepositTxId: depositTxId,
            }),
        },
      );

      if (result.didWork && result.swap) {
        outboundTransferId = result.swap.outboundTransferId;
        addActiveSwap(result.swap.outboundTransferId);
        savePendingSwapConfirmation(sparkRequestID, outboundTransferId);
        await updateSparkTransactionDetails(lightningRequest.sparkID, {
          completedSwaptoUSD: true,
          swapExecuting: false,
          swapRetryCount: 0,
        });

        console.log('Auto-swap completed successfully:', {
          amountOut: result.swap.amountOut,
          executionPrice: result.swap.executionPrice,
        });

        const success = await completeSwapConfirmation(
          sparkRequestID,
          outboundTransferId,
          lightningRequest,
          txDetails,
          result,
          invoice,
          currentWalletMnemoincRef.current,
          sparkInfoRef,
        );

        if (!success) {
          console.warn(
            '[Auto-swap] Confirmation failed, will retry on next load',
          );
        }
      } else if (result.pending) {
        // The deposit left the wallet and the swap is still processing. Retrying
        // would swap the same funds twice: stop retrying this payment (the
        // deposit row is finalized by the swap status poller).
        console.warn('Auto-swap still processing, not retrying');
        // Link the receive to the swap once the poller records it completed.
        await savePendingSwapConfirmation(sparkRequestID, null, result.swapId);
        await updateSparkTransactionDetails(sparkRequestID, {
          completedSwaptoUSD: true,
          swapExecuting: false,
        });
      } else {
        console.error('Auto-swap failed:', result.error);

        // Not executing any more. Only a run that reports provably no deposit
        // (fundsMoved === false) forgets the quote so the monitor retries;
        // otherwise (funds moved, or an unexpected error with no verdict) the
        // quote stays and the monitor needs proof before any retry.
        await updateSparkTransactionDetails(sparkRequestID, {
          swapExecuting: false,
          ...(result.fundsMoved === false
            ? {
                autoSwapId: null,
                autoSwapExpiresAt: null,
                autoSwapIntentId: null,
                autoSwapAmountIn: null,
                autoSwapQuotedAt: null,
              }
            : {}),
        });

        triggeredSwapsRef.current.delete(sparkRequestID);
      }
    } catch (error) {
      console.error('Error in auto-swap handler:', error);
      if (outboundTransferId) {
        removeActiveSwap(outboundTransferId);
      }
      // Mark as failed but not executing
      try {
        await updateSparkTransactionDetails(sparkRequestID, {
          swapExecuting: false,
        });
      } catch (updateError) {
        console.error('Failed to update swap status:', updateError);
      }

      triggeredSwapsRef.current.delete(sparkRequestID);
    }
  };

  // Monitor for stuck/failed swaps that need retry
  const runPendingSwapsMonitor = async () => {
    try {
      if (appState !== 'active') return;
      if (!sparkInformation.didConnect) return;
      if (!currentWalletMnemoincRef.current) return;
      if (!poolInfoRef.current?.currentPriceAInB) return;

      console.log('[Pending Swaps Monitor] Checking for stuck swaps...');

      // Link receives whose swap finished since the last tick (no-op when none).
      await retryPendingSwapConfirmations(
        currentWalletMnemoincRef.current,
        sparkInfoRef,
      );

      const pendingSwaps = await getPendingAutoSwaps();

      if (!pendingSwaps || pendingSwaps.length === 0) {
        return;
      }

      console.log(
        `[Pending Swaps Monitor] Found ${pendingSwaps.length} pending swap(s)`,
      );

      for (const swapRequest of pendingSwaps) {
        const sparkID = swapRequest.sparkID;
        const details = swapRequest.details || {};
        const finalSparkID = details.finalSparkID;

        // Skip if already in our triggered set (currently processing)
        if (triggeredSwapsRef.current.has(sparkID)) {
          console.log(
            `[Pending Swaps Monitor] Swap ${sparkID} already processing`,
          );
          continue;
        }

        // Handle payments already swapped but have not been removed from db yet
        if (details.completedSwaptoUSD || isFlashnetTransfer(finalSparkID)) {
          console.warn(
            `[Pending Swaps Monitor] Blocking already completed swaps`,
          );
          continue;
        }

        if (details.autoSwapId) {
          let retry = false;
          try {
            retry = await resolveRecordedAutoSwap(sparkID, details);
          } catch (err) {
            console.warn('[Pending Swaps Monitor] resolve failed', err);
          }
          if (!retry) continue;
          details.swapExecuting = false;
        }

        const currentRetries = details.swapRetryCount || 0;
        if (currentRetries >= MAX_SWAP_RETRIES) {
          console.error(
            `[Pending Swaps Monitor] Swap ${sparkID} exceeded max retries (${MAX_SWAP_RETRIES}), cleaning up`,
          );

          // Delete the lightning request
          await deleteUnpaidSparkLightningTransaction(sparkID);

          // Update the final transaction to remove swap flags if it exists
          if (finalSparkID) {
            const tx = {
              id: finalSparkID,
              accountId: sparkInfoRef.current.identityPubKey,
              paymentStatus: 'completed',
              paymentType: 'lightning',
              details: {
                performSwaptoUSD: false,
              },
            };
            await bulkUpdateSparkTransactions([tx]);
          }

          continue;
        }

        // Handle swaps marked as executing (potential orphaned state from app closure)
        if (details.swapExecuting) {
          const lastAttempt = details.lastSwapAttempt || 0;
          const timeSinceAttempt = Date.now() - lastAttempt;
          const EXECUTION_TIMEOUT = 2 * 60 * 1000; // 2 minutes

          console.log(
            `[Pending Swaps Monitor] Swap ${sparkID} marked as executing`,
          );

          if (isFlashnetTransfer(finalSparkID)) {
            console.log(
              `[Pending Swaps Monitor] Swap ${sparkID} was already completed, marking as such`,
            );
            await updateSparkTransactionDetails(sparkID, {
              completedSwaptoUSD: true,
              swapExecuting: false,
            });
            continue;
          }

          // If it's been executing for too long, it's orphaned - reset and retry
          if (timeSinceAttempt > EXECUTION_TIMEOUT) {
            console.log(
              `[Pending Swaps Monitor] Swap ${sparkID} execution timeout, resetting and retrying`,
            );
            await updateSparkTransactionDetails(sparkID, {
              swapExecuting: false,
              swapRetryCount: currentRetries + 1,
            });
          } else {
            // Still within execution window, skip for now
            console.log(
              `[Pending Swaps Monitor] Swap ${sparkID} still within execution window`,
            );
            continue;
          }
        } else {
          await updateSparkTransactionDetails(sparkID, {
            swapRetryCount: currentRetries + 1,
          });
        }

        console.log(`[Pending Swaps Monitor] Retrying swap ${sparkID}`);

        // Trigger the swap
        handleAutoSwap(sparkID);

        // Add delay between retries to avoid overwhelming the system
        await new Promise(res => setTimeout(res, 1000));
      }
    } catch (err) {
      console.error('[Pending Swaps Monitor] error:', err);
    }
  };

  const startPendingSwapsMonitor = () => {
    if (swapMonitorIntervalRef.current) return;

    const capturedAuthKey = authResetKeyRef.current;

    runPendingSwapsMonitor(); // immediate pass

    swapMonitorIntervalRef.current = setInterval(async () => {
      // Check if auth has changed
      if (capturedAuthKey !== authResetKeyRef.current) {
        console.log('[Pending Swaps Monitor] Auth changed, stopping monitor');
        stopPendingSwapsMonitor();
        return;
      }

      await runPendingSwapsMonitor();
    }, SWAP_MONITOR_INTERVAL);
  };

  const stopPendingSwapsMonitor = () => {
    if (!swapMonitorIntervalRef.current) return;

    clearInterval(swapMonitorIntervalRef.current);
    swapMonitorIntervalRef.current = null;
  };

  // Set up the auto-swap event listener
  useEffect(() => {
    flashnetAutoSwapsEventListener.on(
      HANDLE_FLASHNET_AUTO_SWAP,
      handleAutoSwap,
    );

    // Load linked legs (and migrate the legacy set) for the swap-leg checks.
    ensureLinksLoaded().catch(console.warn);

    return () => {
      flashnetAutoSwapsEventListener.off(
        HANDLE_FLASHNET_AUTO_SWAP,
        handleAutoSwap,
      );
    };
  }, []);

  useEffect(() => {
    if (
      appState === 'active' &&
      sparkInformation.didConnect &&
      poolInfo?.currentPriceAInB
    ) {
      startPendingSwapsMonitor();
    } else {
      stopPendingSwapsMonitor();
    }

    return stopPendingSwapsMonitor;
  }, [appState, sparkInformation.didConnect, poolInfo?.currentPriceAInB]);

  useEffect(() => {
    setSwapMarketPrice(poolInfo.currentPriceAInB, poolInfo.fetchedAt);
  }, [poolInfo]);

  useEffect(() => {
    if (appState !== 'active' || !contactsPrivateKey || !publicKey) return;
    let cancelled = false;
    let timer;
    async function load() {
      const response = await getSwapRoutes();
      if (cancelled) return;
      const ok = Array.isArray(response?.routes);
      if (ok) {
        const usdRoute = response.routes.find(r => r.id === USDB_TO_BTC_ROUTE);
        const btcRoute = response.routes.find(r => r.id === BTC_TO_USDB_ROUTE);
        if (usdRoute && btcRoute) {
          const limits = {
            usd: parseFloat(
              (
                (Number(usdRoute.minAmountIn) / 1000000) *
                SEND_AMOUNT_INCREASE_BUFFER
              ).toFixed(2),
            ),
            bitcoin: Math.round(
              Number(btcRoute.minAmountIn) * SEND_AMOUNT_INCREASE_BUFFER,
            ),
          };
          limitsFreshRef.current = true;
          setSwapLimits(limits);
          setLocalStorageItem('swapLimits', JSON.stringify(limits));
        }
      }
      timer = setTimeout(load, ok ? ROUTES_REFRESH_MS : ROUTES_RETRY_MS);
    }
    load();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [appState, contactsPrivateKey, publicKey]);

  const swapUSDPriceDollars = useMemo(() => {
    return currentPriceAinBToPriceDollars(poolInfo?.currentPriceAInB);
  }, [poolInfo?.currentPriceAInB]);

  // Clean up all intervals and timeouts when auth resets
  useEffect(() => {
    if (isInitialLoad.current) {
      isInitialLoad.current = false;
      return;
    }
    console.log('[Flashnet] Auth reset detected, cleaning up all processes');

    stopPendingSwapsMonitor();

    if (retryTimeoutRef.current) {
      clearTimeout(retryTimeoutRef.current);
      retryTimeoutRef.current = null;
    }

    // Clear triggered swaps set
    triggeredSwapsRef.current.clear();

    currentWalletMnemoincRef.current = null;
  }, [authResetkey]);

  const contextValue = useMemo(() => {
    return {
      poolInfo,
      // poolInfoRef.current is only updated in an effect after this render,
      // so it would hand consumers the previous price.
      poolInfoRef: poolInfo,
      swapLimits,
      swapUSDPriceDollars,
    };
  }, [poolInfo, swapLimits, swapUSDPriceDollars]);

  return (
    <FlashnetContext.Provider value={contextValue}>
      {children}
    </FlashnetContext.Provider>
  );
}

export const useFlashnet = () => useContext(FlashnetContext);
