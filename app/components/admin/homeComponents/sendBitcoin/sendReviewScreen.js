import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, TouchableOpacity, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import Animated from 'react-native-reanimated';
import { useTranslation } from 'react-i18next';
import { InputTypes } from 'bitcoin-address-parser';
import {
  AMOUNT_HERO_SIZE,
  CENTER,
  CONTENT_KEYBOARD_OFFSET,
  QUICK_PAY_STORAGE_KEY,
  USDB_TOKEN_ID,
  TYPE,
} from '../../../../constants';
import { HIDDEN_OPACITY } from '../../../../constants/theme';
import {
  CustomKeyboardAvoidingView,
  ThemeText,
} from '../../../../functions/CustomElements';
import CustomScrollView from '../../../../functions/CustomElements/scrollView';
import CustomButton from '../../../../functions/CustomElements/button';
import SwipeButtonNew from '../../../../functions/CustomElements/sliderButton';
import { SliderProgressAnimation } from '../../../../functions/CustomElements/sendPaymentAnimation';
import TopBar from '../../../../functions/CustomElements/redesign/TopBar';
import AmountHero from '../../../../functions/CustomElements/redesign/AmountHero';
import useContentWidth from '../../../../functions/CustomElements/redesign/useContentWidth';
import {
  isSendingPayingEventEmiiter,
  SENDING_PAYMENT_EVENT_NAME,
} from '../../../../../context-store/sparkContext';
import {
  onchainFeeForSpeed,
  sparkPaymenWrapper,
} from '../../../../functions/spark/payments';
import ThemeIcon from '../../../../functions/CustomElements/themeIcon';
import SkeletonBar from '../../../../functions/CustomElements/redesign/SkeletonBar';
import { bulkUpdateSparkTransactions } from '../../../../functions/spark/transactions';
import { satsToDollars } from '../../../../functions/spark/flashnet';
import {
  dollarsToMicros,
  usdbSendMicros,
} from '../../../../functions/spark/swapAmountUtils';
import { useAuthContext } from '../../../../../context-store/authContext';
import { useGlobalInsets } from '../../../../../context-store/insetsProvider';
import GetThemeColors from '../../../../hooks/themeColors';
import useHandleBackPressNew from '../../../../hooks/useHandleBackPressNew';
import { useBudgetWarning } from '../../../../hooks/useBudgetWarning';
import { useChildSpendingLimitGate } from '../../../../hooks/useChildSpendingLimitGate';
import { waitForForground } from '../../../../hooks/useWaitForForground';
import normalizeLNURLAddress from '../../../../functions/lnurl/normalizeLNURLAddress';
import { publishMessage } from '../../../../functions/messaging/publishMessage';
import customUUID from '../../../../functions/customUUID';
import useHeroTop from '../../../../screens/inAccount/confirmTx/useHeroTop';
import AmountDust from '../../../../screens/inAccount/confirmTx/AmountDust';
import useSendCommitMotion from '../../../../screens/inAccount/confirmTx/useSendCommitMotion';
import { waitForDustSpread } from '../../../../screens/inAccount/confirmTx/dustModel';
import RecipientRow, { recipientView } from './components/recipientRow';
import SwapRatesChangedState from './components/swapRatesChangedState';
import formatSparkPaymentAddress from './functions/formatSparkPaymentAddress';
import useSendPaymentDetails from './hooks/useSendPaymentDetails';
import { buildNextParams, requiresMethodChoice } from './functions/sendFlow';
import {
  formatAmountText,
  formatFeeText,
  formatSatsText,
  formatSecondaryText,
} from './functions/formatSendText';
import { buildEnteredFiatValue } from '../../../../functions/txFiatValue';
import useBlockSendDuringExit from '../../../../functions/unilateralExit/useBlockSendDuringExit';
import FadedRows from '../../../../functions/CustomElements/redesign/FadedRows';
import BottomActions from '../../../../functions/CustomElements/redesign/BottomActions';
import { FADE } from '../../../../functions/CustomElements/redesign/BottomFade';

// Rough confirmation time per on-chain speed, for the fee row and speed sheet.
const ONCHAIN_SPEED_MINUTES = { fast: 10, medium: 30, slow: 60 };

