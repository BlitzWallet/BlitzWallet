// ============================================
// FLASHNET SWAP & LIGHTNING PAYMENT FUNCTIONS
// BTC <-> USDB swaps run through the Blitz backend (see orchestraSwaps.js).
// ============================================

import {
  getSparkAddress,
  getSingleTxDetails,
  getSparkLightningPaymentStatus,
  sendSparkTokens,
} from '.';
import { getPublicKey } from 'nostr-tools';
import i18next from 'i18next';
import { USDB_TOKEN_ID } from '../../constants';
import { isFlashnetTransfer, linkTxs } from './handleFlashnetTransferIds';
import { getLocalStorageItem, setLocalStorageItem } from '../localStorage';
import {
  bulkUpdateSparkTransactions,
  getSparkTransactionBySparkId,
  getSwapHistoryTransactions,
} from './transactions';
import { getSparkIdentityPublicKey } from '../gift/deriveGiftWallet';
import { decode } from '../decodeBolt11';
import fetchBackend from '../../../db/handleBackend';
import { privateKeyFromSeedWords } from '../nostrCompatability';
import {
  getLightningInvoiceAmountSats,
  isUsableOrchestraQuote,
  mapOrchestraQuoteToLightningQuote,
  normalizeOrchestraBackendError,
} from './orchestraLightning';
import {
  BTC_TO_USDB_ROUTE,
  USDB_TO_BTC_ROUTE,
  estimateSwap,
  getSwapMarketPrice,
  isSparkDepositAddress,
  runSwap,
} from './orchestraSwaps';

// ============================================
// CONSTANTS & PURE UTILITIES
// ============================================
import {
  BTC_ASSET_ADDRESS,
  USD_ASSET_ADDRESS,
  FLASHNET_POOL_IDENTITY_KEY,
  DEFAULT_SLIPPAGE_BPS,
  SEND_AMOUNT_INCREASE_BUFFER,
  DEFAULT_MAX_SLIPPAGE_BPS,
  INTEGRATOR_FEE,
  INTEGRATOR_FEE_BPS,
  SWAP_FEE_BUFFER_BPS,
  satsToDollars,
  dollarsToSats,
  calculateFlashnetAmountIn,
  convertToDecimals,
  dollarsToMicros,
  microsToDollars,
  microsToSats,
} from './swapAmountUtils';

export {
  BTC_ASSET_ADDRESS,
  USD_ASSET_ADDRESS,
  FLASHNET_POOL_IDENTITY_KEY,
  DEFAULT_SLIPPAGE_BPS,
  SEND_AMOUNT_INCREASE_BUFFER,
  DEFAULT_MAX_SLIPPAGE_BPS,
  INTEGRATOR_FEE,
  INTEGRATOR_FEE_BPS,
  SWAP_FEE_BUFFER_BPS,
  satsToDollars,
  dollarsToSats,
  calculateFlashnetAmountIn,
  convertToDecimals,
  dollarsToMicros,
  microsToDollars,
  microsToSats,
};

// ============================================
// SWAP SIMULATION & EXECUTION (backend / Orchestra)
// ============================================

const routeIdFor = (assetInAddress, assetOutAddress) => {
  if (
    assetInAddress === BTC_ASSET_ADDRESS &&
    assetOutAddress === USD_ASSET_ADDRESS
  )
    return BTC_TO_USDB_ROUTE;
  if (
    assetInAddress === USD_ASSET_ADDRESS &&
    assetOutAddress === BTC_ASSET_ADDRESS
  )
    return USDB_TO_BTC_ROUTE;
  return null;
};

const SWAP_ERROR_KEYS = {
  // amounts / liquidity
  amount_too_small: 'amountTooSmallError',
  amount_too_large: 'amountTooLargeError',
  amount_exceeds_liquidity: 'noLiquidity',
  insufficient_liquidity: 'noLiquidity',
  slippage_exceeded: 'slippageError',
  price_impact_too_high: 'slippageError',
  // auth
  not_authenticated: 'authenticationError',
  unauthorized: 'authenticationError',
  auth_required: 'authenticationError',
  // temporary unavailability
  backend_unreachable: 'serviceUnavailableDesc',
  unavailable: 'serviceUnavailableDesc',
  rate_limited: 'serviceUnavailableDesc',
  service_unavailable: 'serviceUnavailableDesc',
  internal_error: 'serviceUnavailableDesc',
  flashnet_error: 'serviceUnavailableDesc',
  estimate_unavailable: 'serviceUnavailableDesc',
  quote_unavailable: 'serviceUnavailableDesc',
  spot_unavailable: 'serviceUnavailableDesc',
  route_disabled: 'serviceUnavailableDesc',
  route_unavailable: 'serviceUnavailableDesc',
  // bad / stale request
  quote_expired: 'simulationError',
  quote_preparation_expired: 'simulationError',
  unsupported_route: 'simulationError',
  invalid_request: 'simulationError',
  invalid_recipient: 'simulationError',
  idempotency_conflict: 'simulationError',
  price_changed: 'simulationError',
  price_unavailable: 'serviceUnavailableDesc',
  persist_failed: 'fullSwapError',
  // order outcomes
  refunded: 'swapFailedBackupError',
  failed: 'swapFailedFundsHeld', // the deposit may have left the wallet
  expired: 'swapFailedBackupError',
  pending: 'swapPendingMessage',
};

