import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, TouchableOpacity, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { useNavigation, useRoute } from '@react-navigation/native';
import { useTranslation } from 'react-i18next';
import {
  GlobalThemeView,
  ThemeText,
} from '../../../../functions/CustomElements';
import CustomButton from '../../../../functions/CustomElements/button';
import CustomNumberKeyboard from '../../../../functions/CustomElements/customNumberKeyboard';
import CustomScrollView from '../../../../functions/CustomElements/scrollView';
import ThemeIcon from '../../../../functions/CustomElements/themeIcon';
import SwipeButtonNew from '../../../../functions/CustomElements/sliderButton';
import { SliderProgressAnimation } from '../../../../functions/CustomElements/sendPaymentAnimation';
import AmountHero from '../../../../functions/CustomElements/redesign/AmountHero';
import BottomActions from '../../../../functions/CustomElements/redesign/BottomActions';
import CurrencyButton from '../../../../functions/CustomElements/redesign/CurrencyButton';
import FadedRows from '../../../../functions/CustomElements/redesign/FadedRows';
import PaymentMethod from '../../../../functions/CustomElements/redesign/PaymentMethod';
import SkeletonBar from '../../../../functions/CustomElements/redesign/SkeletonBar';
import TopBar, {
  TOPBAR_SIDE,
} from '../../../../functions/CustomElements/redesign/TopBar';
import useContentWidth from '../../../../functions/CustomElements/redesign/useContentWidth';
import {
  AMOUNT_HERO_SIZE,
  APPROXIMATE_SYMBOL,
  CENTER,
  CONTENT_KEYBOARD_OFFSET,
  TYPE,
} from '../../../../constants';
import { HIDDEN_OPACITY } from '../../../../constants/theme';
import { useTheme } from '../../../../../context-store/theme';
import { useNodeContext } from '../../../../../context-store/nodeContext';
import { useActiveCustodyAccount } from '../../../../../context-store/activeAccount';
import {
  isSendingPayingEventEmiiter,
  SENDING_PAYMENT_EVENT_NAME,
  useSparkWallet,
} from '../../../../../context-store/sparkContext';
import { useUserBalanceContext } from '../../../../../context-store/userBalanceContext';
import { useFlashnet } from '../../../../../context-store/flashnetContext';
import { useGlobalContextProvider } from '../../../../../context-store/context';
import { useAuthContext } from '../../../../../context-store/authContext';
import { useBudgetWarning } from '../../../../hooks/useBudgetWarning';
import useAmountInputConversion from '../../../../hooks/useAmountInputConversion';
import useCurrencyDisplay from '../../../../hooks/useCurrencyDisplay';
import useDisplayCurrencyController from '../../../../hooks/useDisplayCurrencyController';
import useDisplayUsdRate from '../../../../hooks/useDisplayUsdRate';
import { waitForForground } from '../../../../hooks/useWaitForForground';
import useBlockSendDuringExit from '../../../../functions/unilateralExit/useBlockSendDuringExit';
import {
  dollarsToMicros,
  microsToSats,
  satsToDollars,
} from '../../../../functions/spark/flashnet';
import {
  formatFiat,
  formatSats,
  formatTyped,
} from '../../../../functions/displayAmount';
import {
  getDefaultDisplayCurrency,
  normalizeDisplayCurrency,
} from '../../../../functions/displayCurrency';
import {
  platformName,
  SMALL_SALE_MICROS,
} from '../../../../functions/peer/constants';
import {
  estimatePayout,
  getMinimumMicros,
} from '../../../../functions/peer/peerClient';
import {
  quotePayment,
  startPayment,
} from '../../../../functions/peer/peerEngine';
import { errorKey, etaText } from '../../../../functions/peer/peerText';
import useHeroTop from '../../../../screens/inAccount/confirmTx/useHeroTop';
import AmountDust from '../../../../screens/inAccount/confirmTx/AmountDust';
import useSendCommitMotion from '../../../../screens/inAccount/confirmTx/useSendCommitMotion';
import {
  clearDustHandoff,
  waitForDustSpread,
} from '../../../../screens/inAccount/confirmTx/dustModel';
import { PayeeAvatar } from './platformLogo';

const ESTIMATE_DEBOUNCE_MS = 500;
// Paying the buyer a little more makes a sale more attractive.
const SPEEDS = [
  { value: 0, key: 'speedStandard' },
  { value: 50, key: 'speedFaster' },
  { value: 100, key: 'speedFastest' },
];

