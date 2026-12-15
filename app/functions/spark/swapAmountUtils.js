// Pure math utilities for Flashnet swap amount calculations.
// No SDK imports — safe to test in Jest without mocking native modules.
import { getBitcoinBalance, getDollarBalanceToken } from './balanceStore';
export const BTC_ASSET_ADDRESS =
  '020202020202020202020202020202020202020202020202020202020202020202';
export const USD_ASSET_ADDRESS =
  '3206c93b24a4d18ea19d0a9a213204af2c7e74a6d16c7535cc5d33eca4ad1eca';
export const FLASHNET_POOL_IDENTITY_KEY =
  '02894808873b896e21d29856a6d7bb346fb13c019739adb9bf0b6a8b7e28da53da';

export const DEFAULT_SLIPPAGE_BPS = 50; // 0.5%
export const SEND_AMOUNT_INCREASE_BUFFER = 1.01; // 1%
// Price-drift margin for swaps whose fee is added to the base amount
// explicitly. The 1% above also absorbed the ~0.55% USDB-in fee (5 bps pool +
// 50 bps integrator, measured on api.flashnet.xyz); 1.0055 * 1.0045 ~= 1.01.
export const EXPLICIT_FEE_SEND_BUFFER = 1.0045;
export const DEFAULT_MAX_SLIPPAGE_BPS = 300; // 3% for lightning payments
export const INTEGRATOR_FEE = 0.005; // .5%
export const INTEGRATOR_FEE_BPS = 50;
// Padding for BTC->USDB receive swaps (the old pool's lpFeeBps + 100 bps).
export const SWAP_FEE_BUFFER_BPS = INTEGRATOR_FEE_BPS + DEFAULT_SLIPPAGE_BPS;

/**
 * Convert sats to dollars.
 * @param {string|number|bigint} sats
 * @param {string|number|bigint} currentPriceAinB - BTC price in dollars (microdollar units)
 * @returns {number} Amount in dollars
 */
export function satsToDollars(sats, currentPriceAinB) {
  try {
    const DOLLAR_DECIMALS = 1_000_000;
    const numSats = typeof sats === 'bigint' ? Number(sats) : Number(sats || 0);
    const numPrice =
      typeof currentPriceAinB === 'bigint'
        ? Number(currentPriceAinB)
        : Number(currentPriceAinB || 0);
    if (isNaN(numSats) || isNaN(numPrice) || numPrice === 0) return 0;
    return (numSats * numPrice) / DOLLAR_DECIMALS;
  } catch (error) {
    console.error('Error in satsToDollars:', error, { sats, currentPriceAinB });
    return 0;
  }
}

/**
 * Convert dollars to sats.
 * @param {string|number|bigint} dollars
 * @param {string|number|bigint} currentPriceAinB - BTC price in dollars (microdollar units)
 * @returns {number} Amount in sats
 */
export function dollarsToSats(dollars, currentPriceAinB) {
  try {
    const DOLLAR_DECIMALS = 1_000_000;
    const numDollars =
      typeof dollars === 'bigint' ? Number(dollars) : Number(dollars || 0);
    const numPrice =
      typeof currentPriceAinB === 'bigint'
        ? Number(currentPriceAinB)
        : Number(currentPriceAinB || 0);
    if (isNaN(numDollars) || isNaN(numPrice) || numPrice === 0) return 0;
    return (numDollars * DOLLAR_DECIMALS) / numPrice;
  } catch (error) {
    console.error('Error in dollarsToSats:', error, {
      dollars,
      currentPriceAinB,
    });
    return 0;
  }
}

// Dollars as USDB base units (micro-dollars). Rounded: 2.01 * 1e6 is
// 2009999.9999999998, which would read a whole balance as short of itself.
export function dollarsToMicros(dollars) {
  return Math.round(Number(dollars || 0) * 1e6);
}

// USDB base units (micro-dollars) as dollars. Not rounded: callers that show
// it format it, callers that price it need the sub-cent part.
export function microsToDollars(micros) {
  const numeric = Number(micros || 0);
  return Number.isFinite(numeric) ? numeric / 1e6 : 0;
}

// Micro-dollars as sats at the pool price (e.g. a swap fee paid in USDB).
export function microsToSats(micros, currentPriceAInB) {
  return dollarsToSats(microsToDollars(micros), currentPriceAInB);
}

// A USD send within a cent of the whole USDB balance spends the whole
// balance, so cent rounding doesn't strand sub-cent micros in the wallet.
// `balance` (micros) defaults to the active wallet's; pass it when the send
// spends another balance (e.g. a non-active account).
export const FULL_BALANCE_SNAP_MICROS = 10_000; // 1¢
export function snapToFullUsdBalance(
  micros,
  balance = getDollarBalanceToken(),
) {
  // An empty amount (0) never snaps: that would send dust nobody typed.
  return micros > 0 &&
    balance > 0 &&
    Math.abs(balance - micros) < FULL_BALANCE_SNAP_MICROS
    ? balance
    : micros;
}