// Route SendReview: shows a prepared payment and sends it.
export default function SendReviewScreen(props) {
  useBlockSendDuringExit();
  const navigate = useNavigation();
  const { t } = useTranslation();
  const params = props.route.params;
  const {
    fromPage,
    deeplinkOrigin,
    publishMessageFunc,
    payRequestFunc,
    paymentInfo,
    enteredPaymentInfo = {},
    contactInfo,
    selectedContact,
    retrivedContact,
    lockedAmount,
    preSelectedPaymentMethod,
    masterTokenInfo,
  } = params;

  const isSendingPayment = useRef(null);

  // On-chain sends: the quote carries fast/medium/slow fees, so a speed change
  // only re-reads it; without a quote one is fetched (fee row loads meanwhile).
  const isOnchain = paymentInfo?.paymentNetwork === 'Bitcoin';
  const [onchainSpeed, setOnchainSpeed] = useState('fast');
  const [feeQuote, setFeeQuote] = useState(paymentInfo?.feeQuote);
  const [isLoadingFee, setIsLoadingFee] = useState(false);
  const reviewPaymentInfo = useMemo(
    () =>
      isOnchain && feeQuote
        ? {
            ...paymentInfo,
            feeQuote,
            paymentFee: onchainFeeForSpeed(feeQuote, onchainSpeed),
          }
        : paymentInfo,
    [paymentInfo, isOnchain, feeQuote, onchainSpeed],
  );

  const details = useSendPaymentDetails({
    paymentInfo: reviewPaymentInfo,
    params,
    isSendingPayment: isSendingPayment.current,
  });
  const {
    poolInfoRef,
    swapUSDPriceDollars,
    bitcoinBalance,
    currentWalletMnemoinc,
    contactsPrivateKey,
    sparkInformation,
    sparkInfoRef,
    masterInfoObject,
    globalContactsInformation,
    combinedPaymentDescription,
    isLightningPayment,
    isLiquidPayment,
    isSparkPayment,
    selectedContactInfo,
    selectedLRC20Asset,
    tokenDecimals,
    isUsingLRC20,
    displayTokenTicker,
    sendingAmount,
    receiverExpectsCurrency,
    resolvedPaymentMethod,
    effectivePaymentFee,
    displayAmount,
    typedUsdAmount,
    convertedSendAmount,
    paymentValidation,
    primaryDisplay,
    secondaryDisplay,
    conversionFiatStats,
    isLNURLPayment,
    userPaymentMethod,
    flashnetReady,
  } = details;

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
  const { bottomPadding } = useGlobalInsets();
  const contentWidth = useContentWidth();
  const heroTop = useHeroTop();

  const didWarnAboutBudget = useRef(null);
  const [showProgressAnimation, setShowProgressAnimation] = useState(false);
  const progressAnimationRef = useRef(null);
  const hasTriggeredFastPay = useRef(false);
  const primaryDisplayRef = useRef(null);
  const isMountedRef = useRef(true);
  const [isSending, setIsSending] = useState(false);

  // Drives the SWAP_RATES_CHANGED state when Flashnet rate drift breaks swap viability.
  const [rateChangeDetected, setRateChangeDetected] = useState(false);
  // Captures swapUSDPriceDollars on entry (ref = no extra re-render).
  const rateAtConfirmEntryRef = useRef(null);
  const uiState = rateChangeDetected ? 'SWAP_RATES_CHANGED' : 'CONFIRM_PAYMENT';

  // USD balance paying USD: send the typed dollars as-is. Otherwise use stablepool
  // info ref so the fiat amount doesnt change in between inputs leading to a false amount being sent.
  const literalUsdAmount =
    resolvedPaymentMethod === 'USD' ? typedUsdAmount : null;
  // paymentValidation checks this same amount against the balance.
  const fiatValueConvertedSendAmount = usdbSendMicros({
    typedUsdAmount: literalUsdAmount,
    sats: convertedSendAmount,
    priceAInB:
      enteredPaymentInfo?.stablePoolInfoRef?.currentPriceAInB ||
      poolInfoRef.currentPriceAInB,
  });

  const { shouldWarn } = useBudgetWarning(convertedSendAmount);
  const { isOverLimit: isOverChildLimit } =
    useChildSpendingLimitGate(convertedSendAmount);

  useEffect(() => {
    primaryDisplayRef.current = primaryDisplay;
  }, [primaryDisplay]);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // Fast pay logic. Never for a payment a deep link delivered: arriving from
  // outside the app is not the user asking for this payment to be spent. Nor
  // for an amount someone else set (a contact's request) or priced at a rate
  // the receiving service supplied (LNURL currency): the user must see the
  // sats before they go. Nor when Branta flagged the payment (tampered, or a
  // check that didn't finish): the user must see the badge first.
  const canUseFastPay =
    !deeplinkOrigin &&
    !enteredPaymentInfo?.payingContactsRequest &&
    !paymentInfo?.lnurlCurrency &&
    !paymentInfo?.brantaVerificationStatus &&
    sparkInformation.didConnect &&
    Object.keys(paymentInfo || {}).length > 0 &&
    masterInfoObject[QUICK_PAY_STORAGE_KEY]?.isFastPayEnabled &&
    masterInfoObject[QUICK_PAY_STORAGE_KEY]?.fastPayThresholdSats >=
      convertedSendAmount &&
    !isUsingLRC20 &&
    convertedSendAmount >= effectivePaymentFee &&
    !shouldWarn;

  // Never sendable: sliding opens the warning instead.
  const isTampered = paymentInfo?.brantaVerificationStatus === 'tampered';

  // Tokens were hidden or synced away since the amount was typed, so the number
  // would now be read in another currency. Never sendable either.
  const isAssetChanged =
    !!masterTokenInfo?.tokenName &&
    masterTokenInfo.tokenName !== selectedLRC20Asset;

  const canSendPayment =
    !isTampered &&
    !isAssetChanged &&
    paymentValidation.canProceed &&
    sendingAmount !== 0 &&
    !isLoadingFee &&
    uiState === 'CONFIRM_PAYMENT';

  const isUsingFastPay = canUseFastPay && canSendPayment;

  // Rate-sensitive swap path: only Flashnet swaps (USD→BTC / BTC→USDB) are affected
  // by live rate changes. Mirrors needsSwap in paymentValidation.
  const needsRateSwap =
    (resolvedPaymentMethod === 'USD' && receiverExpectsCurrency === 'sats') ||
    (resolvedPaymentMethod === 'BTC' && receiverExpectsCurrency === 'tokens');

  // Snapshot + detection effect.
  // Captures the rate on entry; when a subsequent rate tick breaks swap
  // viability (convertedSendAmount shrinks, min_usd_swap_amount rises), sets
  // rateChangeDetected → transitions to the SWAP_RATES_CHANGED state.
  useEffect(() => {
    if (uiState !== 'CONFIRM_PAYMENT') return;
    // Capture rate once on entry
    if (rateAtConfirmEntryRef.current === null) {
      rateAtConfirmEntryRef.current = swapUSDPriceDollars;
    }
    // Detect drift that broke viability
    if (
      rateAtConfirmEntryRef.current !== null &&
      swapUSDPriceDollars !== rateAtConfirmEntryRef.current &&
      // Validation also fails while disconnected, which isn't a rate problem.
      sparkInformation.didConnect &&
      !paymentValidation.canProceed &&
      needsRateSwap &&
      !isSendingPayment.current
    ) {
      setRateChangeDetected(true);
    }
  }, [
    uiState,
    swapUSDPriceDollars,
    paymentValidation.canProceed,
    needsRateSwap,
    sparkInformation.didConnect,
  ]);

  // Back to the keypad with the amount kept. A fixed Spark or LNURL payment has
  // no keypad, so it decodes again for a fresh quote; an invoice can't be redone.
  const handleRateChangedReset = useCallback(() => {
    if (!lockedAmount) navigate.popTo('SendAmount', {}, { merge: true });
    else if (isLNURLPayment || isSparkPayment)
      navigate.replace('ConfirmPaymentScreen', params);
    else navigate.goBack();
  }, [navigate, lockedAmount, isLNURLPayment, isSparkPayment, params]);

  // A method nobody picked can flip when Flashnet connects after this page
  // opened. If both can now pay, the choice goes back to the user.
  const wasFlashnetReady = useRef(flashnetReady);
  useEffect(() => {
    if (wasFlashnetReady.current || !flashnetReady) return;
    wasFlashnetReady.current = true;
    if (userPaymentMethod || isSendingPayment.current) return;
    const needsMethodChoice = requiresMethodChoice({
      paymentInfo,
      balances: details.balanceRef.current,
      resolvedMethod: resolvedPaymentMethod,
      amountSat: convertedSendAmount,
      fee: effectivePaymentFee,
      didSelectPaymentMethod: false,
      flashnetReady,
      swapLimits: details.swapLimits,
      minUsdSwapAmount: details.min_usd_swap_amount,
      isUsingLRC20,
      useFullTokensDisplay: details.useFullTokensDisplay,
      preSelectedPaymentMethod,
    });
    if (needsMethodChoice)
      navigate.replace(
        'SendAmount',
        buildNextParams(params, { lockedAmount: true }),
      );
  }, [flashnetReady]);

  const errorMessageNavigation = useCallback(
    reason => {
      if (!isMountedRef.current) return;
      navigate.replace('ConfirmPaymentScreen', {
        btcAdress: '',
        fromPage: '',
        publishMessageFunc: null,
        comingFromAccept: null,
        enteredPaymentInfo: {},
        errorMessage:
          reason ||
          t('wallet.sendPages.sendPaymentScreen.fallbackErrorMessage'),
      });
    },
    [navigate, t],
  );

  // Fast pay auto-trigger
  useEffect(() => {
    if (
      !isUsingFastPay ||
      hasTriggeredFastPay.current ||
      isSendingPayment.current
    )
      return;

    setShowProgressAnimation(true);

    if (progressAnimationRef.current) {
      requestAnimationFrame(() => {
        progressAnimationRef.current.startAtBeginning();
      });
    }

    const fastPayTrigger = setTimeout(() => {
      hasTriggeredFastPay.current = true;
      if (progressAnimationRef.current) {
        progressAnimationRef.current.startProgress();
      }
      sendPayment();
    }, 250);

    return () => {
      clearTimeout(fastPayTrigger);
    };
  }, [isUsingFastPay]);

  const publishMessageFuncForContact = useCallback(
    (txid, sentAmountSat) => {
      const UUID = customUUID();
      const sendObject = {
        amountMsat:
          (paymentInfo?.data?.expectedReceive !== 'tokens' && sentAmountSat
            ? sentAmountSat
            : convertedSendAmount) * 1000,
        uuid: UUID,
        wasSeen: null,
        didSend: null,
        isRedeemed: null,
        description: combinedPaymentDescription || '',
        isRequest: false,
        paymentDenomination:
          paymentInfo.data.expectedReceive === 'tokens' ? 'USD' : 'BTC',
        amountDollars:
          paymentInfo.data.expectedReceive === 'tokens'
            ? literalUsdAmount != null
              ? literalUsdAmount.toFixed(2)
              : satsToDollars(
                  convertedSendAmount,
                  poolInfoRef.currentPriceAInB,
                ).toFixed(2)
            : null,
        ...(globalContactsInformation.myProfile?.uniqueName
          ? {
              senderProfileSnapshot: {
                uniqueName: globalContactsInformation.myProfile.uniqueName,
              },
            }
          : {}),
      };
      return publishMessage({
        toPubKey: selectedContact.uuid,
        fromPubKey: globalContactsInformation.myProfile.uuid,
        data: {
          ...sendObject,
          txid,
          name:
            globalContactsInformation.myProfile?.name ||
            globalContactsInformation.myProfile?.uniqueName,
        },
        globalContactsInformation,
        selectedContact,
        isLNURLPayment: selectedContact?.isLNURL,
        privateKey: contactsPrivateKey,
        retrivedContact,
        currentTime: Date.now(),
        masterInfoObject,
      });
    },
    [
      selectedContact,
      retrivedContact,
      globalContactsInformation,
      contactsPrivateKey,
      masterInfoObject,
      combinedPaymentDescription,
      paymentInfo,
      convertedSendAmount,
    ],
  );
  const effectivePublishMessageFunc =
    paymentInfo?.markPaylinkPaid ||
    publishMessageFunc ||
    (selectedContact ? publishMessageFuncForContact : null);

  const sendPayment = useCallback(async () => {
    if (isTampered) {
      navigate.navigate('CustomHalfModal', {
        wantedContent: 'brantaVerified',
        verificationStatus: 'tampered',
        sliderHight: 0.5,
      });
      return;
    }

    if (isAssetChanged) {
      navigate.popTo(
        'SendAmount',
        {
          validationError: t('wallet.sendPages.acceptButton.noSendAmountError'),
        },
        { merge: true },
      );
      return;
    }

    if (!paymentValidation.isValid) {
      const error = paymentValidation.getErrorMessage(
        paymentValidation.primaryError,
      );
      navigate.navigate('ErrorScreen', { errorMessage: error });
      return;
    }

    // if (isOverChildLimit) {
    //   navigate.navigate('InformationPopup', {
    //     textContent: t('settings.childAccounts.limitGate.message'),
    //     buttonText: t('constants.understandText'),
    //   });
    //   return;
    // }

    if (isSendingPayment.current) return;

    isSendingPayment.current = true;
    setIsSending(true);
    setShowProgressAnimation(true);
    // Snapshot the auth-reset counter: if a reset lands while the payment is in
    // flight, its result is a bridge-cleanup (not a real outcome) and login
    // navigation has already fired — the send screen must not navigate on it.
    const startAuthResetKey = authResetkeyRef.current;

    try {
      const formattedSparkPaymentInfo = formatSparkPaymentAddress(
        paymentInfo,
        selectedLRC20Asset?.toLowerCase() !== 'bitcoin',
      );

      const memo =
        paymentInfo.type === InputTypes.BOLT11
          ? enteredPaymentInfo?.description || combinedPaymentDescription
          : combinedPaymentDescription || enteredPaymentInfo?.description;

      // Same currency/rate the confirm page shows; null for sats entry
      // and token sends (the insert-time snapshot covers those).
      const enteredFiatValue = isUsingLRC20
        ? null
        : buildEnteredFiatValue({
            displayCurrency: primaryDisplay?.forceCurrency,
            rate: conversionFiatStats,
            now: Date.now(),
          });

      const paymentObject = {
        getFee: false,
        ...formattedSparkPaymentInfo,
        isUsingLRC20,
        amountSats: isUsingLRC20
          ? paymentInfo?.sendAmount * 10 ** tokenDecimals
          : convertedSendAmount,
        masterInfoObject,
        fee: effectivePaymentFee,
        memo,
        userBalance: bitcoinBalance,
        sparkInformation: sparkInfoRef.current,
        feeQuote,
        exitSpeed: onchainSpeed,
        swapPaymentQuote: paymentInfo.swapPaymentQuote,
        usingZeroAmountInvoice: paymentInfo.usingZeroAmountInvoice,
        seletctedToken: selectedLRC20Asset,
        mnemonic: currentWalletMnemoinc,
        contactInfo,
        fromMainSendScreen: true,
        usablePaymentMethod: resolvedPaymentMethod,
        paymentInfo,
        fiatValueConvertedSendAmount,
        requestedUsdbMicros:
          enteredPaymentInfo?.payingContactsRequest && typedUsdAmount != null
            ? dollarsToMicros(typedUsdAmount)
            : undefined,
        poolInfoRef,
        extraDetails: {
          ...(paymentInfo?.isUsingBranta
            ? {
                brantaMerchantName: paymentInfo.brantaMerchantName,
                brantaMerchantLogo: paymentInfo.brantaMerchantLogo,
              }
            : {}),
          ...(enteredFiatValue ? { fiatValue: enteredFiatValue } : {}),
        },
      };

      // A contact's request records the attempt first, so it can't be paid twice.
      const paymentResponse = await (payRequestFunc
        ? payRequestFunc(intentId =>
            sparkPaymenWrapper({ ...paymentObject, intentId }),
          )
        : sparkPaymenWrapper(paymentObject));
      await waitForForground();

      // An auth reset landed mid-payment: this result is a bridge-cleanup, not a
      // real outcome, and login navigation has already fired. Emit nothing and
      // navigate nowhere — only the reset's login navigation should stand.
      if (authResetkeyRef.current !== startAuthResetKey) {
        isSendingPayment.current = false;
        return;
      }

      // Handle deferred save if identityPubKey wasn't available during payment
      if (paymentResponse.shouldSave) {
        let retries = 0;
        const maxRetries = 20; // 10 seconds max wait

        while (!sparkInfoRef.current.identityPubKey && retries < maxRetries) {
          console.log('WATIINT FOR IDENTITY PUBKEY');
          await new Promise(res => setTimeout(res, 500));
          retries++;
        }

        if (sparkInfoRef.current.identityPubKey) {
          const tx = {
            ...paymentResponse.response,
            accountId: sparkInfoRef.current.identityPubKey,
          };
          await bulkUpdateSparkTransactions([tx], 'paymentWrapperTx', 0);
        } else {
          console.error('Failed to get identityPubKey after waiting');
        }

        isSendingPayingEventEmiiter.emit(SENDING_PAYMENT_EVENT_NAME, false);
      }

      // Payment succeeeded and we need to send a contact message
      // Resolves false when the contact message didn't reach the server; the
      // confirm page then says the payment went but the message didn't.
      let messageDelivery = null;
      if (
        paymentResponse.didWork &&
        ((fromPage === 'contacts' && paymentResponse.response?.id) ||
          // Only a paylink's decode sets this, whatever page it came from.
          paymentInfo?.markPaylinkPaid)
      ) {
        let timer;
        try {
          messageDelivery = await Promise.race([
            Promise.resolve(
              effectivePublishMessageFunc(
                paymentResponse.response.id,
                // Sats the receiver got: fewer than asked when a dollars swap
                // was cut to the balance (#1068).
                (!isUsingLRC20 && paymentResponse.amountOutSats) ||
                  convertedSendAmount,
              ),
            ).catch(() => false),
            new Promise(res => {
              timer = setTimeout(() => res(false), 12000);
            }),
          ]);
        } catch (err) {
          messageDelivery = false;
        } finally {
          clearTimeout(timer);
        }
      }

      // Success: the dust finishes spreading before the Sent screen
      // condenses it back into the amount.
      if (paymentResponse.didWork) await waitForDustSpread(reduced);
      if (progressAnimationRef.current) {
        progressAnimationRef.current.completeProgress();
        await new Promise(res => setTimeout(res, 600));
      }

      if (paymentResponse.didWork) {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            navigate.navigate('ConfirmTxPage', {
              transaction: paymentResponse.response,
              lnurlAddress:
                paymentInfo?.type === InputTypes.LNURL_PAY
                  ? normalizeLNURLAddress(paymentInfo?.data?.address)
                  : undefined,
              blitzContactInfo: selectedContactInfo,
              paymentDisplay: primaryDisplayRef.current,
              displayAmount,
              displaySats: convertedSendAmount,
              displayTokenTicker,
              // A paylink has no contact to miss a message.
              messageDelivery: paymentInfo?.markPaylinkPaid
                ? null
                : messageDelivery,
            });
          });
        });
      } else {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            navigate.navigate('ConfirmTxPage', {
              transaction: paymentResponse.response,
              error: paymentResponse.error,
              // Ambiguous failure: the payment may have been sent, so the
              // confirm page shows a non-final state with no resend.
              ...(paymentResponse.outcome === 'unknown'
                ? {
                    paymentStatus: 'unknown',
                    intentId: paymentResponse.intentId,
                  }
                : {}),
              lnurlAddress:
                paymentInfo?.type === InputTypes.LNURL_PAY
                  ? normalizeLNURLAddress(paymentInfo?.data?.address)
                  : undefined,
              blitzContactInfo: selectedContactInfo,
              paymentDisplay: primaryDisplayRef.current,
              displayAmount,
              displaySats: convertedSendAmount,
              displayTokenTicker,
            });
          });
        });
      }
    } catch (error) {
      console.error('Error in sendPayment:', error);
      // Reset state on error
      isSendingPayment.current = false;
      setIsSending(false);
      setShowProgressAnimation(false);
      // A reset intervened → the throw is teardown noise, not a real failure;
      // login navigation has already fired, so don't surface an error screen.
      if (authResetkeyRef.current !== startAuthResetKey) return;
      // Optionally show error to user
      errorMessageNavigation(error.message);
    }
  }, [
    canSendPayment,
    paymentInfo,
    selectedLRC20Asset,
    enteredPaymentInfo,
    combinedPaymentDescription,
    isUsingLRC20,
    tokenDecimals,
    convertedSendAmount,
    masterInfoObject,
    effectivePaymentFee,
    feeQuote,
    onchainSpeed,
    bitcoinBalance,
    sparkInformation,
    currentWalletMnemoinc,
    contactInfo,
    fromPage,
    effectivePublishMessageFunc,
    payRequestFunc,
    navigate,
    errorMessageNavigation,
    resolvedPaymentMethod,
    fiatValueConvertedSendAmount,
    typedUsdAmount,
    paymentValidation,
    displayAmount,
    primaryDisplay,
    conversionFiatStats,
    displayTokenTicker,
    selectedContactInfo,
    isOverChildLimit,
    isTampered,
    isAssetChanged,
    t,
  ]);

  // Leaving while a payment is in flight would orphan its result.
  const blockBackWhileSending = useCallback(
    () => isSendingPayment.current === true,
    [],
  );
  useHandleBackPressNew(blockBackWhileSending);

  const memorizedKeyboardStyle = useMemo(
    () => ({ paddingBottom: bottomPadding }),
    [bottomPadding],
  );

  const selectOnchainSpeed = useCallback(
    async speed => {
      setOnchainSpeed(speed);
      if (feeQuote) return;
      setIsLoadingFee(true);
      try {
        const response = await sparkPaymenWrapper({
          getFee: true,
          address: paymentInfo.address,
          paymentType: 'bitcoin',
          amountSats: convertedSendAmount,
          masterInfoObject,
          mnemonic: currentWalletMnemoinc,
        });
        if (!response.didWork) throw new Error(response.error);
        if (isMountedRef.current) setFeeQuote(response.feeQuote);
      } catch (err) {
        errorMessageNavigation(err.message);
      } finally {
        if (isMountedRef.current) setIsLoadingFee(false);
      }
    },
    [
      feeQuote,
      paymentInfo,
      convertedSendAmount,
      masterInfoObject,
      currentWalletMnemoinc,
      errorMessageNavigation,
    ],
  );

  const openSpeedSheet = () => {
    navigate.navigate('CustomHalfModal', {
      wantedContent: 'onchainSpeed',
      sliderHight: 0.5,
      selectedSpeed: onchainSpeed,
      onSelectSpeed: selectOnchainSpeed,
      options: Object.keys(ONCHAIN_SPEED_MINUTES).map(value => ({
        value,
        title: t(`wallet.sendPages.feeInfo.${value}`),
        sub: [
          feeQuote &&
            formatFeeText(onchainFeeForSpeed(feeQuote, value), details),
          t('wallet.sendPages.feeInfo.tenMinutes', {
            numMins: ONCHAIN_SPEED_MINUTES[value],
          }),
        ]
          .filter(Boolean)
          .join(' · '),
      })),
    });
  };

  // The budget sheet opens on the first slide, once per payment; the slide
  // that follows it sends.
  const handleSwipe = () => {
    if (!isTampered && shouldWarn && !didWarnAboutBudget.current) {
      didWarnAboutBudget.current = true;
      navigate.navigate('CustomHalfModal', {
        wantedContent: 'nearBudgetLimitWarning',
        sliderHight: 0.6,
        sendingAmount: convertedSendAmount,
      });
      return;
    }
    sendPayment();
  };

  const amountText = formatAmountText(
    displayAmount,
    details,
    convertedSendAmount,
  );
  // A dollars → sats swap the dollar balance can't fully cover is cut to the
  // balance, so the receiver gets fewer sats than asked. Show that amount
  // instead of the requested one (#1068).
  const cappedSatsOut = paymentInfo?.swapPaymentQuote?.expectedSatsOut;
  const isSwapCappedToBalance =
    resolvedPaymentMethod === 'USD' &&
    receiverExpectsCurrency === 'sats' &&
    Number.isFinite(cappedSatsOut) &&
    cappedSatsOut < convertedSendAmount;
  const secondaryText = isSwapCappedToBalance
    ? formatSatsText(cappedSatsOut, details)
    : formatSecondaryText(convertedSendAmount, details);
  const showOtherRow = !isUsingLRC20 && !!secondaryText;
  const feeAmountText = formatFeeText(effectivePaymentFee, details);
  const feeSpeedText =
    isLightningPayment || isLiquidPayment || isSparkPayment
      ? t('constants.instant')
      : t('wallet.sendPages.feeInfo.tenMinutes', {
          numMins: ONCHAIN_SPEED_MINUTES[onchainSpeed],
        });

  // Commit motion: see useSendCommitMotion.
  const sendingVisual = showProgressAnimation || isUsingFastPay;
  const {
    reduced,
    swipeProgress,
    onHeroLayout,
    rowsStyle,
    toLineStyle,
    sendingToStyle,
    heroStyle,
    dustProps,
  } = useSendCommitMotion(sendingVisual, amountText);
  const toView = recipientView({
    paymentInfo,
    contactInfo:
      fromPage && fromPage !== 'contacts' ? undefined : selectedContactInfo,
    isDollarBalance:
      resolvedPaymentMethod === 'USD' || selectedLRC20Asset === USDB_TOKEN_ID,
    isToken: isUsingLRC20 && selectedLRC20Asset !== USDB_TOKEN_ID,
    t,
  });

  return (
    <CustomKeyboardAvoidingView
      useStandardWidth={false}
      globalThemeViewStyles={memorizedKeyboardStyle}
    >
      <View style={[styles.container, { width: contentWidth }]}>
        <TopBar
          title={t('constants.send')}
          showBack={!isSending && !isUsingFastPay}
        />
        {uiState === 'SWAP_RATES_CHANGED' ? (
          <CustomScrollView contentContainerStyle={styles.swapContainer}>
            <SwapRatesChangedState />
          </CustomScrollView>
        ) : (
          <View style={[styles.body, { paddingTop: heroTop }]}>
            <View style={styles.hero} onLayout={onHeroLayout}>
              <Animated.View style={[styles.heroAmount, heroStyle]}>
                <AmountHero
                  amount={amountText}
                  formatAmount={false}
                  amountSize={AMOUNT_HERO_SIZE.primary}
                  fill
                />
              </Animated.View>
              {!reduced && <AmountDust {...dustProps} color={tokens.ink} />}
            </View>
            <View style={styles.toLine}>
              <Animated.View
                style={toLineStyle}
                pointerEvents={sendingVisual ? 'none' : 'auto'}
              >
                <RecipientRow
                  variant="line"
                  paymentInfo={paymentInfo}
                  contactInfo={
                    fromPage && fromPage !== 'contacts'
                      ? undefined
                      : selectedContactInfo
                  }
                  isDollarBalance={
                    resolvedPaymentMethod === 'USD' ||
                    selectedLRC20Asset === USDB_TOKEN_ID
                  }
                  isToken={isUsingLRC20 && selectedLRC20Asset !== USDB_TOKEN_ID}
                />
              </Animated.View>
              <Animated.View
                style={[styles.sendingTo, sendingToStyle]}
                pointerEvents="none"
              >
                <ThemeText
                  styles={[styles.sendingToText, { color: tokens.muted }]}
                  CustomNumberOfLines={2}
                  content={
                    toView.hasTo
                      ? t('wallet.stablecoinSend.sendingTo', {
                          address: toView.name,
                        })
                      : t('wallet.sendPages.reviewParts.sending')
                  }
                />
              </Animated.View>
            </View>
            <View style={styles.spacer} />
            <FadedRows style={styles.rows}>
              <Animated.View
                pointerEvents={sendingVisual ? 'none' : 'auto'}
                style={rowsStyle}
              >
                <View style={styles.row}>
                  <ThemeText
                    variant="body"
                    styles={{ color: tokens.muted }}
                    content={t('constants.fee')}
                  />
                  {isLoadingFee ? (
                    <SkeletonBar width={96} height={14} borderRadius={7} />
                  ) : (
                    <ThemeText
                      variant="body"
                      CustomNumberOfLines={1}
                      styles={styles.rowValue}
                      content={feeAmountText}
                    />
                  )}
                </View>
                <View
                  style={[styles.divider, { backgroundColor: tokens.divider }]}
                />
                {isOnchain ? (
                  <TouchableOpacity
                    style={styles.row}
                    onPress={openSpeedSheet}
                    disabled={isSending || isLoadingFee || isUsingFastPay}
                    accessibilityRole="button"
                    accessibilityLabel={t(
                      'wallet.sendPages.feeInfo.changeSpeedTitle',
                    )}
                  >
                    <ThemeText
                      variant="body"
                      styles={{ color: tokens.muted }}
                      content={t('wallet.sendPages.feeInfo.arrives')}
                    />
                    <View style={styles.arrives}>
                      <ThemeText
                        variant="body"
                        CustomNumberOfLines={1}
                        styles={styles.rowValue}
                        content={feeSpeedText}
                      />
                      <ThemeIcon
                        redesign
                        iconName="Pencil"
                        size={16}
                        colorOverride={tokens.muted}
                      />
                    </View>
                  </TouchableOpacity>
                ) : (
                  <View style={styles.row}>
                    <ThemeText
                      variant="body"
                      styles={{ color: tokens.muted }}
                      content={t('wallet.sendPages.feeInfo.arrives')}
                    />
                    <ThemeText
                      variant="body"
                      CustomNumberOfLines={1}
                      styles={styles.rowValue}
                      content={feeSpeedText}
                    />
                  </View>
                )}
                {showOtherRow && (
                  <View
                    style={[
                      styles.divider,
                      { backgroundColor: tokens.divider },
                    ]}
                  />
                )}
                {showOtherRow && (
                  <View style={styles.row}>
                    <ThemeText
                      variant="body"
                      styles={{ color: tokens.muted }}
                      content={
                        isSwapCappedToBalance
                          ? t('wallet.stablecoinSend.recipientGets')
                          : primaryDisplay.denomination === 'fiat'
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
                )}
              </Animated.View>
            </FadedRows>
          </View>
        )}

        <BottomActions fade={uiState === 'SWAP_RATES_CHANGED'}>
          {uiState === 'SWAP_RATES_CHANGED' ? (
            <CustomButton
              size="regular"
              buttonStyles={styles.rateButton}
              actionFunction={handleRateChangedReset}
              textContent={t(
                'wallet.sendPages.sendPaymentScreen.swapRatesChangedButton',
              )}
            />
          ) : (
            <View style={styles.buttonContainer}>
              {showProgressAnimation || isUsingFastPay ? (
                <SliderProgressAnimation
                  ref={progressAnimationRef}
                  isVisible={showProgressAnimation || isUsingFastPay}
                  textColor={tokens.onAccent}
                  backgroundColor={tokens.accent}
                  width={1}
                />
              ) : (
                <SwipeButtonNew
                  variant="redesign"
                  title={t('wallet.sendPages.reviewParts.slideToSend')}
                  onSwipeSuccess={handleSwipe}
                  progress={swipeProgress}
                  resetAfterSuccessAnimDuration={true}
                  shouldResetAfterSuccess={
                    !canSendPayment ||
                    (shouldWarn && !didWarnAboutBudget.current)
                  }
                  containerStyles={{
                    opacity: canSendPayment ? 1 : HIDDEN_OPACITY,
                  }}
                />
              )}
            </View>
          )}
        </BottomActions>
      </View>
    </CustomKeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    ...CENTER,
  },
  body: { flex: 1 },
  swapContainer: { flexGrow: 1, paddingTop: 132, paddingBottom: FADE },
  hero: { alignItems: 'center' },
  // Full width: the hero text centres itself (AmountHero `fill`).
  heroAmount: { alignSelf: 'stretch' },
  toLine: { marginTop: 10, alignItems: 'center' },
  spacer: { flexGrow: 1, minHeight: 24 },
  rows: { marginBottom: CONTENT_KEYBOARD_OFFSET },
  sendingTo: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendingToText: { ...TYPE.body, textAlign: 'center', maxWidth: 300 },
  row: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingVertical: 8,
    marginHorizontal: 12,
  },
  rowValue: { flexShrink: 1, textAlign: 'right' },
  arrives: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 1,
  },
  divider: { height: StyleSheet.hairlineWidth },
  buttonContainer: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  rateButton: { alignSelf: 'stretch' },
});
