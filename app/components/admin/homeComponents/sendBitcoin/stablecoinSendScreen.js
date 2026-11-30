import { StyleSheet, TouchableOpacity, View } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import CustomScrollView from '../../../../functions/CustomElements/scrollView';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigation, useRoute } from '@react-navigation/native';
import { useTranslation } from 'react-i18next';

import {
  GlobalThemeView,
  ThemeText,
} from '../../../../functions/CustomElements';
import CustomButton from '../../../../functions/CustomElements/button';
import TopBar, {
  TOPBAR_SIDE,
} from '../../../../functions/CustomElements/redesign/TopBar';
import AmountHero from '../../../../functions/CustomElements/redesign/AmountHero';
import CurrencyButton from '../../../../functions/CustomElements/redesign/CurrencyButton';
import PaymentMethod from '../../../../functions/CustomElements/redesign/PaymentMethod';
import ThemeIcon from '../../../../functions/CustomElements/themeIcon';
import useContentWidth from '../../../../functions/CustomElements/redesign/useContentWidth';
import CustomNumberKeyboard from '../../../../functions/CustomElements/customNumberKeyboard';
import SwipeButtonNew from '../../../../functions/CustomElements/sliderButton';

import GetThemeColors from '../../../../hooks/themeColors';
import {
  AMOUNT_HERO_SIZE,
  APPROXIMATE_SYMBOL,
  CENTER,
  CONTENT_KEYBOARD_OFFSET,
  ICONS,
  TYPE,
  USDB_TOKEN_ID,
} from '../../../../constants';
import { HIDDEN_OPACITY } from '../../../../constants/theme';
import { fadeMs, useReducedMotion } from '../../../../constants/motion';
import { useNodeContext } from '../../../../../context-store/nodeContext';
import useDisplayUsdRate from '../../../../hooks/useDisplayUsdRate';
import { useKeysContext } from '../../../../../context-store/keys';
import { useActiveCustodyAccount } from '../../../../../context-store/activeAccount';
import {
  isSendingPayingEventEmiiter,
  SENDING_PAYMENT_EVENT_NAME,
  useSparkWallet,
} from '../../../../../context-store/sparkContext';
import { useUserBalanceContext } from '../../../../../context-store/userBalanceContext';
import { useFlashnet } from '../../../../../context-store/flashnetContext';
import { useGlobalContextProvider } from '../../../../../context-store/context';

import fetchBackend from '../../../../../db/handleBackend';
import {
  sendSparkPayment,
  sendSparkTokens,
  getSparkPaymentFeeEstimate,
} from '../../../../functions/spark';
import { bulkUpdateSparkTransactions } from '../../../../functions/spark/transactions';
import {
  calculateFlashnetAmountIn,
  dollarsToSats,
} from '../../../../functions/spark/flashnet';
import useCurrencyDisplay from '../../../../hooks/useCurrencyDisplay';
import useAmountInputConversion from '../../../../hooks/useAmountInputConversion';
import useDisplayCurrencyController from '../../../../hooks/useDisplayCurrencyController';
import displayCorrectDenomination from '../../../../functions/displayCorrectDenomination';
import { formatAmountText, formatFeeText } from './functions/formatSendText';
import { formatStablecoinAmount } from '../../../../functions/sendBitcoin';
import { SliderProgressAnimation } from '../../../../functions/CustomElements/sendPaymentAnimation';
import { formatBalanceAmount } from '../../../../functions';
import { useBudgetWarning } from '../../../../hooks/useBudgetWarning';
import {
  getDefaultDisplayCurrency,
  normalizeDisplayCurrency,
} from '../../../../functions/displayCurrency';
import { Image } from 'expo-image';
import { formatCountdown } from '../../../../functions/timeFormatter';
import { useAuthContext } from '../../../../../context-store/authContext';
import { waitForForground } from '../../../../hooks/useWaitForForground';
import useBlockSendDuringExit from '../../../../functions/unilateralExit/useBlockSendDuringExit';
import FadedRows from '../../../../functions/CustomElements/redesign/FadedRows';
import BottomActions from '../../../../functions/CustomElements/redesign/BottomActions';
import { FADE_TOP } from '../../../../functions/CustomElements/redesign/TopFade';
import useHeroTop from '../../../../screens/inAccount/confirmTx/useHeroTop';
import AmountDust, {
  useSwipeDust,
} from '../../../../screens/inAccount/confirmTx/AmountDust';
import {
  setDustHandoff,
  waitForDustSpread,
} from '../../../../screens/inAccount/confirmTx/dustModel';

