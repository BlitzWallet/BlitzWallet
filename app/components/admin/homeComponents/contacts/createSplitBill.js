import { StyleSheet, TextInput, View, useWindowDimensions } from 'react-native';
import CustomScrollView from '../../../../functions/CustomElements/scrollView';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigation } from '@react-navigation/native';
import { KeyboardController } from 'react-native-keyboard-controller';
import {
  CustomKeyboardAvoidingView,
  ThemeText,
} from '../../../../functions/CustomElements';
import CustomButton from '../../../../functions/CustomElements/button';
import EmojiQuickBar from '../../../../functions/CustomElements/emojiBar';
import { useTheme } from '../../../../../context-store/theme';
import { useGlobalContacts } from '../../../../../context-store/globalContacts';
import { useGlobalContextProvider } from '../../../../../context-store/context';
import { useKeysContext } from '../../../../../context-store/keys';
import { useServerTimeOnly } from '../../../../../context-store/serverTime';
import { useSparkWallet } from '../../../../../context-store/sparkContext';
import { useGlobalInsets } from '../../../../../context-store/insetsProvider';
import { bulkPaymentRequest } from '../../../../functions/spark/bulkPaymentFunctions';
import { getPublicUsers } from '../../../../../db';
import {
  CENTER,
  CONTENT_KEYBOARD_OFFSET,
  FONT,
  MAX_WEB_CONTENT_WIDTH,
  TYPE,
  USDB_TOKEN_ID,
} from '../../../../constants';
import { HIDDEN_OPACITY } from '../../../../constants/theme';
import displayCorrectDenomination from '../../../../functions/displayCorrectDenomination';
import formatBalanceAmount from '../../../../functions/formatNumber';
import TopBar, {
  TOPBAR_SIDE,
} from '../../../../functions/CustomElements/redesign/TopBar';
import AnimatedStep, {
  PAGE_DURATION,
} from '../../../../functions/CustomElements/redesign/AnimatedStep';
import ListCard from '../../../../functions/CustomElements/redesign/ListCard';
import ListRow from '../../../../functions/CustomElements/redesign/ListRow';
import PaymentMethod from '../../../../functions/CustomElements/redesign/PaymentMethod';
import BudgetCurrencyButton from '../../../../functions/CustomElements/redesign/CurrencyButton';
import { dollarsToSats } from '../../../../functions/spark/flashnet';
import {
  splitEvenly,
  usdbBalanceCents,
  validateSplitPayment,
} from '../../../../functions/payments/validateSplitPayment';
import { matchSplitRecipientsToUsers } from '../../../../functions/payments/matchSplitRecipientsToUsers';
import { useFlashnet } from '../../../../../context-store/flashnetContext';
import { useUserBalanceContext } from '../../../../../context-store/userBalanceContext';
import { keyboardNavigate } from '../../../../functions/customNavigation';
import ContactAvatarDisc from './internalComponents/contactAvatar';
import { useImageCache } from '../../../../../context-store/imageCache';
import { useNodeContext } from '../../../../../context-store/nodeContext';
import useDisplayUsdRate from '../../../../hooks/useDisplayUsdRate';
import useDisplayCurrencyController from '../../../../hooks/useDisplayCurrencyController';
import useCurrencyDisplay from '../../../../hooks/useCurrencyDisplay';
import useHandleBackPressNew from '../../../../hooks/useHandleBackPressNew';
import {
  getDefaultDisplayCurrency,
  normalizeDisplayCurrency,
  SATS_DISPLAY_CURRENCY,
} from '../../../../functions/displayCurrency';
import { formatAmountText } from '../sendBitcoin/functions/formatSendText';
import {
  SplitAvatars,
  formatSplitNames,
} from '../sendBitcoin/components/splitRecipients';
import BottomActions from '../../../../functions/CustomElements/redesign/BottomActions';
import { FADE } from '../../../../functions/CustomElements/redesign/BottomFade';
import { FADE_TOP } from '../../../../functions/CustomElements/redesign/TopFade';

// Amount-sheet return key for the Total row (person rows use their uuid).
const TOTAL_KEY = '__splitTotal__';