// Backend messages are the raw code, so never show them: unknown codes (and
// http_5xx) fall back to the generic text.
const swapErrorMessage = code => {
  const key =
    SWAP_ERROR_KEYS[code] ||
    (/^http_5\d\d$/.test(code) ? 'serviceUnavailableDesc' : 'fullSwapError');
  const base = i18next.t(`screens.inAccount.swapsPage.${key}`);
  return code === 'refunded'
    ? `${base} ${i18next.t('screens.inAccount.swapsPage.automaticRecovery')}`
    : base;
};

/**
 * Plain mapper from backend swap error codes to the existing i18n messages.
 * Accepts `{ code, error, message }` (call sites spread result.details in).
 */
export const handleFlashnetError = error => {
  const code = error?.code;
  const known = !!SWAP_ERROR_KEYS[code];
  return {
    isFlashnetError: known,
    errorCode: code,
    message: error?.error || error?.message,
    userMessage: swapErrorMessage(code),
  };
};

// Micro-dollars per sat.
const realizedPrice = (routeId, amountIn, amountOut) => {
  const inN = Number(amountIn);
  const outN = Number(amountOut);
  if (!(inN > 0) || !(outN > 0)) return 0;
  return routeId === BTC_TO_USDB_ROUTE ? outN / inN : inN / outN;
};

/**
 * An Orchestra fee `{ amount, asset }` in USDB micro-dollars. A BTC fee is in
 * sats and converts at `priceAInB` (micro-dollars per sat); any other asset is
 * already micro-dollars.
 */
export const orchestraFeeMicros = (fee, priceAInB) => {
  const amount = Number(fee?.amount || 0);
  if (!(amount > 0)) return 0;
  // Orchestra reports the fee in `feeAsset`: "USDB" (micros) on both Spark
  // routes, checked live 2026-12-15 (audit H1). BTC/sats is still converted in
  // case a route ever reports it.
  return /^(btc|sats?)$/i.test(fee?.asset || '')
    ? Math.round(amount * (priceAInB || 0))
    : amount;
};

// Orchestra fee (+ Blitz app fee when USDB is the input), in USDB micro-dollars.
// BTC -> USDB callers add INTEGRATOR_FEE themselves.
const swapFeeMicros = ({ routeId, amountIn, fee, appFeeBps, priceAInB }) => {
  const app =
    routeId === USDB_TO_BTC_ROUTE
      ? Math.round((Number(amountIn) * Number(appFeeBps || 0)) / 10000)
      : 0;
  return orchestraFeeMicros(fee, priceAInB) + app;
};

const swapFailure = (operation, code, message) => ({
  didWork: false,
  error: swapErrorMessage(code),
  details: { operation, code, message },
});

export const simulateSwap = async (
  mnemonic,
  { assetInAddress, assetOutAddress, amountIn },
) => {
  const routeId = routeIdFor(assetInAddress, assetOutAddress);
  if (!routeId) return swapFailure('simulateSwap', 'unsupported_route');
  try {
    const estimate = await estimateSwap({
      routeId,
      amountIn: String(Math.round(Number(amountIn))),
    });
    if (estimate === false || estimate == null)
      return swapFailure('simulateSwap', 'backend_unreachable');
    if (estimate.error)
      return swapFailure(
        'simulateSwap',
        estimate.error.code,
        estimate.error.message,
      );
    const marketPrice = getSwapMarketPrice();
    return {
      didWork: true,
      simulation: {
        expectedOutput: estimate.estimatedOut,
        executionPrice: marketPrice,
        priceImpact: '0',
        poolId: routeId,
        feePaidAssetIn: swapFeeMicros({
          routeId,
          amountIn,
          fee: estimate.fee,
          appFeeBps: estimate.appFeeBps,
          priceAInB:
            marketPrice ||
            realizedPrice(routeId, amountIn, estimate.estimatedOut),
        }),
      },
    };
  } catch (error) {
    console.warn('Simulate swap error:', error?.message);
    return swapFailure('simulateSwap', 'backend_unreachable', error?.message);
  }
};