// The micro-dollars a USDB-to-USDB send moves (sendReviewScreen): the typed
// dollars, else the sats at the pool price, to the cent (or the whole balance
// when that's within a cent of it).
export function usdbSendMicros({ typedUsdAmount, sats, priceAInB }) {
  const dollars =
    typedUsdAmount != null ? typedUsdAmount : satsToDollars(sats, priceAInB);
  return snapToFullUsdBalance(dollarsToMicros(dollars.toFixed(2)));
}

/**
 * Calculate the final amountIn for a flashnet swap execution.
 * Applies a buffer and caps to available balance.
 * Always errs toward providing more input to avoid falling short of target output.
 * Especially important when the swap output funds a subsequent payment.
 *
 * @param {number}  baseAmountIn     - In smallest units: sats (BTC path) or microdollars (USD path)
 * @param {boolean} isUsdAssetIn     - true = USD→BTC swap, false = BTC→USD swap
 * @param {number}  [maxBalance]     - Balance cap in same units as baseAmountIn (required for BTC
 *                                     path; USD path can use dollarBalanceSat + currentPriceAInB)
 * @param {number}  [dollarBalanceSat]  - USD balance expressed in sats (USD path precision cap)
 * @param {number}  [currentPriceAInB] - Pool price, required when dollarBalanceSat is provided
 * @param {number}  [bufferMultiplier] - Overshoot factor; defaults to SEND_AMOUNT_INCREASE_BUFFER
 * @returns {number} Integer amountIn ready for executeSwap
 */
export function calculateFlashnetAmountIn({
  baseAmountIn,
  isUsdAssetIn,
  maxBalance,
  dollarBalanceSat,
  currentPriceAInB,
  bufferMultiplier = SEND_AMOUNT_INCREASE_BUFFER,
}) {
  if (isUsdAssetIn) {
    //USD path
    const bufferedDollars = Math.round(baseAmountIn * bufferMultiplier);
    const exactDollarBalance = getDollarBalanceToken();
    const balanceDollars =
      exactDollarBalance > 0
        ? exactDollarBalance
        : dollarBalanceSat != null && currentPriceAInB != null
        ? dollarsToMicros(satsToDollars(dollarBalanceSat, currentPriceAInB))
        : maxBalance;

    const cappedDollars = Math.min(bufferedDollars, balanceDollars);
    return snapToFullUsdBalance(Math.round(cappedDollars));
  }
  // BTC path: stay in sats
  const exactBitcoinBalance = getBitcoinBalance();
  const balance = exactBitcoinBalance > 0 ? exactBitcoinBalance : maxBalance;
  return Math.round(Math.min(baseAmountIn * bufferMultiplier, balance));
}

/**
 * The USDB a dollars → sats swap spends, from its quote. The send executes
 * this and the review screen estimates from it, so the two can't drift.
 * `capped` is true when the dollar balance, not the quote, sets the amount:
 * the swap then returns fewer sats than asked and the send delivers those.
 * The quote's fee (`satFee`, in sats) is converted to micro-dollars so it adds
 * to `amountIn` in the same unit, then EXPLICIT_FEE_SEND_BUFFER covers drift.
 * @returns {{ amountIn: number, capped: boolean }}
 */
export function usdToBtcSwapAmountIn({ swapPaymentQuote, currentPriceAInB }) {
  const microFee = dollarsToMicros(
    satsToDollars(swapPaymentQuote.satFee, currentPriceAInB),
  );
  const baseAmountIn = swapPaymentQuote.amountIn + microFee;
  const amountIn = calculateFlashnetAmountIn({
    baseAmountIn,
    isUsdAssetIn: true,
    dollarBalanceSat: swapPaymentQuote.dollarBalanceSat,
    currentPriceAInB,
    bufferMultiplier: EXPLICIT_FEE_SEND_BUFFER,
  });
  return {
    amountIn,
    capped: amountIn < Math.round(baseAmountIn * EXPLICIT_FEE_SEND_BUFFER),
  };
}

/**
 * convert number to two decimals
 * @param {string|number|bigint} amount
 * @returns {number} Amount with two decimals
 */
export function convertToDecimals(amount, decimalCount = 2) {
  try {
    return (
      Math.round((amount ?? 0) * Math.pow(10, decimalCount)) /
      Math.pow(10, decimalCount)
    );
  } catch (error) {
    return 0;
  }
}