// One route, two steps (amount, then description), like SendAndRequestPage.
// The split currency is the funding currency: BTC splits spend Bitcoin, USD
// splits spend Dollars. It only changes when the user picks another one.
export default function CreateSplitBill(props) {
  const navigate = useNavigation();
  const {
    selectedContacts = [],
    paymentType,
    paymentCurrency: routeCurrency = 'BTC',
    // Set when the split started on a balance page; pins the currency.
    preSelectedPaymentMethod,
  } = props.route.params || {};
  const { t } = useTranslation();
  const { tokens } = useTheme();
  const { bottomPadding } = useGlobalInsets();
  const { width } = useWindowDimensions();
  const contentWidth = Math.min(width, MAX_WEB_CONTENT_WIDTH) - 40;
  const { globalContactsInformation } = useGlobalContacts();
  const { masterInfoObject } = useGlobalContextProvider();
  const { contactsPrivateKey } = useKeysContext();
  const { cache } = useImageCache();
  const { fiatStats } = useNodeContext();
  const usdFiatStats = useDisplayUsdRate();
  const getServerTime = useServerTimeOnly();
  const { sparkInformation } = useSparkWallet();
  const { poolInfoRef } = useFlashnet();
  const { bitcoinBalance, dollarBalanceToken } = useUserBalanceContext();

  const isSend = paymentType === 'send';
  const [paymentCurrency, setPaymentCurrency] = useState(
    routeCurrency === 'USD' ? 'USD' : 'BTC',
  );
  const isUSD = paymentCurrency === 'USD';
  const [memo, setMemo] = useState('');
  // Both in the split's own unit: sats (BTC) or cents (USD).
  const [totalTarget, setTotalTarget] = useState(0);
  const [lockedShares, setLockedShares] = useState({}); // uuid -> typed share
  const [step, setStep] = useState('amount');
  const [direction, setDirection] = useState(1);
  const [isNoteFocused, setIsNoteFocused] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  // Sync latch: isLoading is stale within a frame, so a double tap could
  // send duplicate requests.
  const isSubmittingRef = useRef(false);

  const n = selectedContacts.length;
  const recipientsForNames = useMemo(
    () => selectedContacts.map(contact => ({ contact })),
    [selectedContacts],
  );
  const namesText = formatSplitNames(recipientsForNames, t);

  // ── Amount entry (same hooks as every other amount screen) ─────────────────
  const btcDefaultDisplay = useCallback(
    () =>
      getDefaultDisplayCurrency({
        paymentMode: 'BTC',
        masterInfoObject,
        fiatStats,
      }),
    [masterInfoObject, fiatStats],
  );
  const initialDisplayCurrency = useMemo(
    () => (isUSD ? 'USD' : btcDefaultDisplay()),
    [], // mount value
  );
  const { displayCurrency, currencyRates, isLoadingRate, selectCurrency } =
    useDisplayCurrencyController({
      initialCurrency: initialDisplayCurrency,
      fiatStats,
      usdFiatStats,
      masterInfoObject,
    });
  const { primaryDisplay, conversionFiatStats, convertSatsToDisplay } =
    useCurrencyDisplay({
      displayCurrency,
      fiatStats,
      usdFiatStats,
      currencyRates,
      masterInfoObject,
    });

  // Typed shares stay fixed; whatever is left of the total is split evenly
  // between everyone else. Typing the total clears typed shares (even split).
  const shares = useMemo(() => {
    const lockedSum = selectedContacts.reduce(
      (sum, c) => sum + (lockedShares[c.uuid] || 0),
      0,
    );
    const freeCount = selectedContacts.filter(
      c => !lockedShares[c.uuid],
    ).length;
    const even = splitEvenly(Math.max(totalTarget - lockedSum, 0), freeCount);
    let i = 0;
    return selectedContacts.map(c => lockedShares[c.uuid] || even[i++]);
  }, [selectedContacts, lockedShares, totalTarget]);
  const total = useMemo(() => shares.reduce((a, b) => a + b, 0), [shares]);
  const isCustomSplit = Object.keys(lockedShares).length > 0;
  const everyoneHasShare = n > 0 && shares.every(s => s > 0);

  // ── Balance: only the selected currency counts ─────────────────────────────
  const dollarBalanceCents = usdbBalanceCents(
    sparkInformation?.tokens?.[USDB_TOKEN_ID],
  );
  const balanceCheck = useMemo(
    () =>
      isSend && total > 0
        ? validateSplitPayment({
            paymentCurrency,
            total,
            bitcoinBalance,
            dollarBalanceCents,
          })
        : null,
    [isSend, total, paymentCurrency, bitcoinBalance, dollarBalanceCents],
  );
  const isShort = balanceCheck?.reason === 'insufficient';
  const canContinue =
    total > 0 && everyoneHasShare && (!balanceCheck || balanceCheck.canPay);

  // ── Formatting ─────────────────────────────────────────────────────────────
  const currencyName = t(
    isUSD ? 'constants.dollars_upper' : 'constants.bitcoin_upper',
  );
  const formatUSD = useCallback(
    cents =>
      displayCorrectDenomination({
        amount: formatBalanceAmount(
          (cents / 100).toFixed(2),
          false,
          masterInfoObject,
        ),
        masterInfoObject: {
          ...masterInfoObject,
          userBalanceDenomination: 'fiat',
        },
        forceCurrency: 'USD',
        convertAmount: false,
        fiatStats,
      }),
    [masterInfoObject, fiatStats],
  );
  // A share in the unit the total is typed in.
  const formatShare = useCallback(
    value =>
      isUSD
        ? formatUSD(value)
        : formatAmountText(convertSatsToDisplay(value), {
            masterInfoObject,
            primaryDisplay,
            conversionFiatStats,
          }),
    [
      isUSD,
      formatUSD,
      convertSatsToDisplay,
      masterInfoObject,
      primaryDisplay,
      conversionFiatStats,
    ],
  );
  // Balance errors always use the paying asset's own unit.
  const formatNative = useCallback(
    value =>
      isUSD
        ? formatUSD(value)
        : displayCorrectDenomination({
            amount: value,
            masterInfoObject: {
              ...masterInfoObject,
              userBalanceDenomination: 'sats',
            },
            fiatStats,
          }),
    [isUSD, formatUSD, masterInfoObject, fiatStats],
  );

  // ── Total / share returned from the amount sheet ───────────────────────────
  useEffect(() => {
    const { amount, type, amountValue: dollars } = props.route.params || {};
    if (!type) return;
    const parsed = isUSD
      ? Math.round(parseFloat(dollars || '0') * 100)
      : parseInt(amount || 0, 10);
    const value = Number.isSafeInteger(parsed) && parsed > 0 ? parsed : 0;
    if (type === TOTAL_KEY) {
      setTotalTarget(value);
      setLockedShares({});
    } else {
      setLockedShares(prev => {
        const next = { ...prev };
        if (value) next[type] = value;
        else delete next[type]; // 0 hands the person back to the even split
        return next;
      });
    }
    navigate.setParams({ type: undefined });
  }, [
    props.route.params?.type,
    props.route.params?.amount,
    props.route.params?.amountValue,
  ]);

  // ── Currency ───────────────────────────────────────────────────────────────
  const changePaymentCurrency = useCallback(
    next => {
      if (next !== 'BTC' && next !== 'USD') return;
      if (next === paymentCurrency) return;
      setPaymentCurrency(next);
      // Amounts were in the old unit (sats vs cents); start over.
      setTotalTarget(0);
      setLockedShares({});
      selectCurrency(next === 'USD' ? 'USD' : btcDefaultDisplay());
    },
    [paymentCurrency, selectCurrency, btcDefaultDisplay],
  );

  const openPaymentCurrencyPicker = useCallback(() => {
    navigate.navigate('CustomHalfModal', {
      ...(isSend
        ? {
            wantedContent: 'SelectPaymentMethod',
            selectedPaymentMethod: paymentCurrency,
          }
        : {
            wantedContent: 'SelectContactRequestCurrency',
            selectedRecieveOption: paymentCurrency,
          }),
      onSelectMethod: changePaymentCurrency,
    });
  }, [navigate, isSend, paymentCurrency, changePaymentCurrency]);

  const openDisplayCurrencyPicker = useCallback(() => {
    navigate.navigate('CustomHalfModal', {
      wantedContent: 'displayCurrencySelect',
      sliderHight: 0.6,
      currentCurrency: displayCurrency,
      onSelectCurrency: selectCurrency,
    });
  }, [navigate, displayCurrency, selectCurrency]);

  const openAmountEditor = useCallback(
    (type, title) => {
      keyboardNavigate(() =>
        navigate.navigate('CustomHalfModal', {
          wantedContent: 'customInputText',
          returnLocation: 'CreateSplitBill',
          sliderHight: 0.5,
          type,
          title,
          forceUSD: isUSD,
        }),
      );
    },
    [navigate, isUSD],
  );

  // ── Steps and back navigation ──────────────────────────────────────────────
  const backToPeople = useCallback(() => {
    navigate.popTo(
      'AddFriendsToSplit',
      {
        paymentCurrency,
      },
      { merge: true },
    );
  }, [navigate, paymentCurrency]);

  const goToNote = useCallback(() => {
    if (!canContinue) {
      if (total <= 0) return;
      navigate.navigate('ErrorScreen', {
        errorMessage: isShort
          ? t('contacts.splitBill.errors.insufficientBalance', {
              currency: currencyName,
              required: formatNative(balanceCheck.required),
              available: formatNative(balanceCheck.available),
            })
          : t('contacts.splitBill.errors.noAmount', { context: 'custom' }),
      });
      return;
    }
    setDirection(1);
    setStep('note');
  }, [
    canContinue,
    total,
    isShort,
    navigate,
    t,
    currencyName,
    formatNative,
    balanceCheck,
  ]);

  const goToAmount = useCallback(() => {
    KeyboardController.dismiss();
    setDirection(-1);
    setStep('amount');
  }, []);

  const handleHardwareBack = useCallback(() => {
    if (step === 'note') goToAmount();
    else backToPeople();
    return true;
  }, [step, goToAmount, backToPeople]);
  useHandleBackPressNew(handleHardwareBack);

  // iOS swipe-back would leave the route from the note step.
  useEffect(() => {
    navigate.setOptions({ gestureEnabled: step === 'amount' });
  }, [navigate, step]);

  // Both steps stay mounted, so focus the note once its slide-in ends.
  const noteInputRef = useRef(null);
  useEffect(() => {
    if (step !== 'note') return;
    const id = setTimeout(() => noteInputRef.current?.focus(), PAGE_DURATION);
    return () => clearTimeout(id);
  }, [step]);

  // ── Submit ─────────────────────────────────────────────────────────────────
  const buildRecipients = useCallback(
    () =>
      selectedContacts.map((contact, i) => {
        const share = shares[i];
        const proportion = total > 0 ? share / total : 0;
        if (isUSD) {
          return {
            contact,
            amountCents: share,
            // Display/notification only; USD shares are sent as cents.
            amountSats:
              Math.round(
                dollarsToSats(share / 100, poolInfoRef.currentPriceAInB),
              ) || 0,
            currency: 'USD',
            proportion,
          };
        }
        return {
          contact,
          amountSats: share,
          amountCents: null,
          currency: 'BTC',
          proportion,
        };
      }),
    [selectedContacts, shares, total, isUSD, poolInfoRef],
  );

  const handleConfirm = useCallback(async () => {
    if (isSubmittingRef.current || !canContinue) return;
    isSubmittingRef.current = true;
    const recipients = buildRecipients();
    const description = memo.trim();
    setIsLoading(true);
    try {
      if (!isSend) {
        const result = await bulkPaymentRequest(recipients, description, {
          globalContactsInformation,
          privateKey: contactsPrivateKey,
          masterInfoObject,
          currentTime: getServerTime(),
        });
        if (!result?.successful?.length) {
          throw new Error(t('errormessages.genericError'));
        }
        keyboardNavigate(() =>
          navigate.navigate('ConfirmTxPage', {
            isSplitPayment: true,
            isRequest: true,
            splitRecipients: recipients,
            displayAmount: isUSD ? (total / 100).toFixed(2) : total,
            paymentDisplay: isUSD
              ? { denomination: 'fiat', forceCurrency: 'USD' }
              : { denomination: 'sats' },
          }),
        );
        return;
      }

      const ids = recipients.map(r => r.contact.uuid);
      const byId = await getPublicUsers(ids);
      const users = ids.map(id => (byId[id] ? { id, ...byId[id] } : null));
      // Join docs to recipients by uuid — an index-based join after dropping
      // missing docs pairs payments with the wrong contact's spark address.
      const { matched, missing } = matchSplitRecipientsToUsers(
        recipients,
        users,
      );
      if (missing.length > 0) {
        navigate.navigate('ErrorScreen', {
          errorMessage: t('contacts.splitBill.errors.contactLookupFailed'),
        });
        return;
      }

      keyboardNavigate(() =>
        navigate.navigate('ConfirmSplitPayment', {
          splitRecipients: matched,
          enteredPaymentInfo: {
            amount: total,
            description,
            fromContacts: true,
          },
          fromPage: 'contacts',
          paymentCurrency,
        }),
      );
    } catch (err) {
      console.log('CreateSplitBill: submit error', err);
      navigate.navigate('ErrorScreen', {
        errorMessage: err?.message || t('errormessages.genericError'),
      });
    } finally {
      isSubmittingRef.current = false;
      setIsLoading(false);
    }
  }, [
    canContinue,
    buildRecipients,
    memo,
    isSend,
    globalContactsInformation,
    contactsPrivateKey,
    masterInfoObject,
    getServerTime,
    navigate,
    t,
    isUSD,
    total,
    paymentCurrency,
  ]);

  // ── Render ─────────────────────────────────────────────────────────────────
  const amountPill = value => (
    <View style={[styles.amountPill, { backgroundColor: tokens.ground }]}>
      <ThemeText
        variant="body"
        CustomNumberOfLines={1}
        styles={[styles.amountText, value <= 0 && { color: tokens.muted }]}
        content={formatShare(value)}
      />
    </View>
  );

  const totalTitle = t('constants.total');
  const totalRow = (
    <ListCard style={styles.row}>
      <ListRow
        minHeight={64}
        paddingVertical={4}
        title={totalTitle}
        onPress={() => openAmountEditor(TOTAL_KEY, totalTitle)}
        trailing={amountPill(total)}
      />
    </ListCard>
  );

  const participantRows = selectedContacts.map((contact, index) => {
    const uniqueName = contact.uniqueName || '';
    const contactName =
      contact.name || uniqueName || t('contacts.splitBill.noName') || '';
    const shareTitle = t('contacts.splitBill.personShare', {
      name: contactName,
    });
    return (
      <ListCard key={contact.uuid} style={styles.row}>
        <ListRow
          minHeight={64}
          paddingVertical={4}
          onPress={() => openAmountEditor(contact.uuid, shareTitle)}
          accessibilityLabel={shareTitle}
          lead={
            <ContactAvatarDisc
              name={contactName}
              seed={contact.uuid}
              address={contact.receiveAddress}
              uri={cache[contact.uuid]?.localUri}
              updated={cache[contact.uuid]?.updated}
              size={40}
            />
          }
          title={contactName}
          sub={uniqueName ? `@${uniqueName}` : undefined}
          titleLines={1}
          subLines={1}
          trailing={amountPill(shares[index] || 0)}
        />
      </ListCard>
    );
  });

  const normalizedDisplayCurrency = normalizeDisplayCurrency(displayCurrency);
  const isSats =
    normalizedDisplayCurrency === SATS_DISPLAY_CURRENCY ||
    primaryDisplay?.denomination === 'sats';
  const keyboardStyle = {
    paddingBottom:
      step === 'note' && isNoteFocused
        ? CONTENT_KEYBOARD_OFFSET
        : bottomPadding,
  };

  return (
    <CustomKeyboardAvoidingView
      useStandardWidth={true}
      globalThemeViewStyles={keyboardStyle}
    >
      <View style={[styles.container, { width: contentWidth }]}>
        <TopBar
          sideWidth={TOPBAR_SIDE.pill}
          fade
          title={t('contacts.splitBill.createBillTitle')}
          onBack={step === 'note' ? goToAmount : backToPeople}
          shouldDismissKeyboard={step === 'note'}
          right={
            // USD splits are always typed in dollars; BTC can be typed in
            // any display currency and is converted to sats.
            !isUSD && step === 'amount' ? (
              <BudgetCurrencyButton
                label={isSats ? 'SAT' : normalizedDisplayCurrency}
                onPress={openDisplayCurrencyPicker}
                disabled={isLoadingRate}
                accessibilityLabel={t(
                  'settings.nwc.createNWCAmount.changeCurrency',
                )}
              />
            ) : null
          }
        />
        <View style={styles.steps}>
          <AnimatedStep active={step === 'amount'} direction={direction}>
            <View style={styles.step}>
              <CustomScrollView
                style={styles.scroll}
                contentContainerStyle={styles.scrollContent}
              >
                {totalRow}
                <View
                  style={[
                    styles.separator,
                    { backgroundColor: tokens.divider },
                  ]}
                />
                {participantRows}
              </CustomScrollView>

              <BottomActions>
                <PaymentMethod
                  determinePaymentMethod={paymentCurrency}
                  handleSelectPaymentMethod={openPaymentCurrencyPicker}
                  bitcoinBalance={bitcoinBalance}
                  dollarBalanceToken={dollarBalanceToken}
                  masterInfoObject={masterInfoObject}
                  fiatStats={fiatStats}
                  t={t}
                  isSend={isSend}
                  locked={!!preSelectedPaymentMethod}
                  containerStyles={styles.method}
                />
                <CustomButton
                  size="regular"
                  buttonStyles={{
                    marginTop: CONTENT_KEYBOARD_OFFSET,
                    opacity: canContinue ? 1 : HIDDEN_OPACITY,
                  }}
                  actionFunction={goToNote}
                  textContent={t('constants.next')}
                />
              </BottomActions>
            </View>
          </AnimatedStep>

          <AnimatedStep
            active={step === 'note'}
            direction={direction}
            exitsBack
          >
            <View style={styles.step}>
              <CustomScrollView
                style={styles.scroll}
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={styles.noteContent}
              >
                <View style={styles.headline}>
                  <ThemeText
                    styles={styles.headlineText}
                    content={
                      isSend ? t('constants.pay') : t('constants.request')
                    }
                  />
                  <SplitAvatars contacts={recipientsForNames} size={32} />
                  <ThemeText
                    styles={[styles.headlineText, styles.headlineName]}
                    content={namesText}
                  />
                </View>
                <View style={styles.noteRow}>
                  <ThemeText
                    styles={styles.noteText}
                    content={formatShare(total)}
                  />
                  <ThemeText
                    styles={[styles.noteText, { color: tokens.muted }]}
                    content={t('contacts.sendAndRequestPage.noteFor')}
                  />
                  <TextInput
                    ref={noteInputRef}
                    multiline
                    maxLength={100}
                    value={memo}
                    onChangeText={setMemo}
                    onFocus={() => setIsNoteFocused(true)}
                    onBlur={() => setIsNoteFocused(false)}
                    placeholder={t(
                      'contacts.sendAndRequestPage.notePlaceholder',
                    )}
                    placeholderTextColor={tokens.muted}
                    selectionColor={tokens.accent}
                    style={[styles.noteInput, { color: tokens.ink }]}
                  />
                </View>
              </CustomScrollView>

              <BottomActions>
                <View style={styles.noteBar}>
                  <View style={styles.emojiBar}>
                    <EmojiQuickBar
                      description={memo}
                      onEmojiSelect={setMemo}
                      maxLength={100}
                      removeMargin
                      pill
                    />
                  </View>
                  <CustomButton
                    size="fit"
                    tone="primary"
                    useLoading={isLoading}
                    actionFunction={handleConfirm}
                    textContent={
                      isSend ? t('constants.review') : t('constants.request')
                    }
                  />
                </View>
              </BottomActions>
            </View>
          </AnimatedStep>
        </View>
      </View>
    </CustomKeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, ...CENTER },
  steps: { flex: 1 },
  step: { flex: 1 },
  scroll: { flex: 1, minHeight: 0 },
  scrollContent: { paddingTop: FADE_TOP, paddingBottom: FADE },
  row: { marginBottom: 8 },
  separator: {
    height: 1,
    marginHorizontal: 24,
    marginTop: 8,
    marginBottom: 16,
  },
  amountText: {
    ...TYPE.body,
    includeFontPadding: false,
    fontVariant: ['tabular-nums'],
    flexShrink: 1,
  },
  amountPill: {
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // method: { marginBottom: CONTENT_KEYBOARD_OFFSET },
  noteContent: {
    flexGrow: 1,
    paddingTop: FADE_TOP,
    paddingBottom: FADE,
  },
  headline: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
  },
  headlineText: {
    fontFamily: FONT.Title_Medium,
    fontSize: 28,
    lineHeight: 36,
    includeFontPadding: false,
  },
  headlineName: { flexShrink: 1 },
  noteRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    marginTop: 4,
  },
  noteText: {
    fontSize: 28,
    lineHeight: 36,
    includeFontPadding: false,
  },
  noteInput: {
    flex: 1,
    minWidth: 0,
    padding: 0,
    margin: 0,
    fontFamily: FONT.Title_Regular,
    fontSize: 28,
    lineHeight: 36,
    includeFontPadding: false,
    textAlignVertical: 'top',
  },
  noteSummary: { ...TYPE.body, marginTop: 16 },
  noteBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: CONTENT_KEYBOARD_OFFSET,
  },
  emojiBar: { flex: 1, minWidth: 0, borderRadius: 25 },
});