/**
 * Runs a swap and maps it to the shape the call sites already use.
 * `pending: true` = the swap is still processing; funds are safe and the caller
 * must not treat it as completed (nor as a failure).
 * `requiredOut` / `maxAmountIn` / `onQuote` / `onDeposit`: see runSwap.
 */
export const executeSwap = async (
  mnemonic,
  {
    assetInAddress,
    assetOutAddress,
    amountIn,
    minAmountOut,
    requiredOut,
    maxAmountIn,
    onQuote,
    onDeposit,
  },
) => {
  const routeId = routeIdFor(assetInAddress, assetOutAddress);
  if (!routeId)
    return {
      ...swapFailure('executeSwap', 'unsupported_route'),
      fundsMoved: false,
    };
  try {
    const result = await runSwap(mnemonic, {
      routeId,
      amountIn,
      expectedOut: minAmountOut,
      requiredOut,
      maxAmountIn,
      onQuote,
      onDeposit,
    });
    if (!result.didWork) {
      const code = result.pending ? 'pending' : result.reason;
      return {
        didWork: false,
        error: swapErrorMessage(code),
        ...(result.pending && { pending: true }),
        fundsMoved: !!result.fundsMoved,
        ...(result.swapId && { swapId: result.swapId }),
        ...(result.outcome && { outcome: result.outcome }),
        details: { operation: 'executeSwap', code, reason: result.reason },
      };
    }
    const s = result.swap;
    const executionPrice =
      getSwapMarketPrice() || realizedPrice(routeId, s.amountIn, s.amountOut);
    return {
      didWork: true,
      swap: {
        amountIn: s.amountIn,
        amountOut: s.amountOut,
        executionPrice,
        feeAmount: String(
          swapFeeMicros({
            routeId,
            amountIn: s.amountIn,
            fee: s.fee,
            // A quote's totalFeeAmount already includes the app (affiliate)
            // fee; only /estimate omits it.
            appFeeBps: 0,
            priceAInB: executionPrice,
          }),
        ),
        outboundTransferId: s.destinationTxId,
        inboundTransferId: result.depositTxId,
        swapId: result.swapId,
        poolId: routeId,
      },
    };
  } catch (error) {
    console.warn('Execute swap error:', error?.message);
    return swapFailure('executeSwap', 'unknown', error?.message);
  }
};

// Extra options (requiredOut, maxAmountIn, onQuote, onDeposit) pass through.
export const swapBitcoinToToken = (
  mnemonic,
  { tokenAddress, amountSats, poolId: _poolId, maxSlippageBps: _s, ...opts },
) =>
  executeSwap(mnemonic, {
    ...opts,
    assetInAddress: BTC_ASSET_ADDRESS,
    assetOutAddress: tokenAddress,
    amountIn: amountSats,
  });

export const swapTokenToBitcoin = (
  mnemonic,
  { tokenAddress, tokenAmount, poolId: _poolId, maxSlippageBps: _s, ...opts },
) =>
  executeSwap(mnemonic, {
    ...opts,
    assetInAddress: tokenAddress,
    assetOutAddress: BTC_ASSET_ADDRESS,
    amountIn: tokenAmount,
  });

// ============================================
// LIGHTNING PAYMENTS WITH TOKEN
// ============================================

/**
 * Get quote for paying a Lightning invoice with tokens
 * @param {string} mnemonic - Wallet mnemonic
 * @param {string} invoice - BOLT11 invoice
 * @param {string} tokenAddress - Token to spend
 * @returns {Promise<object>} Payment quote
 */
