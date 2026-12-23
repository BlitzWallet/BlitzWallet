import { StyleSheet, View } from 'react-native';
import Animated from 'react-native-reanimated';
import {
  AMOUNT_HERO_SIZE,
  CENTER,
  CONTENT_KEYBOARD_OFFSET,
  TYPE,
  USDB_TOKEN_ID,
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
import { SliderProgressAnimation } from '../../../../functions/CustomElements/sendPaymentAnimation';
import TopBar from '../../../../functions/CustomElements/redesign/TopBar';
import AmountHero from '../../../../functions/CustomElements/redesign/AmountHero';
import useContentWidth from '../../../../functions/CustomElements/redesign/useContentWidth';
import { SplitAvatars, formatSplitNames } from './components/splitRecipients';
import {
  formatAmountText,
  formatFeeText,
  formatSecondaryText,
} from './functions/formatSendText';
import { useGlobalContacts } from '../../../../../context-store/globalContacts';
import { useKeysContext } from '../../../../../context-store/keys';
import { useUserBalanceContext } from '../../../../../context-store/userBalanceContext';
import {
  usdbBalanceCents,
  validateSplitPayment,
} from '../../../../functions/payments/validateSplitPayment';
import { formatSats, formatUsd } from '../../../../functions/displayAmount';
import useCurrencyDisplay from '../../../../hooks/useCurrencyDisplay';
import useDisplayCurrencyController from '../../../../hooks/useDisplayCurrencyController';
import { useBudgetWarning } from '../../../../hooks/useBudgetWarning';
import { getDefaultDisplayCurrency } from '../../../../functions/displayCurrency';
import { useAuthContext } from '../../../../../context-store/authContext';
import { waitForForground } from '../../../../hooks/useWaitForForground';
import FadedRows from '../../../../functions/CustomElements/redesign/FadedRows';
import BottomActions from '../../../../functions/CustomElements/redesign/BottomActions';
import useHeroTop from '../../../../screens/inAccount/confirmTx/useHeroTop';
import AmountDust from '../../../../screens/inAccount/confirmTx/AmountDust';
import useSendCommitMotion from '../../../../screens/inAccount/confirmTx/useSendCommitMotion';
import { waitForDustSpread } from '../../../../screens/inAccount/confirmTx/dustModel';

const USD_DISPLAY = { denomination: 'fiat', forceCurrency: 'USD' };

// A split is paid in its own currency (paymentCurrency): BTC splits send sats
// from the Bitcoin balance, USD splits send USDB from the Dollars balance.
// There is no method picker and no swap — if that balance is short, the
// payment is blocked, never covered by the other balance.
export default function ConfirmSplitPayment(props) {
  const navigate = useNavigation();
  const {
    enteredPaymentInfo = {},
    errorMessage,
    splitRecipients = [],
    paymentCurrency,
  } = props.route.params;

  const isUSDSplit = paymentCurrency === 'USD';

  const { t } = useTranslation();
  const { bitcoinBalance } = useUserBalanceContext();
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

  const dollarBalanceCents = usdbBalanceCents(
    sparkInformation?.tokens?.[USDB_TOKEN_ID],
  );
  // Latest balances for the send-time re-check.
  const balanceRef = useRef({ bitcoinBalance, dollarBalanceCents });
  balanceRef.current.bitcoinBalance = bitcoinBalance;
  balanceRef.current.dollarBalanceCents = dollarBalanceCents;

  const isSendingPayment = useRef(null);
  // True only from the slide until the outcome is known. Unlike
  // isSendingPayment, which stays true after the send so ConfirmTxPage can
  // clear this screen.
  const isSendInFlight = useRef(false);
  const progressAnimationRef = useRef(null);
  const didWarnAboutBudget = useRef(false);
  const [showProgressAnimation, setShowProgressAnimation] = useState(false);
  const heroTop = useHeroTop();

  // ── Totals, in the split's own unit ─────────────────────────────────────────

  // Each share in its own unit: cents for USD, sats for BTC.
  const shares = useMemo(
    () =>
      splitRecipients.map(r => (isUSDSplit ? r?.amountCents : r?.amountSats)),
    [splitRecipients, isUSDSplit],
  );
  const totalNative = useMemo(
    () => shares.reduce((sum, v) => sum + (Number(v) || 0), 0),
    [shares],
  );
  // Sats for budget warnings and the BTC display; for USD this is an estimate.
  const totalSplitSats = useMemo(
    () =>
      Math.round(
        splitRecipients.reduce((s, r) => s + (r.amountSats || 0), 0),
      ) || 0,
    [splitRecipients],
  );

  // Stale or mismatched state never reaches the slider.
  const isSplitValid =
    (paymentCurrency === 'BTC' || paymentCurrency === 'USD') &&
    splitRecipients.length > 0 &&
    splitRecipients.every(r => r?.currency === paymentCurrency) &&
    shares.every(v => Number.isSafeInteger(v) && v > 0);

  const balanceCheck = useMemo(
    () =>
      validateSplitPayment({
        paymentCurrency,
        total: totalNative,
        bitcoinBalance,
        dollarBalanceCents,
      }),
    [paymentCurrency, totalNative, bitcoinBalance, dollarBalanceCents],
  );

  // ── Display ─────────────────────────────────────────────────────────────────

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
  const displayDetails = {
    masterInfoObject,
    primaryDisplay,
    secondaryDisplay,
    conversionFiatStats,
    fiatStats,
  };

  // USD amounts are shown from cents, never round-tripped through sats.
  const formatUSD = cents =>
    formatUsd(cents / 100, { masterInfoObject, fiatStats });
  const formatShare = value =>
    isUSDSplit
      ? formatUSD(value)
      : formatAmountText(convertSatsToDisplay(value), displayDetails);
  const formatNative = value =>
    isUSDSplit
      ? formatUSD(value)
      : formatSats(value, { masterInfoObject, fiatStats }, { as: 'sats' });

  // Kept current so the success-page handoff reads the live display.
  const paymentDisplay = isUSDSplit ? USD_DISPLAY : primaryDisplay;
  const displayAmount = isUSDSplit
    ? (totalNative / 100).toFixed(2)
    : convertSatsToDisplay(totalSplitSats);
  const paymentDisplayRef = useRef(paymentDisplay);
  paymentDisplayRef.current = paymentDisplay;
  const displayAmountRef = useRef(displayAmount);
  displayAmountRef.current = displayAmount;

  const currencyName = t(
    isUSDSplit ? 'constants.dollars_upper' : 'constants.bitcoin_upper',
  );
  const insufficientText = check =>
    t('contacts.splitBill.errors.insufficientBalance', {
      currency: currencyName,
      required: formatNative(check.required),
      available: formatNative(check.available),
    });

  const { shouldWarn } = useBudgetWarning(totalSplitSats);

  const canSendPayment =
    isSplitValid && balanceCheck.canPay && !isSendingPayment.current;

  useEffect(() => {
    if (
      canSendPayment &&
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
  }, [canSendPayment, shouldWarn, totalSplitSats]);

  // Leaving mid-send hides the split, so it could be sent again. RESET is never
  // a back press: the app lock uses it to show login.
  useEffect(
    () =>
      navigate.addListener('beforeRemove', e => {
        if (isSendInFlight.current && e.data.action.type !== 'RESET') {
          e.preventDefault();
        }
      }),
    [navigate],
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

  const sendPayment = useCallback(async () => {
    if (!canSendPayment) return;
    if (isSendingPayment.current) return;

    // Re-check the live balance of the split's own currency at send time.
    const liveCheck = validateSplitPayment({
      paymentCurrency,
      total: totalNative,
      bitcoinBalance: balanceRef.current.bitcoinBalance,
      dollarBalanceCents: balanceRef.current.dollarBalanceCents,
    });
    if (!liveCheck.canPay) {
      errorMessageNavigation(
        liveCheck.reason === 'insufficient'
          ? insufficientText(liveCheck)
          : undefined,
      );
      return;
    }

    isSendingPayment.current = true;
    isSendInFlight.current = true;
    isSendingPayingEventEmiiter.emit(SENDING_PAYMENT_EVENT_NAME, true);
    setShowProgressAnimation(true);

    // Snapshot the auth-reset counter: if a reset lands while the payment is in
    // flight, its result is a bridge-cleanup (not a real outcome) and login
    // navigation has already fired — the send screen must not navigate on it.
    const startAuthResetKey = authResetkeyRef.current;

    try {
      const result = await bulkSparkPayment(
        currentWalletMnemoinc,
        splitRecipients,
        enteredPaymentInfo?.description || '',
        sparkInformation?.identityPubKey,
        {
          globalContactsInformation,
          privateKey: contactsPrivateKey,
          masterInfoObject,
          currentTime: Date.now(),
        },
        paymentCurrency,
        0, // no swap, so no swap fee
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

      // Nobody confirmed paid, but a share may have left: show the non-final
      // page, never "Failed to send", which invites a resend. With some paid,
      // the partial page already says to check before sending again.
      const isUnknownOutcome =
        !result?.successful?.length &&
        result?.failed?.some(f => f.outcome === 'unknown');

      // bug here if tx is undefind we crash the next page
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          navigate.navigate('ConfirmTxPage', {
            transaction: result?.transaction,
            isSplitPayment: true,
            error: result.error,
            splitHasFailures: result?.failed?.length > 0,
            ...(isUnknownOutcome
              ? { paymentStatus: 'unknown', intentId: result.groupId }
              : {}),
            splitRecipients,
            paymentDisplay: paymentDisplayRef.current,
            displayAmount: displayAmountRef.current,
            displaySats: totalSplitSats,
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
    } finally {
      isSendInFlight.current = false;
    }
  }, [
    canSendPayment,
    paymentCurrency,
    totalNative,
    enteredPaymentInfo,
    currentWalletMnemoinc,
    splitRecipients,
    sparkInformation,
    globalContactsInformation,
    contactsPrivateKey,
    masterInfoObject,
    navigate,
    errorMessageNavigation,
  ]);

  // Commit motion: see useSendCommitMotion.
  const amountText = isUSDSplit
    ? formatUSD(totalNative)
    : formatAmountText(displayAmount, displayDetails, totalSplitSats);
  const {
    reduced,
    swipeProgress,
    onHeroLayout,
    rowsStyle,
    toLineStyle,
    sendingToStyle,
    heroStyle,
    dustProps,
  } = useSendCommitMotion(showProgressAnimation, amountText);

  // ── Early exits ─────────────────────────────────────────────────────────────

  if (errorMessage) {
    return <ErrorWithPayment reason={errorMessage} />;
  }
  if (!isSplitValid) {
    return (
      <ErrorWithPayment reason={t('contacts.splitBill.errors.invalidSplit')} />
    );
  }

  // ── Render ──────────────────────────────────────────────────────────────────

  // A USD split is paid in dollars: no "Bitcoin amount" line that could read
  // as what is sent.
  const secondaryText = isUSDSplit
    ? ''
    : formatSecondaryText(totalSplitSats, displayDetails);
  const feeText = isUSDSplit ? formatUSD(0) : formatFeeText(0, displayDetails);
  const splitNamesText = formatSplitNames(splitRecipients, t);
  const isShort = balanceCheck.reason === 'insufficient';

  // Label/value row; the divider sits between rows, not after the last.
  const row = (key, label, value, valueColor, isLast = false) => (
    <View key={key}>
      <View style={styles.row}>
        <ThemeText
          variant="body"
          CustomNumberOfLines={1}
          styles={[styles.rowLabel, { color: tokens.muted }]}
          content={label}
        />
        <ThemeText
          variant="body"
          CustomNumberOfLines={1}
          styles={[styles.rowValue, valueColor && { color: valueColor }]}
          content={value}
        />
      </View>
      {!isLast && (
        <View style={[styles.divider, { backgroundColor: tokens.divider }]} />
      )}
    </View>
  );

  return (
    <GlobalThemeView useStandardWidth={false}>
      <View style={[styles.replacementContainer, { width: contentWidth }]}>
        <TopBar
          showBack={!showProgressAnimation}
          title={t(
            isUSDSplit
              ? 'contacts.sendAndRequestPage.sendDollars'
              : 'contacts.sendAndRequestPage.sendBitcoin',
          )}
        />
        {/* Hero fixed, only the rows scroll (FadedRows) */}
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

          {/* Recipient line, then flush rows */}
          <View style={styles.toLine}>
            <Animated.View
              style={[
                styles.line,
                { backgroundColor: tokens.surface },
                toLineStyle,
              ]}
              accessible
              accessibilityLabel={splitNamesText}
              pointerEvents="none"
            >
              <SplitAvatars contacts={splitRecipients} />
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
              {row(
                'method',
                t('constants.payWith'),
                currencyName,
                isShort ? tokens.danger : undefined,
              )}
              {!!secondaryText &&
                row(
                  'secondary',
                  primaryDisplay.denomination === 'fiat'
                    ? t('wallet.stablecoinSend.bitcoinAmount')
                    : // Approximate only: this split is paid in Bitcoin.
                      t('contacts.splitBill.approxValue', {
                        currency:
                          secondaryDisplay?.forceCurrency ||
                          masterInfoObject.fiatCurrency,
                      }),
                  secondaryText,
                )}
              {row('fee', t('constants.fee'), feeText, undefined, true)}
            </Animated.View>
          </FadedRows>
        </View>

        <BottomActions fade={false}>
          {isShort && !showProgressAnimation && (
            <ThemeText
              accessibilityLiveRegion="polite"
              styles={[styles.shortText, { color: tokens.danger }]}
              content={insufficientText(balanceCheck)}
            />
          )}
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
      </View>
    </GlobalThemeView>
  );
}

const styles = StyleSheet.create({
  replacementContainer: {
    flex: 1,
    ...CENTER,
  },
  hero: { alignItems: 'center' },
  // Full width: the hero text centres itself (AmountHero `fill`).
  heroAmount: { alignSelf: 'stretch' },
  toLine: { marginTop: 10, alignItems: 'center' },
  line: {
    maxWidth: 300,
    minHeight: 54,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 999,
  },
  lineText: { ...TYPE.body, textAlign: 'center' },
  sendingTo: {
    ...StyleSheet.absoluteFill,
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
    marginHorizontal: 12,
  },
  rowLabel: { flexShrink: 1 },
  rowValue: { flexShrink: 1, textAlign: 'right' },
  divider: { height: StyleSheet.hairlineWidth },
  body: { flex: 1 },
  shortText: {
    ...TYPE.body,
    textAlign: 'center',
    marginBottom: CONTENT_KEYBOARD_OFFSET,
  },
  buttonContainer: {
    alignItems: 'center',
    justifyContent: 'center',
  },
});
