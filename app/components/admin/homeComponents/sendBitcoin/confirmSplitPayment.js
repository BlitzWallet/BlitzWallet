import { StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import CustomScrollView from '../../../../functions/CustomElements/scrollView';
import {
  AMOUNT_HERO_SIZE,
  CENTER,
  CONTENT_KEYBOARD_OFFSET,
  TYPE,
} from '../../../../constants';
import { useCallback, useEffect, useRef, useState, useMemo } from 'react';
import { useGlobalContextProvider } from '../../../../../context-store/context';
import {
  GlobalThemeView,
  ThemeText,
} from '../../../../functions/CustomElements';
import { useNavigation } from '@react-navigation/native';
import GetThemeColors from '../../../../hooks/themeColors';
import { useNodeContext } from '../../../../../context-store/nodeContext';
import useDisplayUsdRate from '../../../../hooks/useDisplayUsdRate';
import ErrorWithPayment from './components/errorScreen';
import SwipeButtonNew from '../../../../functions/CustomElements/sliderButton';
import {
  isSendingPayingEventEmiiter,
  SENDING_PAYMENT_EVENT_NAME,
  useSparkWallet,
} from '../../../../../context-store/sparkContext';
import { bulkSparkPayment } from '../../../../functions/spark/bulkPaymentFunctions';
import { useActiveCustodyAccount } from '../../../../../context-store/activeAccount';
import { useTranslation } from 'react-i18next';
import { HIDDEN_OPACITY } from '../../../../constants/theme';
import { fadeMs, useReducedMotion } from '../../../../constants/motion';
import { SliderProgressAnimation } from '../../../../functions/CustomElements/sendPaymentAnimation';
import TopBar from '../../../../functions/CustomElements/redesign/TopBar';
import AmountHero from '../../../../functions/CustomElements/redesign/AmountHero';
import PaymentMethod from '../../../../functions/CustomElements/redesign/PaymentMethod';
import SkeletonBar from '../../../../functions/CustomElements/redesign/SkeletonBar';
import useContentWidth from '../../../../functions/CustomElements/redesign/useContentWidth';
import ContactAvatar from '../contacts/internalComponents/contactAvatar';
import { useImageCache } from '../../../../../context-store/imageCache';
import {
  formatAmountText,
  formatFeeText,
  formatSecondaryText,
} from './functions/formatSendText';
import { useGlobalContacts } from '../../../../../context-store/globalContacts';
import { useKeysContext } from '../../../../../context-store/keys';
import { useUserBalanceContext } from '../../../../../context-store/userBalanceContext';
import CustomButton from '../../../../functions/CustomElements/button';
import { useFlashnet } from '../../../../../context-store/flashnetContext';
import SwapRatesChangedState from './components/swapRatesChangedState';
import {
  BTC_ASSET_ADDRESS,
  calculateFlashnetAmountIn,
  INTEGRATOR_FEE,
  USD_ASSET_ADDRESS,
  dollarsToSats,
  executeSwap,
  getUserSwapHistory,
  satsToDollars,
  simulateSwap,
} from '../../../../functions/spark/flashnet';
import { setFlashnetTransfer } from '../../../../functions/spark/handleFlashnetTransferIds';
import { waitForSwapCompletion } from '../../../../functions/spark/waitForSwapCompletion';
import { validateSplitPayment } from '../../../../functions/payments/validateSplitPayment';
import useCurrencyDisplay from '../../../../hooks/useCurrencyDisplay';
import useDisplayCurrencyController from '../../../../hooks/useDisplayCurrencyController';
import { useBudgetWarning } from '../../../../hooks/useBudgetWarning';
import { getDefaultDisplayCurrency } from '../../../../functions/displayCurrency';
import { useAuthContext } from '../../../../../context-store/authContext';
import { waitForForground } from '../../../../hooks/useWaitForForground';
import FadedRows from '../../../../functions/CustomElements/redesign/FadedRows';
import BottomActions from '../../../../functions/CustomElements/redesign/BottomActions';
import { FADE } from '../../../../functions/CustomElements/redesign/BottomFade';
import useHeroTop from '../../../../screens/inAccount/confirmTx/useHeroTop';
import AmountDust, {
  useSwipeDust,
} from '../../../../screens/inAccount/confirmTx/AmountDust';
import {
  clearDustHandoff,
  setDustHandoff,
  waitForDustSpread,
} from '../../../../screens/inAccount/confirmTx/dustModel';

export default function ConfirmSplitPayment(props) {
  const navigate = useNavigation();
  const {
    enteredPaymentInfo = {},
    errorMessage,
    selectedPaymentMethod = '',
    preSelectedPaymentMethod,
    splitRecipients,
    paymentCurrency,
  } = props.route.params;

  const isUSDSplit = paymentCurrency === 'USD';

  const { poolInfoRef, swapLimits, swapUSDPriceDollars } = useFlashnet();
  const { t } = useTranslation();
  const { bitcoinBalance, dollarBalanceSat, dollarBalanceToken } =
    useUserBalanceContext();

  // Latest-value ref for balances. The can-pay memo and swap-fee effect read
  // balance through this ref instead of the reactive context values so balance
  // is dropped from their dependency arrays. A burst of incoming payments then
  // can't recompute payment viability or refire simulateSwap mid-send; the
  // effect still reads the current balance whenever it legitimately re-runs.
  // The actual send validates live balance at send time.
  const balanceRef = useRef({
    bitcoinBalance,
    dollarBalanceSat,
    dollarBalanceToken,
  });
  balanceRef.current.bitcoinBalance = bitcoinBalance;
  balanceRef.current.dollarBalanceSat = dollarBalanceSat;
  balanceRef.current.dollarBalanceToken = dollarBalanceToken;

  const { currentWalletMnemoinc } = useActiveCustodyAccount();
  const { contactsPrivateKey } = useKeysContext();
  const { sparkInformation } = useSparkWallet();
  const { masterInfoObject } = useGlobalContextProvider();
  const { fiatStats } = useNodeContext();
  const usdFiatStats = useDisplayUsdRate();
  const { globalContactsInformation } = useGlobalContacts();
  const contentWidth = useContentWidth();
  // Provider-owned auth-reset counter. A long-background/logout reset bumps it
  // AND navigates to SplashReload (login); it also tears down the WebView
  // bridge, which settles any in-flight/held send with a fabricated cleanup
  // result (didWork:false). That cleanup is NOT a real payment outcome, so the
  // send screen must NOT navigate to the confirm/cancel screen off it —
  // otherwise the user sees the cancel screen flash before login. We snapshot
  // the counter at send-start and skip navigation if a reset intervened. Using
  // the provider's ref (not a consumer mirror) keeps it valid even after this
  // screen is unmounted by the reset's navigation.
  const { authResetkeyRef } = useAuthContext();
  const { tokens } = GetThemeColors();

  const isSendingPayment = useRef(null);
  const rateAtConfirmEntryRef = useRef(null);
  const swapFeeKeyRef = useRef(null);
  const progressAnimationRef = useRef(null);

  const [sendingMethod, setSendingMethod] = useState(null); // 'BTC' | 'USD'
  const [methodConfirmed, setMethodConfirmed] = useState(false);
  const [paymentFee, setPaymentFee] = useState(0);
  const didWarnAboutBudget = useRef(false);
  const [swapPaymentQuote, setSwapPaymentQuote] = useState({});
  const [rateChangeDetected, setRateChangeDetected] = useState(false);
  const [showProgressAnimation, setShowProgressAnimation] = useState(false);
  const [isCalculatingFeeQuote, setIsCalculatingFeeQuote] = useState(false);
  const heroTop = useHeroTop();

  // ── Derived totals ──────────────────────────────────────────────────────────

  const totalSplitSats = useMemo(
    () =>
      Math.round(
        splitRecipients?.reduce((sum, r) => sum + (r.amountSats || 0), 0),
      ) || 0,
    [splitRecipients],
  );

  const totalSplitDollars = useMemo(() => {
    if (!isUSDSplit) return 0;
    const cents = splitRecipients?.reduce(
      (sum, r) => sum + (r.amountCents || 0),
      0,
    );
    return (cents || 0) / 100;
  }, [isUSDSplit, splitRecipients]);

  const initialDisplayCurrency = useMemo(
    () =>
      getDefaultDisplayCurrency({
        paymentMode: paymentCurrency,
        masterInfoObject,
        fiatStats,
      }),
    [paymentCurrency, masterInfoObject, fiatStats],
  );
  const { displayCurrency, currencyRates } = useDisplayCurrencyController({
    initialCurrency: initialDisplayCurrency,
    fiatStats,
    usdFiatStats,
    masterInfoObject,
  });

  const {
    primaryDisplay,
    secondaryDisplay,
    conversionFiatStats,
    convertSatsToDisplay,
  } = useCurrencyDisplay({
    displayCurrency,
    fiatStats,
    usdFiatStats,
    currencyRates,
    masterInfoObject,
    isSendingPayment: isSendingPayment.current,
  });

  // Kept current so the success-page handoff reads the live display config
  // rather than a stale value captured in the sendPayment useCallback closure.
  const primaryDisplayRef = useRef(primaryDisplay);
  useEffect(() => {
    primaryDisplayRef.current = primaryDisplay;
  }, [primaryDisplay]);

  const displayAmount = convertSatsToDisplay(totalSplitSats);

  const { shouldWarn } = useBudgetWarning(totalSplitSats);

  // ── Balance validation ──────────────────────────────────────────────────────

  const { canPayBTC, canPayUSD } = useMemo(() => {
    // eslint-disable-next-line no-shadow -- read frozen balance, decoupled from live deps
    const { bitcoinBalance, dollarBalanceSat } = balanceRef.current;
    const price = poolInfoRef.currentPriceAInB;
    return validateSplitPayment({
      totalSats: totalSplitSats,
      paymentCurrency,
      bitcoinBalance,
      dollarBalanceSat,
      swapLimits,
      price,
      masterInfoObject,
      swapUSDPriceDollars,
      t,
    });
    // swapUSDPriceDollars used as reactive proxy for price changes
  }, [
    totalSplitSats,
    paymentCurrency,
    swapLimits,
    masterInfoObject,
    swapUSDPriceDollars,
    swapUSDPriceDollars,
  ]);

  console.log(canPayBTC, canPayUSD, 'testing');

  // ── Auto-select / initialize sending method on mount ───────────────────────

  useEffect(() => {
    if (canPayBTC && !canPayUSD) {
      setSendingMethod('BTC');
      setMethodConfirmed(true);
    } else if (canPayUSD && !canPayBTC) {
      setSendingMethod('USD');
      setMethodConfirmed(true);
    } else {
      // Both viable — default to the pre-selected method for the picker display
      const pre = selectedPaymentMethod || preSelectedPaymentMethod;
      setSendingMethod(pre === 'USD' ? 'USD' : 'BTC');
    }
  }, []);

  // ── Watch route params for method selection returning from modal ────────────

  useEffect(() => {
    const method = props.route.params?.selectedPaymentMethod;
    if (method === 'BTC' && canPayBTC) setSendingMethod('BTC');
    else if (method === 'USD' && canPayUSD) setSendingMethod('USD');
  }, [props.route.params?.selectedPaymentMethod, canPayBTC, canPayUSD]);

  // ── UI state machine ────────────────────────────────────────────────────────

  const uiState = useMemo(() => {
    if (rateChangeDetected) return 'SWAP_RATES_CHANGED';
    if (!methodConfirmed) return 'CHOOSE_METHOD';
    return 'CONFIRM_PAYMENT';
  }, [rateChangeDetected, methodConfirmed]);

  // ── Swap detection ──────────────────────────────────────────────────────────

  const needsSwap =
    (isUSDSplit && sendingMethod === 'BTC') ||
    (!isUSDSplit && sendingMethod === 'USD');

  const swapQuoteReady =
    !needsSwap ||
    (!!swapPaymentQuote && Object.keys(swapPaymentQuote).length > 0);

  const canSendPayment =
    uiState === 'CONFIRM_PAYMENT' &&
    totalSplitSats > 0 &&
    swapQuoteReady &&
    !isSendingPayment.current;

  // ── Swap fee calculation ────────────────────────────────────────────────────

  const min_usd_swap_amount = useMemo(
    () =>
      Math.round(dollarsToSats(swapLimits.usd, poolInfoRef.currentPriceAInB)),
    [swapUSDPriceDollars, swapLimits],
  );

  useEffect(() => {
    let cancelled = false;
    // eslint-disable-next-line no-shadow -- read frozen balance, decoupled from live deps
    const { bitcoinBalance, dollarBalanceSat } = balanceRef.current;

    const clearSwapFee = () => {
      swapFeeKeyRef.current = null;
      setPaymentFee(0);
      setSwapPaymentQuote({});
      setIsCalculatingFeeQuote(false);
    };

    const runSwapFeeCalc = async () => {
      try {
        if (isSendingPayment.current) return;
        if (!poolInfoRef?.currentPriceAInB || !poolInfoRef?.lpPublicKey) return;
        if (!sendingMethod || !needsSwap) {
          clearSwapFee();
          return;
        }
        setIsCalculatingFeeQuote(true);

        const price = poolInfoRef.currentPriceAInB;

        if (!isUSDSplit && sendingMethod === 'USD') {
          // USD→BTC swap: user pays USD, recipients get BTC
          const shortfallSats = totalSplitSats;
          if (shortfallSats <= 0) {
            clearSwapFee();
            return;
          }

          const key = `usd-btc:${shortfallSats}:${price}:${dollarBalanceSat}`;
          if (swapFeeKeyRef.current === key) return;
          swapFeeKeyRef.current = key;

          const amountToSendConversion = satsToDollars(shortfallSats, price);
          const usdBalanceConversion = satsToDollars(dollarBalanceSat, price);

          const maxAmount = Math.min(
            amountToSendConversion,
            usdBalanceConversion,
          );
          const usdAmount = Math.ceil(maxAmount.toFixed(2) * Math.pow(10, 6));

          const result = await simulateSwap(currentWalletMnemoinc, {
            poolId: poolInfoRef.lpPublicKey,
            assetInAddress: USD_ASSET_ADDRESS,
            assetOutAddress: BTC_ASSET_ADDRESS,
            amountIn: usdAmount,
          });

          if (cancelled) return;
          if (!result?.didWork) {
            clearSwapFee();
            return;
          }

          const fees = result.simulation.feePaidAssetIn;
          const satFee = Math.round(
            dollarsToSats(fees / Math.pow(10, 6), price),
          );

          setPaymentFee(satFee);
          setSwapPaymentQuote({
            ...result.simulation,
            warn: parseFloat(result.simulation.priceImpact) > 3,
            poolId: poolInfoRef.lpPublicKey,
            assetInAddress: USD_ASSET_ADDRESS,
            assetOutAddress: BTC_ASSET_ADDRESS,
            amountIn: usdAmount,
            satFee,
            bitcoinBalance,
            dollarBalanceSat,
          });
        }

        if (isUSDSplit && sendingMethod === 'BTC') {
          // BTC→USD swap: user pays BTC, recipients get USD
          const satAmount = Math.round(dollarsToSats(totalSplitDollars, price));
          if (satAmount <= 0) {
            clearSwapFee();
            return;
          }

          const key = `btc-usd:${satAmount}:${price}:${bitcoinBalance}`;
          if (swapFeeKeyRef.current === key) return;
          swapFeeKeyRef.current = key;

          const result = await simulateSwap(currentWalletMnemoinc, {
            poolId: poolInfoRef.lpPublicKey,
            assetInAddress: BTC_ASSET_ADDRESS,
            assetOutAddress: USD_ASSET_ADDRESS,
            amountIn: satAmount,
          });

          if (cancelled) return;
          if (!result?.didWork) {
            clearSwapFee();
            return;
          }

          const fees = Number(result.simulation.feePaidAssetIn);
          const satFee = Math.round(
            dollarsToSats(fees / Math.pow(10, 6), price) +
              satAmount * INTEGRATOR_FEE,
          );

          setPaymentFee(satFee);
          setSwapPaymentQuote({
            ...result.simulation,
            warn: parseFloat(result.simulation.priceImpact) > 3,
            poolId: poolInfoRef.lpPublicKey,
            assetInAddress: BTC_ASSET_ADDRESS,
            assetOutAddress: USD_ASSET_ADDRESS,
            amountIn: satAmount,
            satFee,
            bitcoinBalance,
            dollarBalanceSat,
          });
        }
      } catch (err) {
        console.log('error calculating fee quote', err);
      } finally {
        setIsCalculatingFeeQuote(false);
      }
    };

    runSwapFeeCalc();
    return () => {
      cancelled = true;
    };
  }, [
    sendingMethod,
    needsSwap,
    isUSDSplit,
    poolInfoRef,
    totalSplitSats,
    totalSplitDollars,
    min_usd_swap_amount,
    swapLimits.bitcoin,
    currentWalletMnemoinc,
  ]);

  // ── Rate-change detection ───────────────────────────────────────────────────

  useEffect(() => {
    if (uiState === 'CONFIRM_PAYMENT') {
      if (rateAtConfirmEntryRef.current === null) {
        rateAtConfirmEntryRef.current = swapUSDPriceDollars;
      }
      if (
        rateAtConfirmEntryRef.current !== null &&
        swapUSDPriceDollars !== rateAtConfirmEntryRef.current &&
        needsSwap &&
        !canSendPayment &&
        !isSendingPayment.current
      ) {
        setRateChangeDetected(true);
      }
    } else if (uiState !== 'SWAP_RATES_CHANGED') {
      rateAtConfirmEntryRef.current = null;
      setRateChangeDetected(false);
    }
  }, [uiState, swapUSDPriceDollars, canSendPayment, needsSwap]);

  useEffect(() => {
    if (
      uiState === 'CONFIRM_PAYMENT' &&
      shouldWarn &&
      !didWarnAboutBudget.current &&
      !isSendingPayment.current
    ) {
      didWarnAboutBudget.current = true;
      navigate.navigate('CustomHalfModal', {
        wantedContent: 'nearBudgetLimitWarning',
        sliderHight: 0.6,
        sendingAmount: totalSplitSats,
      });
    }
  }, [uiState, shouldWarn, totalSplitSats]);

  // ── Handlers ────────────────────────────────────────────────────────────────

  const handleRateChangedReset = useCallback(() => {
    rateAtConfirmEntryRef.current = null;
    setRateChangeDetected(false);
    setMethodConfirmed(false);
    setSendingMethod(
      canPayBTC && !canPayUSD
        ? 'BTC'
        : canPayUSD && !canPayBTC
        ? 'USD'
        : sendingMethod,
    );
  }, [canPayBTC, canPayUSD, sendingMethod]);

  const handleSelectPaymentMethod = useCallback(
    showNextScreen => {
      if (showNextScreen) {
        if (!sendingMethod) return;
        setMethodConfirmed(true);
      } else {
        navigate.navigate('CustomHalfModal', {
          wantedContent: 'SelectPaymentMethod',
          selectedPaymentMethod: sendingMethod || 'user-choice',
          fromPage: 'ConfirmSplitPayment',
        });
      }
    },
    [navigate, sendingMethod],
  );

  const errorMessageNavigation = useCallback(
    reason => {
      navigate.navigate('ConfirmSplitPayment', {
        enteredPaymentInfo: {},
        splitRecipients,
        errorMessage:
          reason ||
          t('wallet.sendPages.sendPaymentScreen.fallbackErrorMessage'),
      });
    },
    [navigate, t, splitRecipients],
  );

  // ── Payment execution ───────────────────────────────────────────────────────
  console.log(swapPaymentQuote);
  const sendPayment = useCallback(async () => {
    if (!canSendPayment) return;
    if (isSendingPayment.current) return;

    isSendingPayment.current = true;
    isSendingPayingEventEmiiter.emit(SENDING_PAYMENT_EVENT_NAME, true);
    setShowProgressAnimation(true);

    // Snapshot the auth-reset counter: if a reset lands while the payment is in
    // flight, its result is a bridge-cleanup (not a real outcome) and login
    // navigation has already fired — the send screen must not navigate on it.
    const startAuthResetKey = authResetkeyRef.current;

    try {
      const splitMemo = enteredPaymentInfo?.description || '';
      let executionResponse;

      if (needsSwap) {
        if (!swapPaymentQuote || !Object.keys(swapPaymentQuote).length) {
          throw new Error('Swap quote not available');
        }
        if (!poolInfoRef?.currentPriceAInB) {
          throw new Error('Pool info not available');
        }

        if (sendingMethod === 'USD') {
          // USD→BTC swap
          const formatted = calculateFlashnetAmountIn({
            baseAmountIn:
              swapPaymentQuote.amountIn +
              Number(swapPaymentQuote.feePaidAssetIn),
            isUsdAssetIn: true,
            dollarBalanceSat,
            currentPriceAInB: poolInfoRef.currentPriceAInB,
          });
          executionResponse = await executeSwap(currentWalletMnemoinc, {
            poolId: swapPaymentQuote.poolId || poolInfoRef.lpPublicKey,
            assetInAddress: USD_ASSET_ADDRESS,
            assetOutAddress: BTC_ASSET_ADDRESS,
            amountIn: formatted,
          });
        } else {
          // BTC→USD swap
          const formatted = calculateFlashnetAmountIn({
            baseAmountIn:
              swapPaymentQuote.amountIn +
              Math.round(
                dollarsToSats(
                  Number(swapPaymentQuote.feePaidAssetIn) / Math.pow(10, 6),
                ),
              ),
            isUsdAssetIn: false,
            maxBalance: bitcoinBalance,
          });
          executionResponse = await executeSwap(currentWalletMnemoinc, {
            poolId: swapPaymentQuote.poolId || poolInfoRef.lpPublicKey,
            assetInAddress: BTC_ASSET_ADDRESS,
            assetOutAddress: USD_ASSET_ADDRESS,
            amountIn: formatted,
          });
        }

        if (!executionResponse?.didWork) {
          throw new Error(
            executionResponse?.error || 'Error when executing swap',
          );
        }

        const outboundTransferId = executionResponse.swap.outboundTransferId;
        setFlashnetTransfer(outboundTransferId);

        const userSwaps = await getUserSwapHistory(currentWalletMnemoinc, 5);
        if (userSwaps.didWork) {
          const swap = userSwaps.swaps.find(
            s => s.outboundTransferId === outboundTransferId,
          );
          if (swap) setFlashnetTransfer(swap.inboundTransferId);
        }

        await waitForSwapCompletion(currentWalletMnemoinc, outboundTransferId);
      }

      let effectiveSplitRecipients = splitRecipients;
      if (needsSwap && executionResponse?.swap?.amountOut != null) {
        const amountOut = Number(executionResponse.swap.amountOut);

        if (sendingMethod === 'USD') {
          // USD→BTC: amountOut is in satoshis
          if (amountOut < totalSplitSats) {
            effectiveSplitRecipients = splitRecipients.map(r => ({
              ...r,
              amountSats: Math.floor(
                (r.proportion ?? r.amountSats / totalSplitSats) * amountOut,
              ),
            }));
          }
        } else {
          // BTC→USD: amountOut is in USD base units (10_000 per cent)
          const totalSplitCents = splitRecipients.reduce(
            (sum, r) => sum + (r.amountCents || 0),
            0,
          );
          if (amountOut < totalSplitCents * 10_000) {
            effectiveSplitRecipients = splitRecipients.map(r => ({
              ...r,
              amountCents: Math.floor(
                (r.proportion ?? (r.amountCents || 0) / totalSplitCents) *
                  (amountOut / 10_000),
              ),
            }));
          }
        }
      }

      const swapFee = needsSwap
        ? dollarsToSats(
            executionResponse.swap.feeAmount / Math.pow(10, 6),
            poolInfoRef.currentPriceAInB,
          )
        : 0;

      const result = await bulkSparkPayment(
        currentWalletMnemoinc,
        effectiveSplitRecipients,
        splitMemo,
        sparkInformation?.identityPubKey,
        {
          globalContactsInformation,
          privateKey: contactsPrivateKey,
          masterInfoObject,
          currentTime: Date.now(),
        },
        paymentCurrency,
        swapFee,
      );

      isSendingPayingEventEmiiter.emit(SENDING_PAYMENT_EVENT_NAME, false);

      // Full success: the dust finishes spreading before the Sent screen
      // condenses it back into the amount.
      if (!result?.error && !result?.failed?.length)
        await waitForDustSpread(reduced);
      if (progressAnimationRef.current) {
        progressAnimationRef.current.completeProgress();
        await new Promise(res => setTimeout(res, 600));
      }
      await waitForForground();
      // An auth reset landed mid-payment: this result is a bridge-cleanup, not a
      // real outcome, and login navigation has already fired. Emit nothing and
      // navigate nowhere — only the reset's login navigation should stand.
      if (authResetkeyRef.current !== startAuthResetKey) {
        isSendingPayment.current = false;
        return;
      }

      // bug here if tx is undefind we crash the next page
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          navigate.navigate('ConfirmTxPage', {
            transaction: result?.transaction,
            isSplitPayment: true,
            error: result.error,
            splitHasFailures: result?.failed?.length > 0,
            paymentDisplay: primaryDisplayRef.current,
          });
        });
      });
    } catch (error) {
      console.error('ConfirmSplitPayment sendPayment error:', error);
      isSendingPayment.current = false;
      isSendingPayingEventEmiiter.emit(SENDING_PAYMENT_EVENT_NAME, false);
      // A reset intervened → the throw is teardown noise, not a real failure;
      // login navigation has already fired, so don't surface an error screen.
      if (authResetkeyRef.current !== startAuthResetKey) return;
      setShowProgressAnimation(false);
      errorMessageNavigation(error.message);
    }
  }, [
    canSendPayment,
    needsSwap,
    swapPaymentQuote,
    sendingMethod,
    enteredPaymentInfo,
    currentWalletMnemoinc,
    splitRecipients,
    paymentCurrency,
    sparkInformation,
    globalContactsInformation,
    contactsPrivateKey,
    masterInfoObject,
    navigate,
    errorMessageNavigation,
    bitcoinBalance,
    dollarBalanceSat,
    poolInfoRef,
  ]);

  // Commit motion. showProgressAnimation false->true: rows fade down, the
  // to-line becomes "Sending to", the amount scatters to dust (or dims when
  // reduced motion). true->false (send failed, screen stays): all reverse and
  // the dust condenses back.
  const reduced = useReducedMotion();
  const wasSending = useRef(false);
  const dustStartedAt = useRef(0);
  const amountTextRef = useRef('');
  const [dustMode, setDustMode] = useState(null); // null | 'scatter' | 'condense'
  const [dustWanderBase, setDustWanderBase] = useState(2000);
  const [amountBox, setAmountBox] = useState(null);
  const rowsOut = useSharedValue(0); // 0 = review, 1 = sending
  const toOut = useSharedValue(0);
  const toIn = useSharedValue(0);
  const heroOpacity = useSharedValue(1);
  const swipeProgress = useSharedValue(0);
  useSwipeDust(swipeProgress, setDustMode, !reduced);

  useEffect(() => {
    const was = wasSending.current;
    wasSending.current = showProgressAnimation;
    if (was === showProgressAnimation) return;
    const slide = reduced ? fadeMs : 200;
    const ease = { duration: slide, easing: Easing.out(Easing.cubic) };
    if (showProgressAnimation) {
      rowsOut.value = withTiming(1, ease);
      toOut.value = withTiming(1, { duration: reduced ? fadeMs : 150 });
      toIn.value = withTiming(1, { duration: slide });
      if (reduced) {
        heroOpacity.value = withTiming(0.4, { duration: fadeMs });
      } else {
        dustStartedAt.current = Date.now();
        setDustMode('scatter');
      }
      setDustHandoff({ text: amountTextRef.current, startedAt: Date.now() });
    } else {
      clearDustHandoff();
      rowsOut.value = withTiming(0, ease);
      toOut.value = withTiming(0, { duration: slide });
      toIn.value = withTiming(0, { duration: reduced ? fadeMs : 150 });
      if (dustMode === 'scatter') {
        setDustWanderBase(Date.now() - dustStartedAt.current);
        setDustMode('condense');
      } else {
        heroOpacity.value = withTiming(1, { duration: fadeMs });
      }
    }
  }, [showProgressAnimation]);

  const handleDustReady = useCallback(() => {
    heroOpacity.value = 0;
  }, []);
  // The dust stays mounted (idle) and keeps drawing the amount.
  const handleDustDone = useCallback(() => setDustMode(null), []);

  const rowsStyle = useAnimatedStyle(() => ({
    opacity: 1 - rowsOut.value,
    transform: [{ translateY: reduced ? 0 : 8 * rowsOut.value }],
  }));
  const toLineStyle = useAnimatedStyle(() => ({ opacity: 1 - toOut.value }));
  const sendingToStyle = useAnimatedStyle(() => ({ opacity: toIn.value }));
  const heroStyle = useAnimatedStyle(() => ({ opacity: heroOpacity.value }));

  // ── Early exit for error state ──────────────────────────────────────────────

  if (errorMessage) {
    return <ErrorWithPayment reason={errorMessage} />;
  }

  // ── Derived display ─────────────────────────────────────────────────────────

  const sendingAsset =
    sendingMethod === 'USD' || (!sendingMethod && isUSDSplit)
      ? t('constants.dollars_upper')
      : t('constants.bitcoin_upper');

  // ── Render ──────────────────────────────────────────────────────────────────

  const displayDetails = {
    masterInfoObject,
    primaryDisplay,
    secondaryDisplay,
    conversionFiatStats,
    fiatStats,
  };
  const amountText = formatAmountText(displayAmount, displayDetails);
  amountTextRef.current = amountText;
  const secondaryText = formatSecondaryText(totalSplitSats, displayDetails);
  const isConfirm = uiState === 'CONFIRM_PAYMENT';
  const Body = isConfirm ? View : CustomScrollView;
  const feeText = formatFeeText(paymentFee, displayDetails);

  // Names and shares for the recipient row. Display only: equal shares differ
  // by at most the remainder the last person absorbs.
  const splitNames = (splitRecipients || []).map(
    r =>
      String(r?.contact?.name || r?.contact?.uniqueName || '')
        .trim()
        .split(/\s+/)[0],
  );
  const splitNamesText =
    splitNames.length <= 1
      ? t('wallet.sendPages.reviewParts.splitNamesOne', {
          first: splitNames[0] || '',
        })
      : splitNames.length === 2
      ? t('wallet.sendPages.reviewParts.splitNamesTwo', {
          first: splitNames[0],
          second: splitNames[1],
        })
      : splitNames.length === 3
      ? t('wallet.sendPages.reviewParts.splitNamesThree', {
          first: splitNames[0],
          second: splitNames[1],
          third: splitNames[2],
        })
      : t('wallet.sendPages.reviewParts.splitNamesMore', {
          first: splitNames[0],
          second: splitNames[1],
          third: splitNames[2],
          count: splitNames.length - 3,
        });
  const shareValues = (splitRecipients || []).map(r =>
    isUSDSplit ? r?.amountCents || 0 : r?.amountSats || 0,
  );
  const isEvenSplit =
    shareValues.length > 0 &&
    Math.max(...shareValues) - Math.min(...shareValues) <
      Math.max(shareValues.length, 1);
  const splitShareText = isEvenSplit
    ? t('wallet.sendPages.reviewParts.splitEach', {
        amount: formatAmountText(
          convertSatsToDisplay(splitRecipients?.[0]?.amountSats),
          displayDetails,
        ),
      })
    : t('wallet.sendPages.reviewParts.splitDifferent');

  return (
    <GlobalThemeView useStandardWidth={false}>
      <View style={[styles.replacementContainer, { width: contentWidth }]}>
        <TopBar title={t('constants.send')} />
        {/* Confirm: hero fixed, only the rows scroll (FadedRows) */}
        <Body
          {...(isConfirm
            ? { style: [styles.body, { paddingTop: heroTop }] }
            : {
                contentContainerStyle:
                  uiState === 'SWAP_RATES_CHANGED'
                    ? styles.swapContainer
                    : styles.balanceScrollContainer,
              })}
        >
          {/* Amount display — always shown except during rate-change intercept */}
          {uiState !== 'SWAP_RATES_CHANGED' && (
            <View
              style={styles.hero}
              onLayout={
                isConfirm
                  ? e => {
                      const { width, height } = e.nativeEvent.layout;
                      setAmountBox(b =>
                        b && b.width === width && b.height === height
                          ? b
                          : { width, height },
                      );
                    }
                  : undefined
              }
            >
              {!isConfirm && (
                <ThemeText
                  styles={[styles.secondary, { color: tokens.muted }]}
                  content={t('wallet.sendPages.reviewParts.sending')}
                />
              )}
              <Animated.View style={isConfirm ? heroStyle : undefined}>
                <AmountHero
                  amount={amountText}
                  formatAmount={false}
                  amountSize={AMOUNT_HERO_SIZE.primary}
                />
              </Animated.View>
              {isConfirm && !reduced && (
                <AmountDust
                  mode={dustMode}
                  progress={swipeProgress}
                  text={amountText}
                  box={amountBox}
                  color={tokens.ink}
                  wanderBase={dustWanderBase}
                  onReady={handleDustReady}
                  onDone={handleDustDone}
                />
              )}
            </View>
          )}

          {/* Recipient line, then flush rows */}
          {isConfirm && (
            <>
              <View style={styles.toLine}>
                <Animated.View
                  style={[styles.line, toLineStyle]}
                  accessible
                  accessibilityLabel={splitNamesText}
                  pointerEvents="none"
                >
                  <ThemeText
                    styles={[styles.lineText, { color: tokens.muted }]}
                    content={t('wallet.sendPages.reviewParts.to')}
                  />
                  <SplitAvatars contacts={splitRecipients} />
                  <ThemeText
                    styles={[
                      styles.lineText,
                      styles.lineNames,
                      { color: tokens.ink },
                    ]}
                    CustomNumberOfLines={2}
                    content={splitNamesText}
                  />
                </Animated.View>
                <Animated.View
                  style={[styles.sendingTo, sendingToStyle]}
                  pointerEvents="none"
                >
                  <ThemeText
                    styles={[styles.lineText, { color: tokens.muted }]}
                    CustomNumberOfLines={2}
                    content={t('wallet.stablecoinSend.sendingTo', {
                      address: splitNamesText,
                    })}
                  />
                </Animated.View>
              </View>
              <View style={styles.spacer} />
              <FadedRows style={styles.rows}>
                <Animated.View
                  pointerEvents={showProgressAnimation ? 'none' : 'auto'}
                  style={rowsStyle}
                >
                  <View style={styles.row}>
                    <ThemeText
                      variant="body"
                      CustomNumberOfLines={1}
                      styles={{ color: tokens.muted }}
                      content={splitShareText}
                    />
                  </View>
                  <View
                    style={[
                      styles.divider,
                      { backgroundColor: tokens.divider },
                    ]}
                  />
                  {!!secondaryText && (
                    <>
                      <View style={styles.row}>
                        <ThemeText
                          variant="body"
                          styles={{ color: tokens.muted }}
                          content={
                            primaryDisplay.denomination === 'fiat'
                              ? t('wallet.stablecoinSend.bitcoinAmount')
                              : t('wallet.sendPages.reviewParts.fiatAmount', {
                                  currency:
                                    secondaryDisplay?.forceCurrency ||
                                    masterInfoObject.fiatCurrency,
                                })
                          }
                        />
                        <ThemeText
                          variant="body"
                          CustomNumberOfLines={1}
                          styles={styles.rowValue}
                          content={secondaryText}
                        />
                      </View>
                      <View
                        style={[
                          styles.divider,
                          { backgroundColor: tokens.divider },
                        ]}
                      />
                    </>
                  )}
                  <View style={styles.row}>
                    <ThemeText
                      variant="body"
                      styles={{ color: tokens.muted }}
                      content={t('constants.fee')}
                    />
                    {isCalculatingFeeQuote ? (
                      <SkeletonBar width={96} height={14} borderRadius={7} />
                    ) : (
                      <ThemeText
                        variant="body"
                        CustomNumberOfLines={1}
                        styles={styles.rowValue}
                        content={feeText}
                      />
                    )}
                  </View>
                </Animated.View>
              </FadedRows>
            </>
          )}

          {/* Payment method picker */}
          {uiState === 'CHOOSE_METHOD' && (
            <PaymentMethod
              determinePaymentMethod={
                canPayBTC && canPayUSD
                  ? sendingMethod || 'user-choice'
                  : sendingMethod
              }
              handleSelectPaymentMethod={() => handleSelectPaymentMethod(false)}
              bitcoinBalance={bitcoinBalance}
              dollarBalanceToken={dollarBalanceToken}
              masterInfoObject={masterInfoObject}
              fiatStats={fiatStats}
              uiState={uiState}
              t={t}
              showBitcoinCardOnly={!canPayUSD}
              containerStyles={styles.card}
            />
          )}

          {/* Rates changed */}
          {uiState === 'SWAP_RATES_CHANGED' && <SwapRatesChangedState />}
        </Body>

        {/* CHOOSE_METHOD — continue button */}
        {uiState === 'CHOOSE_METHOD' && (
          <BottomActions>
            <CustomButton
              size="regular"
              buttonStyles={{
                ...CENTER,
                opacity: sendingMethod ? 1 : HIDDEN_OPACITY,
              }}
              actionFunction={() => handleSelectPaymentMethod(true)}
              textContent={t('constants.review')}
            />
          </BottomActions>
        )}

        {/* SWAP_RATES_CHANGED — reset CTA */}
        {uiState === 'SWAP_RATES_CHANGED' && (
          <BottomActions>
            <CustomButton
              size="regular"
              buttonStyles={{ alignSelf: 'stretch', ...CENTER }}
              actionFunction={handleRateChangedReset}
              textContent={t(
                'wallet.sendPages.sendPaymentScreen.swapRatesChangedButton',
              )}
            />
          </BottomActions>
        )}

        {/* CONFIRM_PAYMENT — swipe slider or progress animation */}
        {uiState === 'CONFIRM_PAYMENT' && (
          <BottomActions fade={false}>
            <View style={styles.buttonContainer}>
              {showProgressAnimation ? (
                <SliderProgressAnimation
                  ref={progressAnimationRef}
                  isVisible={showProgressAnimation}
                  textColor={tokens.onAccent}
                  backgroundColor={tokens.accent}
                  width={1}
                />
              ) : (
                <SwipeButtonNew
                  variant="redesign"
                  title={t('wallet.sendPages.reviewParts.slideToSend')}
                  onSwipeSuccess={sendPayment}
                  progress={swipeProgress}
                  resetAfterSuccessAnimDuration={true}
                  shouldResetAfterSuccess={!canSendPayment}
                  containerStyles={{
                    opacity: canSendPayment ? 1 : HIDDEN_OPACITY,
                  }}
                />
              )}
            </View>
          </BottomActions>
        )}
      </View>
    </GlobalThemeView>
  );
}