export const getLightningPaymentQuote = async (
  mnemonic,
  invoice,
  tokenAddress,
  _integratorFeeRateBps = INTEGRATOR_FEE_BPS,
  _maxSlippageBps = DEFAULT_MAX_SLIPPAGE_BPS,
  options = {},
) => {
  try {
    if (tokenAddress !== USD_ASSET_ADDRESS) {
      throw new Error('Only USDB Lightning payments are supported');
    }

    const invoiceAmountSats = getLightningInvoiceAmountSats(
      invoice,
      options.amountSats,
    );
    const privateKey =
      options.contactsPrivateKey || (await privateKeyFromSeedWords(mnemonic));
    const publicKey = options.publicKey || getPublicKey(privateKey);
    const sparkAddressResponse = options.refundAddress
      ? { didWork: true, response: options.refundAddress }
      : await getSparkAddress(mnemonic);

    if (!sparkAddressResponse.didWork || !sparkAddressResponse.response) {
      throw new Error(
        sparkAddressResponse.error || 'Unable to derive Spark refund address',
      );
    }

    const result = await fetchBackend(
      'createFlashnetStablecoinQuoteV2',
      {
        recipientAddress: invoice,
        destinationChain: 'lightning',
        destinationAsset: 'BTC',
        amountSats: invoiceAmountSats,
        sourceMethod: 'usdb',
        refundAddress: sparkAddressResponse.response,
      },
      privateKey,
      publicKey,
    );

    const quote = mapOrchestraQuoteToLightningQuote(result, invoiceAmountSats);
    return { didWork: true, quote };
  } catch (error) {
    const backendError = normalizeOrchestraBackendError(
      error,
      'Unable to get Lightning quote',
    );
    console.warn('Get Lightning quote error:', {
      operation: 'getLightningPaymentQuote',
      message: backendError.message,
      code: backendError.code,
      minimumSats: backendError.minimumSats,
    });
    return {
      didWork: false,
      error: backendError.message,
      details: {
        operation: 'getLightningPaymentQuote',
        message: backendError.message,
        code: backendError.code,
        minimumSats: backendError.minimumSats,
      },
    };
  }
};

// ponytail: fixed fee allowance (5% + $1.0 over the market value, which also
// absorbs a ≤15 min old price); tighten once real Orchestra LN fees are known.
const LN_MAX_DEBIT_RATIO = 1.05;
const LN_MAX_DEBIT_FIXED_MICROS = 1_000_000;
// Most USDB (micros) a Lightning payment of `invoiceSats` may debit; 0 (pay
// nothing) without a price or an amount.
export const maxLightningTokenDebit = invoiceSats => {
  const price = getSwapMarketPrice();
  const sats = Number(invoiceSats);
  if (!price || !(sats > 0)) return 0;
  return Math.ceil(
    sats * price * LN_MAX_DEBIT_RATIO + LN_MAX_DEBIT_FIXED_MICROS,
  );
};

/**
 * Pay a Lightning invoice using tokens
 * @param {string} mnemonic - Wallet mnemonic
 * @param {object} params - Payment parameters
 * @returns {Promise<object>} Payment result
 */