const QUOTE_TTL_MS = 115_000;

export default function StablecoinSendScreen() {
  useBlockSendDuringExit();
  const navigate = useNavigation();
  const route = useRoute();
  const {
    address,
    chain,
    chainLabel,
    asset,
    selectedPaymentMethod,
    prefillAmount,
  } = route.params;
  const { t } = useTranslation();

  const { tokens } = GetThemeColors();
  const contentWidth = useContentWidth();
  const heroTop = useHeroTop();
  const didWarnAboutBudget = useRef(null);
  const { fiatStats } = useNodeContext();
  const usdFiatStats = useDisplayUsdRate();
  const { masterInfoObject } = useGlobalContextProvider();
  const { contactsPrivateKey, publicKey } = useKeysContext();
  const { currentWalletMnemoinc } = useActiveCustodyAccount();
  const { sparkInformation } = useSparkWallet();
  const { bitcoinBalance, dollarBalanceToken, dollarBalanceSat } =
    useUserBalanceContext();
  const { poolInfoRef } = useFlashnet();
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

  const [screenMode, setScreenMode] = useState('EDIT_AMOUNT'); // 'EDIT_AMOUNT' | 'CONFIRM_PAYMENT'
  const [rawInput, setRawInput] = useState('');
  console.log(rawInput);

  const [quote, setQuote] = useState(null);
  const [quoteLoading, setQuoteLoading] = useState(false);
  const [quoteError, setQuoteError] = useState(null);
  const [countdown, setCountdown] = useState(null);
  const [sending, setSending] = useState(false);
  const [retriggerQuoteFetch, setRetriggerQuoteFetch] = useState(0);

  const debounceRef = useRef(null);
  const countdownRef = useRef(null);
  const quoteExpiresAt = useRef(null);
  const isSendingPayment = useRef(null);
  const progressAnimationRef = useRef(null);
  const fetchTokenRef = useRef(0);
  const balanceRef = useRef({
    bitcoin: bitcoinBalance,
    dollarToken: dollarBalanceToken,
  });
  balanceRef.current.bitcoin = bitcoinBalance;
  balanceRef.current.dollarToken = dollarBalanceToken;

  const sourceMethod = selectedPaymentMethod || 'BTC';
  const initialDisplayCurrency = useMemo(
    () =>
      // A URI amount is in stablecoin (dollar) units, so it is entered as USD.
      sourceMethod === 'USD' || prefillAmount != null
        ? 'USD'
        : getDefaultDisplayCurrency({
            paymentMode: sourceMethod,
            masterInfoObject,
            fiatStats,
          }),
    [sourceMethod, prefillAmount, masterInfoObject, fiatStats],
  );

  const { displayCurrency, currencyRates, isLoadingRate, selectCurrency } =
    useDisplayCurrencyController({
      initialCurrency: initialDisplayCurrency,
      fiatStats,
      usdFiatStats,
      masterInfoObject,
    });

  useEffect(() => {
    isSendingPayment.current = sending;
  }, [sending]);

  const { primaryDisplay, conversionFiatStats, convertDisplayToSats } =
    useCurrencyDisplay({
      displayCurrency: sourceMethod === 'USD' ? 'USD' : displayCurrency,
      fiatStats,
      usdFiatStats,
      currencyRates,
      masterInfoObject,
      isSendingPayment: isSendingPayment.current,
    });
  const { exactSats } = useAmountInputConversion({
    amount: rawInput,
    setAmount: setRawInput,
    primaryDisplay,
    conversionFiatStats,
  });

  // Kept current so the success-page handoff reads the live display config
  // rather than a stale value captured in the handleSend useCallback closure.
  const primaryDisplayRef = useRef(primaryDisplay);
  useEffect(() => {
    primaryDisplayRef.current = primaryDisplay;
  }, [primaryDisplay]);

  const convertedSendAmount = exactSats ?? convertDisplayToSats(rawInput);

  // Apply the URI amount once, and only while entry is in USD, so dollars are
  // never read as sats (or another currency).
  const didPrefillRef = useRef(false);
  useEffect(() => {
    if (didPrefillRef.current || prefillAmount == null) return;
    if (
      primaryDisplay.denomination !== 'fiat' ||
      primaryDisplay.forceCurrency !== 'USD'
    )
      return;
    didPrefillRef.current = true;
    setRawInput(String(prefillAmount));
  }, [prefillAmount, primaryDisplay]);

  // No fresh USD rate -> entry falls back to sats, so rawInput is not dollars.
  const usdEntryUnavailable =
    sourceMethod === 'USD' &&
    !(
      primaryDisplay.denomination === 'fiat' &&
      primaryDisplay.forceCurrency === 'USD'
    );

  const { shouldWarn } = useBudgetWarning(convertedSendAmount);

  const clearCountdown = useCallback(() => {
    if (countdownRef.current) clearInterval(countdownRef.current);
    countdownRef.current = null;
    setCountdown(null);
  }, []);

  const startCountdown = useCallback(
    expiresAt => {
      clearCountdown();
      quoteExpiresAt.current = expiresAt;
      countdownRef.current = setInterval(() => {
        const remaining = quoteExpiresAt.current - Date.now();
        if (remaining <= 0) {
          clearInterval(countdownRef.current);
          countdownRef.current = null;
          setCountdown(null);
          setQuote(null);
          setRetriggerQuoteFetch(prev => prev + 1);
        } else {
          setCountdown(remaining);
        }
      }, 1000);
    },
    [clearCountdown, t],
  );

  const fetchQuote = useCallback(
    async (sats, myToken) => {
      if (sats <= 0 || !contactsPrivateKey || !publicKey) return;
      setQuoteError(null);
      setQuote(null);
      clearCountdown();
      try {
        const apiSourceMethod = sourceMethod === 'BTC' ? 'spark' : 'usdb';
        // Adding flag for backend to not manipulate the amount so we don't cause balance issues + failures
        const maxBalance =
          sourceMethod === 'BTC'
            ? balanceRef.current.bitcoin
            : balanceRef.current.dollarToken * Math.pow(10, 6);
        const isUsingMax = maxBalance > 0 && sats >= maxBalance * 0.98;

        // ── stale-response guard ──────────────────────────────────────────────
        if (myToken !== fetchTokenRef.current) return;
        const result = await fetchBackend(
          'createFlashnetStablecoinQuoteV2',
          {
            recipientAddress: address,
            destinationChain: chain,
            destinationAsset: asset,
            amountSats: sats,
            sourceMethod: apiSourceMethod,
            refundAddress: sparkInformation.sparkAddress,
            isUsingMax,
          },
          contactsPrivateKey,
          publicKey,
        );

        // ── stale-response guard ──────────────────────────────────────────────
        if (myToken !== fetchTokenRef.current) return;

        if (!result || result.error) {
          const { code, minimumSats } = result.error;

          if (code === 'amount_too_small') {
            if (minimumSats) {
              throw new Error(
                t('flashnetUSDCUSDTMessages.amount_too_small_minimum', {
                  minimumSats,
                }),
              );
            }
            throw new Error(
              t('flashnetUSDCUSDTMessages.amount_too_small_chain_fees'),
            );
          }

          throw new Error(t(`flashnetUSDCUSDTMessages.${code}`));
        }

        const expiresAt = result.expiresAt || Date.now() + QUOTE_TTL_MS;
        const formattedFee =
          sourceMethod === 'BTC'
            ? result.fee
            : dollarsToSats(
                result?.fee / Math.pow(10, 6),
                poolInfoRef.currentPriceAInB,
              );
        setQuote({ ...result, fee: formattedFee, expiresAt });
        startCountdown(expiresAt);
      } catch (err) {
        // Only surface the error if this is still the active request
        if (myToken !== fetchTokenRef.current) return;
        setQuoteError(err.message || t('wallet.stablecoinSend.quoteError'));
      } finally {
        // Only clear loading if this is still the active request
        if (myToken === fetchTokenRef.current) {
          setQuoteLoading(false);
        }
      }
    },
    [
      address,
      chain,
      asset,
      sourceMethod,
      contactsPrivateKey,
      publicKey,
      clearCountdown,
      startCountdown,
      t,
    ],
  );

  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (rawInput > 0 && !usdEntryUnavailable) {
      const exceedsBalance =
        sourceMethod === 'BTC'
          ? convertedSendAmount > balanceRef.current.bitcoin
          : Number(rawInput) > Number(balanceRef.current.dollarToken);

      // Stop quote fetch if we do not have an available balance
      if (exceedsBalance) {
        fetchTokenRef.current += 1;
        setQuoteLoading(false);
        setQuote(null);
        setQuoteError(null);
        clearCountdown();
        return;
      }

      setQuoteLoading(true);
      // Invalidate any in-flight response right now, before the debounce fires.
      fetchTokenRef.current += 1;

      //  Find max balance without going over actual user balance
      const amountIn = calculateFlashnetAmountIn({
        baseAmountIn:
          sourceMethod === 'BTC'
            ? exactSats ?? convertDisplayToSats(rawInput)
            : rawInput * Math.pow(10, 6),
        isUsdAssetIn: sourceMethod === 'USD',
        dollarBalanceSat,
        maxBalance: bitcoinBalance,
        currentPriceAInB: poolInfoRef.currentPriceAInB,
        bufferMultiplier: 1,
      });

      debounceRef.current = setTimeout(
        () => fetchQuote(amountIn, fetchTokenRef.current),
        800,
      );
    } else {
      fetchTokenRef.current += 1;
      setQuoteLoading(false);
      setQuote(null);
      setQuoteError(null);
      clearCountdown();
    }
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [
    rawInput,
    exactSats,
    sourceMethod,
    usdEntryUnavailable,
    fetchQuote,
    clearCountdown,
    retriggerQuoteFetch,
  ]);

  useEffect(() => {
    return () => {
      clearCountdown();
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [clearCountdown]);

  // Handle back press from CONFIRM_PAYMENT — return to EDIT_AMOUNT
  useEffect(() => {
    const unsubscribe = navigate.addListener('beforeRemove', e => {
      if (screenMode !== 'CONFIRM_PAYMENT') return;
      if (isSendingPayment.current) return;
      e.preventDefault();
      setScreenMode('EDIT_AMOUNT');
    });
    return unsubscribe;
  }, [navigate, screenMode]);

  const openPicker = () => {
    if (isConfirmMode || sourceMethod === 'USD') return;

    navigate.navigate('CustomHalfModal', {
      wantedContent: 'displayCurrencySelect',
      sliderHight: 0.6,
      currentCurrency: displayCurrency,
      onSelectCurrency: async code => {
        const response = await selectCurrency(code);
        return response;
      },
    });
  };

  const handleMethodToggle = () => {
    navigate.navigate('CustomHalfModal', {
      wantedContent: 'SelectPaymentMethod',
      selectedPaymentMethod: sourceMethod,
      fromPage: 'StablecoinSendScreen',
    });
  };

  const handleSend = useCallback(async () => {
    if (!quote || sending) return;
    if (Date.now() >= quote.expiresAt) {
      setQuoteError(t('wallet.stablecoinSend.quoteExpired'));
      setQuote(null);
      clearCountdown();
      setScreenMode('EDIT_AMOUNT');
      return;
    }

    setSending(true);
    // Snapshot the auth-reset counter: if a reset lands while the payment is in
    // flight, its result is a bridge-cleanup (not a real outcome) and login
    // navigation has already fired — the send screen must not navigate on it.
    const startAuthResetKey = authResetkeyRef.current;
    isSendingPayingEventEmiiter.emit(SENDING_PAYMENT_EVENT_NAME, true);
    clearCountdown();

    try {
      let result;
      if (sourceMethod === 'BTC') {
        // Spark charges its fee on top of the amount, so the balance must cover both.
        const feeResponse = await getSparkPaymentFeeEstimate(
          quote.depositAddress,
          Number(quote.amountIn),
          currentWalletMnemoinc,
        );
        if (!feeResponse.didWork)
          throw new Error(
            feeResponse.error || 'Unable to get Spark fee estimation',
          );
        if (
          Number(quote.amountIn) + feeResponse.response >
          Number(balanceRef.current.bitcoin)
        )
          throw new Error(t('wallet.sendPages.acceptButton.balanceError'));
        result = await sendSparkPayment({
          receiverSparkAddress: quote.depositAddress,
          amountSats: Number(quote.amountIn),
          mnemonic: currentWalletMnemoinc,
          maxFeeSats: feeResponse.response,
        });
      } else {
        // USDb: quote.amountIn is in token micro-units (e.g. 1_000_000 = $1)
        result = await sendSparkTokens({
          tokenIdentifier: USDB_TOKEN_ID,
          tokenAmount: Number(quote.amountIn),
          receiverSparkAddress: quote.depositAddress,
          mnemonic: currentWalletMnemoinc,
        });
      }

      if (!result.didWork) throw new Error(result.error);

      const sparkTransferId =
        sourceMethod === 'USD' ? result.response : result.response?.id;

      const pendingTx = {
        id: sparkTransferId,
        paymentStatus: 'pending',
        paymentType: 'spark',
        accountId: sparkInformation.identityPubKey,
        details: {
          amount: quote.amountIn,
          fee: quote?.fee,
          totalFee: 0,
          supportFee: 0,
          description: '',
          address: quote.depositAddress,
          sourceSparkAddress: sparkInformation.sparkAddress,
          time: Date.now(),
          createdAt: Date.now(),
          direction: 'OUTGOING',
          isFlashnetStablecoin: true,
          quoteId: quote.quoteId,
          destinationAddress: address,
          destinationChain: chain,
          destinationAsset: asset,
          sourceMethod,
          isLRC20Payment: sourceMethod === 'USD',
          ...(sourceMethod === 'USD' ? { LRC20Token: USDB_TOKEN_ID } : {}),
        },
      };

      await bulkUpdateSparkTransactions([pendingTx], 'fullUpdate');

      fetchBackend(
        'submitFlashnetStablecoinOrder',
        {
          quoteId: quote.quoteId,
          sparkTxHash: sparkTransferId,
          sourceSparkAddress: sparkInformation.sparkAddress,
        },
        contactsPrivateKey,
        publicKey,
      );

      // Errors throw above, so this is success: the dust finishes spreading
      // before the Sent screen condenses it back into the amount.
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

      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          navigate.navigate('ConfirmTxPage', {
            transaction: pendingTx,
            paymentDisplay: primaryDisplayRef.current,
            displayAmount: rawInput,
            stablecoinInfo: { asset, label: chainLabel },
          });
        });
      });
    } catch (err) {
      console.log(err, 'error navigating to bla bla bla');
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          navigate.navigate('ConfirmTxPage', {
            transaction: {},
            error: err.message,
            lnurlAddress: undefined,
            blitzContactInfo: undefined,
            stablecoinInfo: { asset, label: chainLabel },
          });
        });
      });
    } finally {
      isSendingPayingEventEmiiter.emit(SENDING_PAYMENT_EVENT_NAME, false);
    }
  }, [
    quote,
    sending,
    sourceMethod,
    navigate,
    currentWalletMnemoinc,
    sparkInformation,
    address,
    chain,
    asset,
    contactsPrivateKey,
    publicKey,
    clearCountdown,
    t,
    rawInput,
    chainLabel,
    asset,
  ]);

  const isQuoteLoading =
    (quoteLoading || (quote && countdown === null)) && !sending;

  const hasEnoughBalance =
    sourceMethod === 'BTC'
      ? convertedSendAmount <= Number(bitcoinBalance)
      : Number(rawInput) <= Number(dollarBalanceToken);

  const canConfirm =
    !!quote &&
    !isQuoteLoading &&
    !sending &&
    convertedSendAmount > 0 &&
    hasEnoughBalance;

  const canReview =
    (convertedSendAmount > 0 && hasEnoughBalance && !sending && quote) ||
    quoteLoading;

  const handleReview = useCallback(() => {
    if (!convertedSendAmount || convertedSendAmount <= 0) {
      navigate.navigate('ErrorScreen', {
        errorMessage: t('wallet.stablecoinSend.noAmount'),
      });
      return;
    }

    if (!hasEnoughBalance) {
      navigate.navigate('ErrorScreen', {
        errorMessage: t('screens.inAccount.swapsPage.insufficientBalance'),
      });
      return;
    }

    if (isQuoteLoading) {
      navigate.navigate('ErrorScreen', {
        errorMessage: t('wallet.stablecoinSend.quoteStillLoading'),
      });
      return;
    }

    if (quoteError) {
      navigate.navigate('ErrorScreen', { errorMessage: quoteError });
      return;
    }

    if (!quote) {
      navigate.navigate('ErrorScreen', {
        errorMessage: t('wallet.stablecoinSend.noQuote'),
      });
      return;
    }

    if (Date.now() >= quote.expiresAt) {
      setQuoteError(t('wallet.stablecoinSend.quoteExpired'));
      setQuote(null);
      clearCountdown();
      return;
    }
    setScreenMode('CONFIRM_PAYMENT');
  }, [
    canConfirm,
    quote,
    quoteError,
    clearCountdown,
    t,
    convertedSendAmount,
    isQuoteLoading,
    sourceMethod,
    rawInput,
    bitcoinBalance,
    dollarBalanceToken,
    navigate,
    hasEnoughBalance,
  ]);

  const isConfirmMode = screenMode === 'CONFIRM_PAYMENT';
  const Body = isConfirmMode ? View : CustomScrollView;

  const receiveAmountContent = `${APPROXIMATE_SYMBOL}${formatBalanceAmount(
    formatStablecoinAmount(
      quote?.estimatedOut || 0,
      2,
      chain === 'bsc' ? 18 : 6,
    ),
    false,
    masterInfoObject,
  )} ${asset}`;

  useEffect(() => {
    if (
      isConfirmMode &&
      shouldWarn &&
      !didWarnAboutBudget.current &&
      !isSendingPayment.current
    ) {
      didWarnAboutBudget.current = true;
      navigate.navigate('CustomHalfModal', {
        wantedContent: 'nearBudgetLimitWarning',
        sliderHight: 0.6,

        sendingAmount: convertedSendAmount,
      });
    }
  }, [isConfirmMode, shouldWarn, convertedSendAmount]);

  const displayDetails = {
    masterInfoObject,
    primaryDisplay,
    conversionFiatStats,
    fiatStats,
  };
  const amountText = formatAmountText(rawInput || 0, displayDetails);
  const feeText = formatFeeText(
    isQuoteLoading ? 0 : quote?.fee || 0,
    displayDetails,
  );
  const bitcoinAmountText = displayCorrectDenomination({
    amount: quote?.amountIn || 0,
    masterInfoObject: { ...masterInfoObject, userBalanceDenomination: 'sats' },
    fiatStats,
  });
  const usdAmountText = displayCorrectDenomination({
    amount: quote?.amountIn || 0,
    masterInfoObject: { ...masterInfoObject, userBalanceDenomination: 'fiat' },
    forceCurrency: 'USD',
    fiatStats: usdFiatStats,
  });
  const currencyCode = normalizeDisplayCurrency(
    sourceMethod === 'USD' ? 'USD' : displayCurrency,
  );
  // Compare against the amount the user didn't type: sats entry shows USD,
  // USD entry shows bitcoin, any other fiat shows both.
  const showBitcoinRow = sourceMethod === 'BTC' && currencyCode !== 'SATS';
  const showUsdRow = sourceMethod === 'BTC' && currencyCode !== 'USD';
  const countdownDanger =
    countdown != null && countdown < 30000 && tokens.danger;

  // Commit motion (keyed on `sending`). Errors navigate to ConfirmTxPage, and
  // nothing sets `sending` back to false, so there is no restore path.
  const reduced = useReducedMotion();
  const wasSending = useRef(false);
  const [dustMode, setDustMode] = useState(null);
  const [amountBox, setAmountBox] = useState(null);
  const rowsOut = useSharedValue(0);
  const toOut = useSharedValue(0);
  const toIn = useSharedValue(0);
  const heroOpacity = useSharedValue(1);
  const swipeProgress = useSharedValue(0);
  useSwipeDust(swipeProgress, setDustMode, !reduced);

  useEffect(() => {
    const was = wasSending.current;
    wasSending.current = sending;
    if (was === sending || !sending) return;
    const slide = reduced ? fadeMs : 200;
    rowsOut.value = withTiming(1, {
      duration: slide,
      easing: Easing.out(Easing.cubic),
    });
    toOut.value = withTiming(1, { duration: reduced ? fadeMs : 150 });
    toIn.value = withTiming(1, { duration: slide });
    if (reduced) {
      heroOpacity.value = withTiming(0.4, { duration: fadeMs });
    } else {
      setDustMode('scatter');
    }
    setDustHandoff({ text: amountText, startedAt: Date.now(), box: amountBox });
  }, [sending]);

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

  const networkTitle = t('wallet.stablecoinSend.networkLabel', {
    currency: asset,
    chain: chainLabel,
  });

  return (
    <GlobalThemeView useStandardWidth={false}>
      <View style={[styles.replacementContainer, { width: contentWidth }]}>
        <TopBar
          sideWidth={TOPBAR_SIDE.pill}
          fade
          title={`${t('constants.send')}`}
          right={
            <View
              pointerEvents={isConfirmMode ? 'none' : 'auto'}
              accessibilityElementsHidden={isConfirmMode}
              importantForAccessibility={
                isConfirmMode ? 'no-hide-descendants' : 'auto'
              }
              style={[styles.topBarRight, { opacity: isConfirmMode ? 0 : 1 }]}
            >
              {sourceMethod !== 'USD' && (
                <CurrencyButton
                  label={
                    // No fresh rate → entry falls back to sats; the chip must say so.
                    currencyCode === 'SATS' ||
                    primaryDisplay.denomination === 'sats'
                      ? 'SAT'
                      : currencyCode
                  }
                  onPress={openPicker}
                  disabled={isLoadingRate}
                  accessibilityLabel={t(
                    'settings.nwc.createNWCAmount.changeCurrency',
                  )}
                />
              )}
            </View>
          }
        />
        {/* Confirm: hero fixed, only the rows scroll (FadedRows) */}
        <Body
          {...(isConfirmMode
            ? { style: [styles.body, { paddingTop: heroTop }] }
            : {
                contentContainerStyle: [
                  styles.scrollContent,
                  styles.scrollContentCentered,
                ],
                keyboardShouldPersistTaps: 'handled',
              })}
        >
          <View
            style={styles.hero}
            onLayout={
              isConfirmMode
                ? e => {
                    const { width, height } = e.nativeEvent.layout;
                    setAmountBox(bx =>
                      bx && bx.width === width && bx.height === height
                        ? bx
                        : { width, height },
                    );
                  }
                : undefined
            }
          >
            <Animated.View
              style={[styles.heroAmount, isConfirmMode && heroStyle]}
            >
              <AmountHero
                amount={amountText}
                formatAmount={false}
                mutedValue={!convertedSendAmount}
                amountSize={AMOUNT_HERO_SIZE.primary}
                fill
              />
            </Animated.View>
            {isConfirmMode && !reduced && (
              <AmountDust
                mode={dustMode}
                progress={swipeProgress}
                text={amountText}
                box={amountBox}
                color={tokens.ink}
                onReady={handleDustReady}
                onDone={handleDustDone}
              />
            )}
            {!isConfirmMode && (
              <ThemeText
                variant="body"
                CustomNumberOfLines={1}
                styles={[styles.secondary, { color: tokens.muted }]}
                content={`${t(
                  'wallet.stablecoinSend.recipientGets',
                )} ${receiveAmountContent}`}
              />
            )}
          </View>

          {/* Confirm mode: destination line, then flush rows */}
          {isConfirmMode && (
            <>
              <View style={styles.toLine}>
                <Animated.View
                  style={toLineStyle}
                  pointerEvents={sending ? 'none' : 'auto'}
                >
                  <TouchableOpacity
                    style={[styles.line, { backgroundColor: tokens.surface }]}
                    hitSlop={styles.lineHitSlop}
                    accessibilityRole="button"
                    accessibilityLabel={networkTitle}
                    onPress={() =>
                      navigate.navigate('CustomHalfModal', {
                        wantedContent: 'sendAddress',
                        address,
                        title: networkTitle,
                        sliderHight: 0.6,
                      })
                    }
                  >
                    <View style={styles.confirmIconWrapper}>
                      <View
                        style={[
                          styles.confirmChainCircle,
                          { backgroundColor: tokens.disc },
                        ]}
                      >
                        <Image
                          style={styles.confirmChainIcon}
                          source={ICONS[`chain_${chainLabel?.toLowerCase()}`]}
                          contentFit="contain"
                        />
                      </View>
                      <View
                        style={[
                          styles.confirmCurrencyBadge,
                          { borderColor: tokens.ground },
                        ]}
                      >
                        <Image
                          style={styles.confirmCurrencyIcon}
                          source={ICONS[`${asset?.toLowerCase()}Logo`]}
                          contentFit="contain"
                        />
                      </View>
                    </View>
                    <ThemeText
                      styles={[styles.lineText, { color: tokens.ink }]}
                      CustomNumberOfLines={2}
                      content={networkTitle}
                    />
                    <ThemeIcon
                      redesign
                      iconName="ChevronRight"
                      size={16}
                      colorOverride={tokens.muted}
                    />
                  </TouchableOpacity>
                </Animated.View>
                <Animated.View
                  style={[styles.sendingTo, sendingToStyle]}
                  pointerEvents="none"
                >
                  <ThemeText
                    styles={[styles.lineText, { color: tokens.muted }]}
                    CustomNumberOfLines={2}
                    content={t('wallet.sendPages.reviewParts.sending')}
                  />
                </Animated.View>
              </View>
              <View style={styles.spacer} />
              <FadedRows style={styles.rows}>
                <Animated.View
                  pointerEvents={sending ? 'none' : 'auto'}
                  style={rowsStyle}
                >
                  {[
                    [
                      'recipientGets',
                      t('wallet.stablecoinSend.recipientGets'),
                      receiveAmountContent,
                    ],
                    showUsdRow && [
                      'usd',
                      t('wallet.stablecoinSend.usdAmount'),
                      usdAmountText,
                    ],
                    showBitcoinRow && [
                      'btc',
                      t('wallet.stablecoinSend.bitcoinAmount'),
                      bitcoinAmountText,
                    ],
                    ['fee', t('constants.fee'), feeText],
                    [
                      'quote',
                      t('wallet.stablecoinSend.quoteExpiresIn'),
                      countdown != null ? formatCountdown(countdown) : '—',
                      countdownDanger || undefined,
                    ],
                  ]
                    .filter(Boolean)
                    .map(([key, label, value, color], i) => (
                      <View key={key}>
                        {i > 0 && (
                          <View
                            style={[
                              styles.divider,
                              { backgroundColor: tokens.divider },
                            ]}
                          />
                        )}
                        <View style={styles.row}>
                          <ThemeText
                            variant="body"
                            styles={{ color: tokens.muted }}
                            content={label}
                          />
                          <ThemeText
                            variant="body"
                            CustomNumberOfLines={1}
                            styles={[styles.rowValue, color && { color }]}
                            content={value}
                          />
                        </View>
                      </View>
                    ))}
                </Animated.View>
              </FadedRows>
            </>
          )}
        </Body>

        {/* Source method picker: shown in edit mode only */}
        {!isConfirmMode && (
          <BottomActions>
            <PaymentMethod
              determinePaymentMethod={sourceMethod}
              handleSelectPaymentMethod={handleMethodToggle}
              bitcoinBalance={bitcoinBalance}
              dollarBalanceToken={dollarBalanceToken}
              masterInfoObject={masterInfoObject}
              fiatStats={fiatStats}
              uiState="EDIT_AMOUNT"
              t={t}
              containerStyles={{ marginTop: 5 }}
            />

            {/* EDIT_AMOUNT: keyboard + Review button */}
            <View style={styles.keyboard}>
              <CustomNumberKeyboard
                setInputValue={setRawInput}
                showDot={primaryDisplay.denomination === 'fiat'}
                fiatStats={conversionFiatStats}
                usingForBalance={true}
                redesign
              />
            </View>

            <CustomButton
              size="regular"
              textContent={t('constants.review')}
              actionFunction={handleReview}
              buttonStyles={{
                ...CENTER,
                opacity: canReview ? 1 : HIDDEN_OPACITY,
              }}
              useLoading={isQuoteLoading}
            />
          </BottomActions>
        )}

        {/* CONFIRM_PAYMENT: swipe button */}
        {isConfirmMode && (
          <BottomActions fade={false}>
            <View style={styles.buttonContainer}>
              {sending ? (
                <SliderProgressAnimation
                  ref={progressAnimationRef}
                  isVisible={true}
                  textColor={tokens.onAccent}
                  backgroundColor={tokens.accent}
                  width={1}
                />
              ) : (
                <SwipeButtonNew
                  variant="redesign"
                  title={t('wallet.sendPages.reviewParts.slideToSend')}
                  onSwipeSuccess={handleSend}
                  progress={swipeProgress}
                  resetAfterSuccessAnimDuration={true}
                  shouldResetAfterSuccess={!sending}
                  containerStyles={{
                    opacity: canConfirm ? 1 : HIDDEN_OPACITY,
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

const styles = StyleSheet.create({
  replacementContainer: {
    flex: 1,
    ...CENTER,
  },
  scrollContent: {
    flexGrow: 1,
    paddingTop: FADE_TOP,
    paddingBottom: 10,
  },
  // Amount step: centred like SendAmount; the review keeps the top offset.
  scrollContentCentered: { paddingTop: 10, justifyContent: 'center' },
  body: { flex: 1 },
  keyboard: { marginVertical: CONTENT_KEYBOARD_OFFSET },
  hero: { alignItems: 'center' },
  // Full width: the hero text centres itself (AmountHero `fill`).
  heroAmount: { alignSelf: 'stretch' },
  secondary: { marginTop: 4, textAlign: 'center' },
  toLine: { marginTop: 10, alignItems: 'center' },
  line: {
    maxWidth: 300,
    alignSelf: 'center',
    minHeight: 54,
    paddingVertical: 12,
    paddingLeft: 12,
    paddingRight: 14,
    borderRadius: 999,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  lineHitSlop: { top: 10, bottom: 10, left: 10, right: 10 },
  lineText: {
    ...TYPE.body,
    textAlign: 'center',
    includeFontPadding: false,
    flexShrink: 1,
  },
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
  // Keeps the countdown pill and currency button side by side in the always
  // mounted right slot (the slot's own row/gap only applies to its children).
  topBarRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  countdownPill: {
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: 22,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  countdownText: {
    fontSize: 14,
    includeFontPadding: false,
  },
  buttonContainer: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  confirmIconWrapper: {
    position: 'relative',
  },
  confirmChainCircle: {
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  confirmChainIcon: {
    width: 22,
    height: 22,
  },
  confirmCurrencyBadge: {
    position: 'absolute',
    width: 12,
    height: 12,
    borderRadius: 6,
    bottom: -3,
    right: -3,
    borderWidth: 1.5,
    overflow: 'hidden',
  },
  confirmCurrencyIcon: {
    width: '100%',
    height: '100%',
  },
});