// Amount, then review, for a payment-app send or a cash-out to the user's own
// account. The amount is typed in any currency but sold in dollars; the payee's
// side is always an estimate.
export default function PaymentAppSendScreen() {
  useBlockSendDuringExit();
  const navigate = useNavigation();
  const { params } = useRoute();
  const {
    kind,
    platform,
    currencies,
    currency, // what the payee is paid in, picked before this screen
    payee,
    label,
    preSelectedPaymentMethod,
    selectedPaymentMethod,
  } = params;
  const { t } = useTranslation();
  const { tokens } = useTheme();
  const contentWidth = useContentWidth();
  const heroTop = useHeroTop();
  const { fiatStats } = useNodeContext();
  const usdFiatStats = useDisplayUsdRate();
  const { masterInfoObject } = useGlobalContextProvider();
  const { currentWalletMnemoinc } = useActiveCustodyAccount();
  const { sparkInformation } = useSparkWallet();
  const { bitcoinBalance, dollarBalanceToken } = useUserBalanceContext();
  const { poolInfoRef } = useFlashnet();
  // See stablecoinSendScreen: a reset mid-send owns the navigation.
  const { authResetkeyRef } = useAuthContext();

  const [rawInput, setRawInput] = useState('');
  const [estimate, setEstimate] = useState(null); // null: loading, false: failed
  const [review, setReview] = useState(null); // { quote, gasBudget, amount }
  const [isReviewing, setIsReviewing] = useState(false);
  // Set from Review on: a live rate must not move the amount being quoted.
  const [lockedMicros, setLockedMicros] = useState(null);
  const [quoting, setQuoting] = useState(false);
  const [premiumBps, setPremiumBps] = useState(0);
  // On by default: few buyers want one exact amount, so a payment that has to
  // be taken whole can wait a long time.
  const [wantsSplit, setWantsSplit] = useState(true);
  const [sending, setSending] = useState(false);
  const progressRef = useRef(null);
  const requestRef = useRef(0);
  const sendingRef = useRef(false);
  const mounted = useRef(true);
  const warned = useRef(false);

  const app = platformName(platform);
  const ctx = { masterInfoObject, fiatStats };
  const method = masterInfoObject.bitcoinOnlyMode
    ? 'BTC'
    : selectedPaymentMethod ||
      preSelectedPaymentMethod ||
      (Number(dollarBalanceToken) > 0 ? 'USD' : 'BTC');
  const price = poolInfoRef.currentPriceAInB;

  const initialCurrency = useMemo(
    () =>
      getDefaultDisplayCurrency({
        paymentMode: method,
        masterInfoObject,
        fiatStats,
      }),
    [method, masterInfoObject, fiatStats],
  );
  const { displayCurrency, currencyRates, isLoadingRate, selectCurrency } =
    useDisplayCurrencyController({
      initialCurrency,
      fiatStats,
      usdFiatStats,
      masterInfoObject,
    });
  const { primaryDisplay, conversionFiatStats, convertDisplayToSats, showDot } =
    useCurrencyDisplay({
      displayCurrency,
      fiatStats,
      usdFiatStats,
      currencyRates,
      masterInfoObject,
      isSendingPayment: sending,
    });
  const { exactSats } = useAmountInputConversion({
    amount: rawInput,
    setAmount: setRawInput,
    primaryDisplay,
    conversionFiatStats,
  });
  // Dollars are used as shown; anything else is priced to the cent.
  const enteredMicros = dollarsToMicros(
    primaryDisplay.forceCurrency === 'USD'
      ? rawInput
      : satsToDollars(
          exactSats ?? convertDisplayToSats(rawInput),
          price,
        ).toFixed(2),
  );
  const micros = lockedMicros ?? enteredMicros;
  // Two buyers each have to pay at least the smallest order.
  const splitMinimum = 2 * Number(getMinimumMicros());
  const split = kind === 'send' && wantsSplit && micros >= splitMinimum;
  const amountSats = price > 0 ? microsToSats(micros, price) : 0;
  // Measured on sales buyers can take part of; says nothing about one they can't.
  const etaSeconds =
    kind === 'cashout' || split ? estimate?.etaSeconds ?? null : null;
  const spendable =
    method === 'BTC'
      ? Number(bitcoinBalance)
      : dollarsToMicros(dollarBalanceToken);
  const exceedsBalance =
    method === 'BTC' ? amountSats > spendable : micros > spendable;

  const { shouldWarn } = useBudgetWarning(amountSats);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const showError = useCallback(
    err => {
      navigate.navigate('ErrorScreen', {
        errorMessage: t(errorKey(err), { app }),
      });
    },
    [navigate, t, app],
  );

  // What the payee gets, live while typing. Purely informative: a failure
  // only shows a dash.
  useEffect(() => {
    setEstimate(null);
    if (!(micros > 0)) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const next = await estimatePayout({
          amount: BigInt(micros),
          platform,
          currency,
        });
        if (!cancelled) setEstimate(next);
      } catch {
        if (!cancelled) setEstimate(false);
      }
    }, ESTIMATE_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [micros, platform, currency]);

  const requestQuote = useCallback(
    async (speed = premiumBps, isSplit = split) => {
      const request = ++requestRef.current;
      setQuoting(true);
      setReview(null);
      try {
        const next = await quotePayment({
          amount: BigInt(micros),
          kind,
          platform,
          currency,
          payee,
          premiumBps: speed,
          split: isSplit,
          method,
          priceMicrosPerSat: price,
          spendable,
          sparkAddress: sparkInformation.sparkAddress,
        });
        if (request !== requestRef.current || !mounted.current) return false;
        setReview(next);
        return true;
      } catch (err) {
        if (request !== requestRef.current || !mounted.current) return false;
        setIsReviewing(false);
        setLockedMicros(null);
        showError(err);
        return false;
      } finally {
        if (request === requestRef.current && mounted.current)
          setQuoting(false);
      }
    },
    [
      micros,
      kind,
      platform,
      currency,
      payee,
      premiumBps,
      split,
      method,
      price,
      spendable,
      sparkInformation.sparkAddress,
      showError,
    ],
  );

  // The price is only held for a couple of minutes: get a new one while the
  // user is still looking at it.
  const requestQuoteRef = useRef(requestQuote);
  requestQuoteRef.current = requestQuote;
  useEffect(() => {
    if (!isReviewing || !review || sending) return;
    const timer = setTimeout(
      () => requestQuoteRef.current(),
      Math.max(0, review.quote.expiresAt - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [isReviewing, review, sending]);

  // Back from the review returns to the amount.
  useEffect(
    () =>
      navigate.addListener('beforeRemove', e => {
        if (!isReviewing || sendingRef.current) return;
        // Only the back action; a login reset or replace must go through.
        if (!['GO_BACK', 'POP'].includes(e.data.action.type)) return;
        e.preventDefault();
        requestRef.current++;
        setQuoting(false);
        setIsReviewing(false);
        setLockedMicros(null);
      }),
    [navigate, isReviewing],
  );

  const handleReview = async () => {
    if (quoting) return;
    if (!(micros > 0)) {
      navigate.navigate('ErrorScreen', {
        errorMessage: t('wallet.stablecoinSend.noAmount'),
      });
      return;
    }
    if (exceedsBalance) {
      showError('INSUFFICIENT_BALANCE');
      return;
    }
    setLockedMicros(micros);
    if (await requestQuote()) setIsReviewing(true);
  };

  useEffect(() => {
    if (!isReviewing || !shouldWarn || warned.current || sendingRef.current)
      return;
    warned.current = true;
    navigate.navigate('CustomHalfModal', {
      wantedContent: 'nearBudgetLimitWarning',
      sliderHight: 0.6,
      sendingAmount: amountSats,
    });
  }, [isReviewing, shouldWarn, amountSats, navigate]);

  const estimating = micros > 0 && estimate === null;
  const receives =
    micros > 0 && !estimate
      ? '—'
      : `${APPROXIMATE_SYMBOL}${formatFiat(
          micros > 0 ? estimate.receiveAmount : 0,
          currency,
          ctx,
          { floor: true },
        )}`;
  const getsLabel = t(
    kind === 'cashout' ? 'paymentApps.youGet' : 'paymentApps.theyGet',
  );

  const openSpeedSheet = () =>
    navigate.navigate('CustomHalfModal', {
      wantedContent: 'paymentAppSpeed',
      sliderHight: kind === 'send' ? 0.8 : 0.5,
      description: t('paymentApps.speedHint'),
      selectedSpeed: premiumBps,
      onSelectSpeed: speed => {
        if (speed === premiumBps || sendingRef.current) return;
        setPremiumBps(speed);
        requestQuoteRef.current(speed);
      },
      options: SPEEDS.map(({ value, key }) => ({
        value,
        title: t(`paymentApps.${key}`),
        sub: `${t('constants.fee')} ${value / 100}%`,
      })),
      // A cash-out is always open to several buyers.
      split: kind === 'send' && {
        enabled: split,
        available: micros >= splitMinimum,
        minimum: formatFiat(splitMinimum / 1e6, 'USD', ctx),
        platform,
        receives: estimate?.receiveAmount ?? micros / 1e6,
        currency: estimate ? currency : 'USD',
        onChange: next => {
          if (sendingRef.current) return;
          setWantsSplit(next);
          requestQuoteRef.current(undefined, next);
        },
      },
    });
  // The amount in the balance being spent, when it was typed in something else.
  const entryUnit = primaryDisplay.forceCurrency || 'BTC';
  const showUsdRow = method === 'USD' && entryUnit !== 'USD';
  const showBitcoinRow = method === 'BTC' && entryUnit !== 'BTC';
  const amountText = formatTyped(rawInput, primaryDisplay, ctx);
  const totalMicros = !review
    ? 0
    : method === 'USD'
    ? Number(review.quote.amountIn)
    : Number(review.quote.amountIn) * price;
  const usd = value => formatFiat(value / 1e6, 'USD', ctx);
  const feeText = review
    ? t('paymentApps.upTo', { amount: usd(Math.max(0, totalMicros - micros)) })
    : '—';
  const totalText = !review
    ? '—'
    : method === 'USD'
    ? usd(totalMicros)
    : formatSats(Number(review.quote.amountIn), ctx, { as: 'sats' });

  const {
    reduced,
    swipeProgress,
    onHeroLayout,
    rowsStyle,
    toLineStyle,
    sendingToStyle,
    heroStyle,
    dustProps,
  } = useSendCommitMotion(sending, amountText);

  const handleSend = async () => {
    if (!review || sendingRef.current) return;
    sendingRef.current = true;
    setSending(true);
    const startAuthResetKey = authResetkeyRef.current;
    isSendingPayingEventEmiiter.emit(SENDING_PAYMENT_EVENT_NAME, true);
    try {
      const id = await startPayment({
        kind,
        platform,
        currencies,
        currency,
        payee,
        label,
        title: `${app} · ${label}`,
        amount: review.amount,
        payAmount: BigInt(micros),
        gasBudget: review.gasBudget,
        premiumBps,
        split,
        expectedReceive: estimate
          ? { amount: estimate.receiveAmount, currency }
          : null,
        etaSeconds,
        total: { amount: review.quote.amountIn, method },
        quote: review.quote,
        walletMnemonic: currentWalletMnemoinc,
        accountId: sparkInformation.identityPubKey,
        sparkAddress: sparkInformation.sparkAddress,
      });
      await waitForDustSpread(reduced);
      if (progressRef.current) {
        progressRef.current.completeProgress();
        await new Promise(res => setTimeout(res, 600));
      }
      await waitForForground();
      if (!mounted.current || authResetkeyRef.current !== startAuthResetKey)
        return;
      // This flow ends on its own status page, which draws no dust.
      clearDustHandoff();
      navigate.replace('PaymentAppStatusScreen', { id });
    } catch (err) {
      if (!mounted.current || authResetkeyRef.current !== startAuthResetKey)
        return;
      sendingRef.current = false;
      setSending(false);
      // Nothing left the wallet; the old quote may have been used up.
      requestQuoteRef.current();
      showError(err);
    } finally {
      isSendingPayingEventEmiiter.emit(SENDING_PAYMENT_EVENT_NAME, false);
    }
  };

  const Body = isReviewing ? View : CustomScrollView;
  const canSend = !!review && !quoting && !sending;
  const rows = [
    ['gets', getsLabel, receives],
    showUsdRow && ['usd', t('wallet.stablecoinSend.usdAmount'), usd(micros)],
    showBitcoinRow && [
      'btc',
      t('wallet.stablecoinSend.bitcoinAmount'),
      formatSats(Math.round(amountSats), ctx, { as: 'sats' }),
    ],
    ['fee', t('constants.fee'), feeText],
    ['total', t('constants.total'), totalText],
    [
      'arrives',
      t('paymentApps.arrives'),
      [
        // The estimate is for a standard sale; name the speed when it is not.
        premiumBps &&
          t(`paymentApps.${SPEEDS.find(x => x.value === premiumBps).key}`),
        etaText(etaSeconds, t) || t('paymentApps.etaUnknown'),
      ]
        .filter(Boolean)
        .join(' · '),
    ],
  ].filter(Boolean);

  return (
    <GlobalThemeView useStandardWidth={false}>
      <View style={[styles.container, { width: contentWidth }]}>
        <TopBar
          fade
          sideWidth={TOPBAR_SIDE.pill}
          title={t('constants.send')}
          right={
            !isReviewing && (
              <CurrencyButton
                // No fresh rate: entry falls back to sats, so the label must too.
                label={
                  primaryDisplay.denomination === 'sats'
                    ? 'SAT'
                    : normalizeDisplayCurrency(displayCurrency)
                }
                disabled={isLoadingRate}
                accessibilityLabel={t(
                  'settings.nwc.createNWCAmount.changeCurrency',
                )}
                onPress={() =>
                  navigate.navigate('CustomHalfModal', {
                    wantedContent: 'displayCurrencySelect',
                    sliderHight: 0.6,
                    currentCurrency: displayCurrency,
                    onSelectCurrency: selectCurrency,
                  })
                }
              />
            )
          }
        />
        <Body
          {...(isReviewing
            ? { style: [styles.fill, { paddingTop: heroTop }] }
            : {
                contentContainerStyle: styles.amountStep,
                keyboardShouldPersistTaps: 'handled',
              })}
        >
          {!isReviewing && (
            <View style={styles.who}>
              <PayeeAvatar
                label={label}
                platform={platform}
                size={56}
                ringColor={tokens.ground}
              />
              <ThemeText
                styles={styles.name}
                CustomNumberOfLines={1}
                CustomEllipsizeMode="middle"
                content={label}
              />
            </View>
          )}
          <View
            style={styles.hero}
            onLayout={isReviewing ? onHeroLayout : undefined}
          >
            <Animated.View
              style={[styles.heroAmount, isReviewing && heroStyle]}
            >
              <AmountHero
                amount={amountText}
                formatAmount={false}
                mutedValue={!(Number(rawInput) > 0)}
                amountSize={AMOUNT_HERO_SIZE.primary}
                fill
              />
            </Animated.View>
            {isReviewing && !reduced && (
              <AmountDust {...dustProps} color={tokens.ink} />
            )}
            {!isReviewing && (
              <View style={styles.secondary}>
                <ThemeText
                  variant="body"
                  CustomNumberOfLines={1}
                  styles={[styles.secondaryText, { color: tokens.muted }]}
                  content={estimating ? getsLabel : `${getsLabel} ${receives}`}
                />
                {estimating && (
                  <SkeletonBar width={72} height={14} borderRadius={7} />
                )}
              </View>
            )}
            {!isReviewing && (
              <ThemeText
                variant="hint"
                styles={styles.smallHint}
                // Keeps its line when empty: the amount must not jump.
                content={
                  micros > 0 && micros < SMALL_SALE_MICROS
                    ? t('paymentApps.smallAmount', {
                        amount: usd(SMALL_SALE_MICROS),
                      })
                    : ' '
                }
              />
            )}
          </View>

          {isReviewing && (
            <>
              <View style={styles.toLine}>
                <Animated.View
                  style={[
                    styles.pill,
                    { backgroundColor: tokens.surface },
                    toLineStyle,
                  ]}
                >
                  <PayeeAvatar label={label} platform={platform} size={30} />
                  <ThemeText
                    styles={styles.pillText}
                    CustomNumberOfLines={1}
                    CustomEllipsizeMode="middle"
                    content={label}
                  />
                </Animated.View>
                <Animated.View
                  style={[styles.sendingTo, sendingToStyle]}
                  pointerEvents="none"
                >
                  <ThemeText
                    styles={[styles.pillText, { color: tokens.muted }]}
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
                  {rows.map(([key, name, value], i) => {
                    const editable = key === 'arrives';
                    const Row = editable ? TouchableOpacity : View;
                    return (
                      <Row
                        key={key}
                        style={[
                          styles.row,
                          i > 0 && {
                            borderTopWidth: StyleSheet.hairlineWidth,
                            borderTopColor: tokens.divider,
                          },
                        ]}
                        {...(editable && {
                          onPress: openSpeedSheet,
                          disabled: quoting || sending,
                          accessibilityRole: 'button',
                          accessibilityLabel: `${name}, ${value}`,
                          accessibilityHint: t(
                            'wallet.sendPages.feeInfo.changeSpeedTitle',
                          ),
                        })}
                      >
                        <ThemeText
                          variant="body"
                          styles={{ color: tokens.muted }}
                          content={name}
                        />
                        {(key === 'gets' && estimating) ||
                        (quoting && (key === 'fee' || key === 'total')) ? (
                          <SkeletonBar
                            width={96}
                            height={14}
                            borderRadius={7}
                          />
                        ) : (
                          <View style={styles.rowEnd}>
                            <ThemeText
                              variant="body"
                              CustomNumberOfLines={editable ? 2 : 1}
                              CustomEllipsizeMode="middle"
                              styles={styles.rowValue}
                              content={value}
                            />
                            {editable && (
                              <ThemeIcon
                                redesign
                                iconName="Pencil"
                                size={16}
                                colorOverride={tokens.muted}
                              />
                            )}
                          </View>
                        )}
                      </Row>
                    );
                  })}
                  {estimate?.stale && (
                    <ThemeText
                      variant="hint"
                      styles={styles.staleRate}
                      content={t('paymentApps.staleRate')}
                    />
                  )}
                </Animated.View>
              </FadedRows>
            </>
          )}
        </Body>

        {!isReviewing && (
          <BottomActions>
            <PaymentMethod
              determinePaymentMethod={method}
              handleSelectPaymentMethod={() =>
                navigate.navigate('CustomHalfModal', {
                  wantedContent: 'SelectPaymentMethod',
                  selectedPaymentMethod: method,
                  fromPage: 'PaymentAppSendScreen',
                })
              }
              bitcoinBalance={bitcoinBalance}
              dollarBalanceToken={dollarBalanceToken}
              masterInfoObject={masterInfoObject}
              fiatStats={fiatStats}
              uiState="EDIT_AMOUNT"
              t={t}
              containerStyles={styles.method}
              locked={!!preSelectedPaymentMethod}
            />
            <View style={styles.keyboard}>
              <CustomNumberKeyboard
                // Ignores keys while quoting; `disabled` would dim the keyboard.
                setInputValue={quoting ? () => {} : setRawInput}
                showDot={showDot}
                fiatStats={conversionFiatStats}
                usingForBalance
                useMaxBalance={false}
                redesign
              />
            </View>
            <CustomButton
              size="regular"
              textContent={t('constants.review')}
              actionFunction={handleReview}
              useLoading={quoting}
              buttonStyles={{
                ...CENTER,
                opacity: micros > 0 && !exceedsBalance ? 1 : HIDDEN_OPACITY,
              }}
            />
          </BottomActions>
        )}
        {isReviewing && (
          <BottomActions fade={false}>
            {sending ? (
              <SliderProgressAnimation
                ref={progressRef}
                isVisible
                textColor={tokens.onAccent}
                backgroundColor={tokens.accent}
                width={1}
              />
            ) : (
              <View
                pointerEvents={canSend ? 'auto' : 'none'}
                style={!canSend && styles.dimmed}
              >
                <SwipeButtonNew
                  variant="redesign"
                  title={t('wallet.sendPages.reviewParts.slideToSend')}
                  onSwipeSuccess={handleSend}
                  progress={swipeProgress}
                  resetAfterSuccessAnimDuration
                  shouldResetAfterSuccess
                />
              </View>
            )}
          </BottomActions>
        )}
      </View>
    </GlobalThemeView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, ...CENTER },
  fill: { flex: 1 },
  amountStep: { flexGrow: 1, justifyContent: 'center', paddingVertical: 10 },
  who: { alignItems: 'center', marginBottom: 10 },
  name: { ...TYPE.rowTitle, marginTop: 12, includeFontPadding: false },
  hero: { alignItems: 'center' },
  heroAmount: { alignSelf: 'stretch' },
  secondary: {
    marginTop: 4,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  secondaryText: { flexShrink: 1, textAlign: 'center' },
  smallHint: { marginTop: 8, textAlign: 'center' },
  toLine: { marginTop: 10, alignItems: 'center' },
  pill: {
    maxWidth: 300,
    minHeight: 54,
    paddingVertical: 12,
    paddingLeft: 12,
    paddingRight: 16,
    borderRadius: 999,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  pillText: { ...TYPE.body, flexShrink: 1, includeFontPadding: false },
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
  },
  rowEnd: {
    flexShrink: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  rowValue: { flexShrink: 1, textAlign: 'right' },
  staleRate: { marginTop: 8, textAlign: 'center' },
  method: { marginTop: 5 },
  keyboard: { marginVertical: CONTENT_KEYBOARD_OFFSET },
  dimmed: { opacity: HIDDEN_OPACITY },
});