export const payLightningWithToken = async (
  mnemonic,
  {
    invoice,
    tokenAddress,
    maxSlippageBps = DEFAULT_MAX_SLIPPAGE_BPS,
    integratorFeeRateBps = INTEGRATOR_FEE_BPS,
    quote = null,
    amountSats,
    contactsPrivateKey,
    publicKey,
    refundAddress,
  },
) => {
  try {
    if (tokenAddress !== USD_ASSET_ADDRESS) {
      throw new Error('Only USDB Lightning payments are supported');
    }

    const privateKey =
      contactsPrivateKey || (await privateKeyFromSeedWords(mnemonic));
    const resolvedPublicKey = publicKey || getPublicKey(privateKey);
    const sparkAddressResponse = refundAddress
      ? { didWork: true, response: refundAddress }
      : await getSparkAddress(mnemonic);

    if (!sparkAddressResponse.didWork || !sparkAddressResponse.response) {
      throw new Error(
        sparkAddressResponse.error || 'Unable to derive Spark source address',
      );
    }

    let paymentQuote = quote;
    if (!isUsableOrchestraQuote(paymentQuote)) {
      const quoteResponse = await getLightningPaymentQuote(
        mnemonic,
        invoice,
        tokenAddress,
        integratorFeeRateBps,
        maxSlippageBps,
        {
          amountSats,
          contactsPrivateKey: privateKey,
          publicKey: resolvedPublicKey,
          refundAddress: sparkAddressResponse.response,
        },
      );

      if (!quoteResponse.didWork) {
        throw new Error(quoteResponse.error || 'Unable to create quote');
      }
      paymentQuote = quoteResponse.quote;
    }

    const tokenAmount = Number(paymentQuote.tokenAmountRequired);
    if (!Number.isFinite(tokenAmount) || tokenAmount <= 0) {
      throw new Error('Invalid Orchestra token amount');
    }
    // Never debit more USDB than the invoice is worth plus a fee allowance,
    // and only to a Spark address. Nothing has moved yet.
    const maxDebit = maxLightningTokenDebit(
      paymentQuote.invoiceAmountSats ?? amountSats,
    );
    if (
      !(tokenAmount <= maxDebit) ||
      !isSparkDepositAddress(paymentQuote.depositAddress)
    ) {
      throw new Error(swapErrorMessage('price_changed'));
    }

    const tokenPayment = await sendSparkTokens({
      tokenIdentifier: USDB_TOKEN_ID,
      tokenAmount: Number(Math.ceil(tokenAmount)),
      receiverSparkAddress: paymentQuote.depositAddress,
      mnemonic,
    });

    if (!tokenPayment.didWork) {
      return {
        didWork: false,
        error: tokenPayment.error || 'Unable to send USDB deposit',
        outcome: tokenPayment.outcome,
        intentId: tokenPayment.intentId,
        details: { operation: 'payLightningWithToken' },
      };
    }

    const sparkTxHash = tokenPayment.response;
    fetchBackend(
      'submitFlashnetStablecoinOrder',
      {
        quoteId: paymentQuote.quoteId,
        sparkTxHash,
        sourceSparkAddress: sparkAddressResponse.response,
      },
      privateKey,
      resolvedPublicKey,
    );

    return {
      didWork: true,
      result: {
        success: true,
        tokenAmountSpent: tokenAmount,
        btcAmountReceived:
          Number(paymentQuote.estimatedOut) ||
          Number(paymentQuote.invoiceAmountSats) ||
          0,
        swapTransferId: sparkTxHash,
        ammFeePaid: Number(paymentQuote.estimatedAmmFee || 0),
        lightningFeePaid: 0,
        poolId: paymentQuote.quoteId,
        quoteId: paymentQuote.quoteId,
        depositAddress: paymentQuote.depositAddress,
        expiresAt: paymentQuote.expiresAt,
        orchestra: true,
        sourceSparkAddress: sparkAddressResponse.response,
      },
    };
  } catch (error) {
    const backendError = normalizeOrchestraBackendError(
      error,
      'Unable to pay Lightning invoice with USDB',
    );
    console.warn('Pay Lightning with token error:', {
      operation: 'payLightningWithToken',
      message: backendError.message,
      code: backendError.code,
      minimumSats: backendError.minimumSats,
    });
    return {
      didWork: false,
      error: backendError.message,
      details: {
        operation: 'payLightningWithToken',
        message: backendError.message,
        code: backendError.code,
        minimumSats: backendError.minimumSats,
      },
    };
  }
};

// ============================================
// SWAP HISTORY
// ============================================

const mapSwapRowToHistory = row => {
  const details =
    typeof row.details === 'string' ? JSON.parse(row.details) : row.details;
  const isBtcIn = details.routeId === BTC_TO_USDB_ROUTE;
  return {
    id: details.swapId,
    swapId: details.swapId,
    outboundTransferId: details.destinationTxId,
    inboundTransferId: row.sparkID,
    assetInAddress: isBtcIn ? BTC_ASSET_ADDRESS : USD_ASSET_ADDRESS,
    assetOutAddress: isBtcIn ? USD_ASSET_ADDRESS : BTC_ASSET_ADDRESS,
    amountIn: details.amount,
    amountOut: details.swapAmountOut,
    feePaid: orchestraFeeMicros(
      { amount: details.swapFee, asset: details.swapFeeAsset },
      realizedPrice(details.routeId, details.amount, details.swapAmountOut),
    ),
    price: realizedPrice(
      details.routeId,
      details.amount,
      details.swapAmountOut,
    ),
    timestamp: details.time,
    status: 'completed',
  };
};

/** Completed swaps from the local transactions table, newest first. */
export const getUserSwapHistory = async (mnemonic, limit = 50, offset = 0) => {
  try {
    const accountId = (await getSparkIdentityPublicKey(mnemonic))?.publicKeyHex;
    // One extra row tells "load more" whether another page exists.
    const rows = await getSwapHistoryTransactions(accountId, limit + 1, offset);
    if (!rows) {
      return {
        didWork: false,
        error: 'history_unavailable',
        swaps: [],
        details: {
          operation: 'getUserSwapHistory',
          code: 'history_unavailable',
        },
      };
    }
    const swaps = rows.map(mapSwapRowToHistory);
    return {
      didWork: true,
      swaps: swaps.slice(0, limit),
      totalCount: offset + swaps.length,
    };
  } catch (error) {
    console.warn('Get swap history error:', error?.message);
    return {
      didWork: false,
      error: error.message,
      swaps: [],
      details: { operation: 'getUserSwapHistory' },
    };
  }
};