// Up to three overlapping avatars for the recipient row (SendReview split).
function SplitAvatars({ contacts = [] }) {
  const { cache } = useImageCache();
  const { tokens } = GetThemeColors();
  return (
    <View style={styles.avatars}>
      {contacts.slice(0, 3).map(({ contact }, index) => (
        <View
          key={contact?.uuid || index}
          style={[
            styles.avatarRing,
            { backgroundColor: tokens.surface },
            index > 0 && styles.avatarOverlap,
          ]}
        >
          <ContactAvatar
            name={contact?.name || contact?.uniqueName}
            seed={contact?.uuid}
            address={contact?.receiveAddress}
            updated={cache[contact?.uuid]?.updated}
            uri={cache[contact?.uuid]?.localUri}
            size={22}
            fontSize={10}
          />
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  replacementContainer: {
    flex: 1,
    ...CENTER,
  },
  hero: { alignItems: 'center' },
  secondary: { marginTop: 4, textAlign: 'center' },
  toLine: { marginTop: 10, alignItems: 'center' },
  line: {
    maxWidth: 300,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  lineText: { ...TYPE.body, textAlign: 'center' },
  lineNames: { flexShrink: 1 },
  sendingTo: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
  },
  spacer: { flexGrow: 1, minHeight: 24 },
  rows: { marginBottom: CONTENT_KEYBOARD_OFFSET },
  row: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingVertical: 8,
  },
  rowValue: { flexShrink: 1, textAlign: 'right' },
  divider: { height: StyleSheet.hairlineWidth },
  avatars: { flexDirection: 'row', alignItems: 'center' },
  avatarRing: { borderRadius: 13, padding: 1 },
  avatarOverlap: { marginLeft: -8 },
  swapContainer: { flexGrow: 1, paddingTop: 132, paddingBottom: FADE },
  body: { flex: 1 },
  balanceScrollContainer: {
    flexGrow: 1,
    paddingTop: 72,
    paddingBottom: FADE,
  },
  buttonContainer: {
    alignItems: 'center',
    justifyContent: 'center',
  },
});