// ============================================
// Track current LN -> USD swaps for the session
// ============================================

let activeSwapTransferIds = new Set();

/**
 * Checks to see if we have any pending ln -> btc swaps
 * @returns {Boolean} True if we have pending swaps
 */
export const isSwapActive = () => {
  return activeSwapTransferIds.size > 0;
};

/**
 * Gets pending swaps ids
 * @returns {Set} Set of pending swap transfers
 */
export const getActiveSwapTransferIds = () => {
  return new Set(activeSwapTransferIds);
};

/**
 * Adds a transfer id to the pending swaps set
 * @param {string} transferId - Outbound transfer id of an execution resposne
 * @returns {undefined}
 */
export const addActiveSwap = transferId => {
  activeSwapTransferIds.add(transferId);
  console.log(
    `[Swap Tracker] Added swap ${transferId}, total active: ${activeSwapTransferIds.size}`,
  );
};

/**
 * Removes a transfer id to the pending swaps set
 * @param {string} transferId - Outbound transfer id of an execution resposne
 * @returns {undefined}
 */
export const removeActiveSwap = transferId => {
  activeSwapTransferIds.delete(transferId);
  console.log(
    `[Swap Tracker] Removed swap ${transferId}, total active: ${activeSwapTransferIds.size}`,
  );
};

// ============================================
// AUTO SWAP COMPLETION TRACKING
// ============================================

// Storage key constant
const PENDING_SWAP_CONFIRMATIONS_KEY = 'pendingSwapConfirmations';

/**
 * Saves an active swap to be checked later if not completed
 * @param {string} sparkRequestID - Lightning spark request ID
 * @param {string|null} outboundTransferId - Outbound transfer id of an execution resposne
 * @param {string} [swapId] - Swap id, for a swap still processing (payout id not known yet)
 * @returns {Promise<undefined>}
 */
export const savePendingSwapConfirmation = async (
  sparkRequestID,
  outboundTransferId,
  swapId,
) => {
  try {
    const existing = await getLocalStorageItem(PENDING_SWAP_CONFIRMATIONS_KEY);
    const pending = existing ? JSON.parse(existing) : {};

    pending[sparkRequestID] = {
      outboundTransferId,
      ...(swapId && { swapId }),
      timestamp: Date.now(),
      lastChecked: null,
    };

    await setLocalStorageItem(
      PENDING_SWAP_CONFIRMATIONS_KEY,
      JSON.stringify(pending),
    );
    console.log('[Swap Retry] Saved pending confirmation:', sparkRequestID);
  } catch (err) {
    console.error('[Swap Retry] Failed to save pending confirmation:', err);
  }
};

/**
 * Removes an active swap to be checked later if not completed
 * @param {string} sparkRequestID - Lightning spark request ID
 * @returns {Promise<undefined>}
 */
export const removePendingSwapConfirmation = async sparkRequestID => {
  try {
    const existing = await getLocalStorageItem(PENDING_SWAP_CONFIRMATIONS_KEY);
    if (!existing) return;

    const pending = JSON.parse(existing);
    delete pending[sparkRequestID];

    await setLocalStorageItem(
      PENDING_SWAP_CONFIRMATIONS_KEY,
      JSON.stringify(pending),
    );
    console.log('[Swap Retry] Removed pending confirmation:', sparkRequestID);
  } catch (err) {
    console.error('[Swap Retry] Failed to remove pending confirmation:', err);
  }
};

/**
 * Gets all active swaps to be checked if not completed
 * @param {string} sparkRequestID - Lightning spark request ID
 * @returns {Promise<object>} - object of active swaps
 */
export const getPendingSwapConfirmations = async () => {
  try {
    const existing = await getLocalStorageItem(PENDING_SWAP_CONFIRMATIONS_KEY);
    return existing ? JSON.parse(existing) : {};
  } catch (err) {
    console.error('[Swap Retry] Failed to get pending confirmations:', err);
    return {};
  }
};

/**
 * Completes the auto swap process
 * @param {string} sparkRequestID - Lightning spark request ID
 * @param {string} outboundTransferId - Outbound swap transfer ID
 * @param {Object} lightningRequest - Lightning request response by spark
 * @param {Object} txDetails - Saved ln swap payment details
 * @param {Object} result - Execution result
 * @param {string} invoice - Lightning invoice
 * @returns {Promise<boolean>} - true or false based on sucess
 */
export const completeSwapConfirmation = async (
  sparkRequestID,
  outboundTransferId,
  lightningRequest,
  txDetails,
  result,
  invoice,
  mnemoinc,
  sparkInfoRef,
) => {
  try {
    console.log(
      '[Swap Confirmation] Starting confirmation for:',
      sparkRequestID,
    );
    // Without a payout id there is no row to lead the group.
    if (!outboundTransferId) return false;

    const realFeeAmount = Math.round(
      microsToSats(result.swap.feeAmount, result.swap.executionPrice),
    );

    const userSwaps = await getUserSwapHistory(mnemoinc, 5);

    const swap = userSwaps.swaps.find(
      savedSwap => savedSwap.outboundTransferId === outboundTransferId,
    );

    if (!swap) {
      console.error('[Swap Confirmation] Swap not found in history');
      return false;
    }

    const description = invoice
      ? decode(invoice).tags.find(tag => tag.tagName === 'description')?.data ||
        lightningRequest?.description ||
        ''
      : lightningRequest?.description || '';

    // Clear funding and ln payment from tx list: the USDB row is the lead, the
    // LN funding receive and the pool leg are its steps.
    linkTxs({
      groupId: swap.outboundTransferId,
      kind: 'autoConvert',
      lead: swap.outboundTransferId,
      legs: [swap.inboundTransferId, txDetails?.id].filter(Boolean),
    });

    const tx = {
      id: swap.outboundTransferId,
      paymentStatus: 'completed',
      paymentType: 'spark',
      accountId: sparkInfoRef.current.identityPubKey,
      details: {
        fee: realFeeAmount,
        totalFee: realFeeAmount,
        supportFee: 0,
        amount: parseFloat(result.swap.amountOut),
        description: description,
        address: sparkInfoRef.current.sparkAddress,
        time: Date.now(),
        createdAt: Date.now(),
        direction: 'INCOMING',
        isLRC20Payment: true,
        LRC20Token: USDB_TOKEN_ID,
        showSwapLabel: true,
        currentPriceAInB: swap.price,
        ln_funding_id: txDetails?.id || swap.inboundTransferId,
      },
    };

    // Mark the hidden Lightning funding row completed so it does not stay
    // pending forever in SQLite and trigger updateSparkTxStatus on every tick.
    const updates = [tx];
    if (txDetails?.id && txDetails.id !== swap.outboundTransferId) {
      updates.push({
        id: txDetails.id,
        paymentStatus: 'completed',
        paymentType: 'lightning',
        accountId: sparkInfoRef.current.identityPubKey,
        details: {
          completedSwaptoUSD: true,
        },
        updateOnly: true,
      });
    }

    await bulkUpdateSparkTransactions(updates, 'fullUpdate-tokens');
    removeActiveSwap(outboundTransferId);

    await removePendingSwapConfirmation(sparkRequestID);

    console.log('[Swap Confirmation] Completed successfully');
    return true;
  } catch (err) {
    console.error('[Swap Confirmation] Error:', err);
    return false;
  }
};

export const retryPendingSwapConfirmations = async (mnemoinc, sparkInfoRef) => {
  try {
    console.log('[Swap Retry] Checking for pending confirmations...');

    const pending = await getPendingSwapConfirmations();
    const sparkRequestIDs = Object.keys(pending);

    if (sparkRequestIDs.length === 0) {
      console.log('[Swap Retry] No pending confirmations found');
      return;
    }

    console.log(
      `[Swap Retry] Found ${sparkRequestIDs.length} pending confirmation(s)`,
    );

    for (const sparkRequestID of sparkRequestIDs) {
      const { outboundTransferId, swapId, timestamp, lastChecked } =
        pending[sparkRequestID];

      // Only remove if too old AND has been checked at least once
      const MAX_AGE = 24 * 60 * 60 * 1000;
      if (lastChecked && Date.now() - timestamp > MAX_AGE) {
        console.warn(
          `[Swap Retry] Confirmation too old (checked at least once), removing:`,
          sparkRequestID,
        );
        await removePendingSwapConfirmation(sparkRequestID);
        continue;
      }

      try {
        console.log(`[Swap Retry] Retrying confirmation for:`, sparkRequestID);

        // Update lastChecked timestamp
        const updatedPending = await getPendingSwapConfirmations();
        if (updatedPending[sparkRequestID]) {
          updatedPending[sparkRequestID].lastChecked = Date.now();
          await setLocalStorageItem(
            PENDING_SWAP_CONFIRMATIONS_KEY,
            JSON.stringify(updatedPending),
          );
        }

        let swap = null;
        let offset = 0;
        const batchSize = 10;
        const maxSwaps = 50;

        while (!swap && offset < maxSwaps) {
          const userSwaps = await getUserSwapHistory(
            mnemoinc,
            batchSize,
            offset,
          );

          if (!userSwaps?.swaps || userSwaps.swaps.length === 0) {
            break;
          }

          // A swap saved while still processing is found by its swap id.
          swap = userSwaps.swaps.find(s =>
            outboundTransferId
              ? s.outboundTransferId === outboundTransferId
              : !!swapId && s.swapId === swapId,
          );

          if (!swap) {
            offset += batchSize;
          }
        }

        if (!swap) {
          console.error(
            '[Swap Retry] Swap not found in history after checking up to 50 swaps',
          );
          continue;
        }
        if (!swap.outboundTransferId) {
          console.warn('[Swap Retry] Swap payout id not known yet');
          continue;
        }

        // Get the lightning request (may be null for pre-upgrade v0.7.16 SSP
        // UUIDs, in which case we still have the settled swap in history).
        let lightningRequest = await getSparkLightningPaymentStatus({
          lightningInvoiceId: sparkRequestID,
          mnemonic: mnemoinc,
        });

        let txDetails = null;
        if (lightningRequest?.transfer?.sparkId) {
          txDetails = await getSingleTxDetails(
            mnemoinc,
            lightningRequest.transfer.sparkId,
          );
          if (!txDetails) {
            console.error('[Swap Retry] Transaction details not found');
            continue;
          }
          if (isFlashnetTransfer(lightningRequest.transfer.sparkId)) {
            console.log('[Swap Retry] Already completed, removing');
            await removePendingSwapConfirmation(sparkRequestID);
            continue;
          }
        } else {
          // Completed = the USDB lead row carries ln_funding_id, the one durable
          // marker that confirmation finished.
          const leadRow = await getSparkTransactionBySparkId(
            swap.outboundTransferId,
            sparkInfoRef.current?.identityPubKey,
          );
          let alreadyCompleted = false;
          try {
            alreadyCompleted = Boolean(
              JSON.parse(leadRow?.details || '{}')?.ln_funding_id,
            );
          } catch {}
          if (alreadyCompleted) {
            console.log('[Swap Retry] Already completed, removing');
            await removePendingSwapConfirmation(sparkRequestID);
            continue;
          }
          lightningRequest = { description: '' };
          txDetails = { id: swap.inboundTransferId };
        }

        const result = {
          swap: {
            ...swap,
            feeAmount: swap.feePaid || 0,
            executionPrice: swap.price,
            amountOut: swap.amountOut,
          },
        };

        const invoice = lightningRequest?.invoice?.encodedInvoice || '';

        lightningRequest.description = lightningRequest?.invoice?.memo || '';

        const success = await completeSwapConfirmation(
          sparkRequestID,
          swap.outboundTransferId,
          lightningRequest,
          txDetails,
          result,
          invoice,
          mnemoinc,
          sparkInfoRef,
        );

        if (success) {
          console.log(
            '[Swap Retry] Successfully completed pending confirmation',
          );
        } else {
          console.warn('[Swap Retry] Failed to complete confirmation');
        }

        // Add delay between retries
        await new Promise(res => setTimeout(res, 1000));
      } catch (err) {
        console.error(`[Swap Retry] Error processing ${sparkRequestID}:`, err);
      }
    }

    console.log('[Swap Retry] Finished processing pending confirmations');
  } catch (err) {
    console.error('[Swap Retry] Error in retry process:', err);
  }
};

// ============================================
// UTILITY FUNCTIONS
// ============================================

/**
 * Convert exchangeRate to fiat price
 * @param {string|number|bigint} currentPriceAinB - Price of Bitcoin in dollars
 * @returns {number} Amount in dollars
 */
export function currentPriceAinBToPriceDollars(currentPriceAInB) {
  try {
    const numPrice =
      typeof currentPriceAInB === 'bigint'
        ? Number(currentPriceAInB)
        : Number(currentPriceAInB || 0);

    if (isNaN(numPrice)) {
      return 0;
    }

    return (numPrice * 100000000) / 1000000;
  } catch (error) {
    console.error('Error in currentPriceAinBToPriceDollars:', error, {
      currentPriceAInB,
    });
    return 0;
  }
}

// Export all functions
export default {
  // Swap functions
  simulateSwap,
  executeSwap,
  swapBitcoinToToken,
  swapTokenToBitcoin,

  // Lightning functions
  getLightningPaymentQuote,
  payLightningWithToken,

  // History functions
  getUserSwapHistory,

  // Utility functions
  handleFlashnetError,
  satsToDollars,
  dollarsToSats,
};
