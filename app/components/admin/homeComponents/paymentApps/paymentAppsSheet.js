import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useTranslation } from 'react-i18next';
import {
  KeyboardController,
  useKeyboardState,
} from 'react-native-keyboard-controller';
import CustomButton from '../../../../functions/CustomElements/button';
import CustomScrollView from '../../../../functions/CustomElements/scrollView';
import { ThemeText } from '../../../../functions/CustomElements';
import AnimatedStep, {
  growThenStep,
  useStepSheetHeight,
} from '../../../../functions/CustomElements/redesign/AnimatedStep';
import ConsentRow from '../../../../functions/CustomElements/redesign/ConsentRow';
import {
  ASSET_ICON_DENSE,
  assetDividerInset,
} from '../../../../functions/CustomElements/redesign/CurrencyIcon';
import EmptyState from '../../../../functions/CustomElements/redesign/EmptyState';
import IconButton from '../../../../functions/CustomElements/redesign/IconButton';
import ListCard from '../../../../functions/CustomElements/redesign/ListCard';
import ListRow from '../../../../functions/CustomElements/redesign/ListRow';
import SheetHeader from '../../../../functions/CustomElements/redesign/SheetHeader';
import Spinner from '../../../../functions/CustomElements/redesign/Spinner';
import UserInput from '../../../../functions/CustomElements/redesign/UserInput';
import useHandleBackPressNew from '../../../../hooks/useHandleBackPressNew';
import { useTheme } from '../../../../../context-store/theme';
import { useAppStatus } from '../../../../../context-store/appStatus';
import { useKeysContext } from '../../../../../context-store/keys';
import {
  BUY_PLATFORMS,
  PAYMENT_APPS_ENABLED,
  platformName,
} from '../../../../functions/peer/constants';
import { getCurrencySymbol } from '../../../../functions/displayCurrency';
import {
  currencyName,
  getPlatformsByVolume,
  isHandleChecked,
  parseHandle,
  registerPayee,
} from '../../../../functions/peer/peerClient';
import { errorKey } from '../../../../functions/peer/peerText';
import CurrencyCoin from '../currencyPicker/currencyCoin';
import PlatformLogo from './platformLogo';
import { SIZES } from '../../../../constants';

// Grab area and bottom padding around the content.
const SHEET_CHROME = 54;
// Lets the sheet finish sliding in before the SDK is parsed.
const LOAD_DELAY_MS = 250;

const STEPS = ['list', 'currency', 'recipient'];
// Content heights until a step has been measured.
const estimateHeight = (step, platform) =>
  step === 'list'
    ? 760
    : step === 'currency'
    ? 180 + platform.currencies.length * 65
    : 420;
const heightKey = (step, platform) =>
  step === 'list' ? step : `${step}:${platform.platform}`;

// "Send to a payment app" (mode send: list, payout currency when the app has
// more than one, then who to pay) and "Add from a payment app" (mode buy: list
// only).
export default function PaymentAppsSheet({
  mode = 'send',
  preSelectedPaymentMethod,
  setContentHeight,
  handleBackPressFunction,
}) {
  const navigate = useNavigation();
  const { t } = useTranslation();
  const { screenDimensions } = useAppStatus();
  const { contactsPrivateKey, publicKey } = useKeysContext();
  const [platforms, setPlatforms] = useState(null);
  const [failed, setFailed] = useState(false);
  const [picked, setPicked] = useState(null);
  const [currency, setCurrency] = useState(null);
  const [step, setStep] = useState('list');
  const [direction, setDirection] = useState(1);

  const [heights, setHeights] = useState({});
  const heightFor = (name, platform) =>
    Math.min(
      (heights[heightKey(name, platform)] || estimateHeight(name, platform)) +
        SHEET_CHROME,
      screenDimensions.height * 0.85,
    );
  const measure = (name, platform) => (_, height) =>
    setHeights(prev => ({ ...prev, [heightKey(name, platform)]: height }));
  useStepSheetHeight(setContentHeight, heightFor(step, picked));

  // The direction lands one render before the step changes, so the outgoing
  // step exits the right way.
  const goTo = (next, platform = picked) => {
    setDirection(STEPS.indexOf(next) > STEPS.indexOf(step) ? 1 : -1);
    growThenStep(
      setContentHeight,
      heightFor(step, picked),
      heightFor(next, platform),
      () => setTimeout(() => setStep(next), 0),
    );
  };

  const load = useCallback(() => {
    setFailed(false);
    return setTimeout(async () => {
      try {
        setPlatforms(
          await getPlatformsByVolume({ contactsPrivateKey, publicKey }),
        );
      } catch {
        setFailed(true);
      }
    }, LOAD_DELAY_MS);
  }, [contactsPrivateKey, publicKey]);
  useEffect(() => {
    const timer = load();
    return () => clearTimeout(timer);
  }, [load]);

  const listed =
    mode === 'buy'
      ? platforms?.filter(p => BUY_PLATFORMS.includes(p.platform))
      : platforms;

  const open = (name, params) =>
    handleBackPressFunction(() => navigate.replace(name, params));

  const pick = platform => {
    if (mode === 'buy') {
      open('PaymentAppBuyScreen', { platform: platform.platform });
      return;
    }
    const { currencies } = platform;
    setPicked(platform);
    setCurrency(currencies[0]);
    goTo(currencies.length > 1 ? 'currency' : 'recipient', platform);
  };
  const pickCurrency = code => {
    setCurrency(code);
    goTo('recipient');
  };
  const goBack = () => {
    KeyboardController.dismiss();
    goTo(
      step === 'recipient' && picked.currencies.length > 1
        ? 'currency'
        : 'list',
    );
  };
  useHandleBackPressNew(() => {
    if (step === 'list') return false;
    goBack();
    return true;
  });

  return (
    <View style={styles.container}>
      <AnimatedStep active={step === 'list'} direction={direction}>
        <CustomScrollView
          style={styles.fill}
          contentContainerStyle={styles.list}
          onContentSizeChange={platforms ? measure('list') : undefined}
        >
          <SheetHeader
            first
            title={t(`paymentApps.${mode}Title`)}
            sub={t(`paymentApps.${mode}Sub`)}
          />
          {mode === 'send' && !PAYMENT_APPS_ENABLED ? null : platforms ? (
            <ListCard>
              {listed.map(platform => (
                <ListRow
                  key={platform.platform}
                  lead={<PlatformLogo platform={platform.platform} />}
                  title={platformName(platform.platform)}
                  sub={
                    platform.currencies.length === 1
                      ? platform.currencies[0]
                      : t('paymentApps.currencyCount', {
                          count: platform.currencies.length,
                        })
                  }
                  showChevron
                  onPress={() => pick(platform)}
                />
              ))}
            </ListCard>
          ) : failed ? (
            <EmptyState
              icon="CircleAlert"
              title={t('paymentApps.errors.generic')}
              onRetry={load}
            />
          ) : (
            <View style={styles.loading}>
              <Spinner />
            </View>
          )}
        </CustomScrollView>
      </AnimatedStep>
      <AnimatedStep
        active={step === 'currency'}
        direction={direction}
        exitsBack={direction === -1}
      >
        {!!picked && (
          <PayoutCurrency
            platform={picked}
            onBack={goBack}
            onContentSizeChange={measure('currency', picked)}
            onPick={pickCurrency}
          />
        )}
      </AnimatedStep>
      <AnimatedStep
        active={step === 'recipient'}
        direction={direction}
        exitsBack
      >
        {!!picked && (
          <Recipient
            key={picked.platform}
            platform={picked}
            currency={currency}
            onBack={goBack}
            onContentSizeChange={measure('recipient', picked)}
            onDone={params =>
              open('PaymentAppSendScreen', {
                ...params,
                preSelectedPaymentMethod,
              })
            }
          />
        )}
      </AnimatedStep>
    </View>
  );
}

function StepTop({ platform, onBack }) {
  return (
    <View style={styles.stepTop}>
      <IconButton
        icon="ArrowLeft"
        label="constants.back"
        tone="disc"
        onPress={onBack}
      />
      <PlatformLogo platform={platform} size={44} />
    </View>
  );
}

function PayoutCurrency({
  platform: { platform, currencies },
  onBack,
  onContentSizeChange,
  onPick,
}) {
  const { t } = useTranslation();
  const { tokens, mode } = useTheme();
  return (
    <CustomScrollView
      style={styles.fill}
      contentContainerStyle={styles.currencies}
      onContentSizeChange={onContentSizeChange}
    >
      <StepTop platform={platform} onBack={onBack} />
      <SheetHeader
        title={t('paymentApps.selectCurrency')}
        sub={t('paymentApps.selectCurrencySub')}
      />
      <ListCard dividerInset={assetDividerInset(ASSET_ICON_DENSE)}>
        {currencies.map(code => (
          <ListRow
            key={code}
            lead={
              <CurrencyCoin
                symbol={getCurrencySymbol(code)}
                backgroundColor={
                  mode === 'lightsOut' ? tokens.disc : tokens.surface
                }
                size={ASSET_ICON_DENSE}
              />
            }
            title={code}
            sub={currencyName(code)}
            showChevron
            onPress={() => onPick(code)}
          />
        ))}
      </ListCard>
    </CustomScrollView>
  );
}

function Recipient({
  platform: { platform, currencies },
  currency,
  onBack,
  onContentSizeChange,
  onDone,
}) {
  const { t } = useTranslation();
  const { tokens } = useTheme();
  const keyboardVisible = useKeyboardState(state => state.isVisible);
  const [input, setInput] = useState('');
  const [firstName, setFirstName] = useState('');
  const [isSelf, setIsSelf] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const app = platformName(platform);
  const parsed = parseHandle(platform, input, firstName);
  const checked = isHandleChecked(platform);
  const ready = !!parsed && (checked || confirmed);

  const edit = setter => text => {
    setter(text);
    setError(null);
    // A confirmation is for the exact handle it was given for.
    setConfirmed(false);
  };

  const next = async () => {
    if (checking) return;
    if (!parsed) {
      setError(t(`paymentApps.invalid.${handleKind(platform)}`, { app }));
      return;
    }
    if (!ready) {
      setError(t('paymentApps.confirmFirst'));
      return;
    }
    setChecking(true);
    try {
      // Rejects an unknown username before any money moves.
      await registerPayee({ platform, currency, payee: parsed.payee });
      if (!mounted.current) return;
      onDone({
        platform,
        currencies,
        currency,
        payee: parsed.payee,
        label: parsed.label,
        kind: isSelf ? 'cashout' : 'send',
      });
    } catch (err) {
      if (mounted.current) setError(t(errorKey(err), { app }));
    } finally {
      if (mounted.current) setChecking(false);
    }
  };

  return (
    <CustomScrollView
      style={styles.fill}
      contentContainerStyle={styles.recipient}
      onContentSizeChange={onContentSizeChange}
      keyboardShouldPersistTaps="handled"
    >
      <StepTop platform={platform} onBack={onBack} />
      <SheetHeader
        title={t(isSelf ? 'paymentApps.yourAccount' : 'paymentApps.whoTitle')}
        sub={t(
          `paymentApps.${isSelf ? 'ownHandle' : 'handle'}.${handleKind(
            platform,
          )}`,
          { app },
        )}
      />
      <UserInput
        value={input}
        onChangeText={edit(setInput)}
        placeholder={t(`paymentApps.placeholder.${handleKind(platform)}`, {
          app,
        })}
        keyboardType={
          ['zelle', 'upi'].includes(platform)
            ? 'email-address'
            : platform === 'alipay'
            ? 'number-pad'
            : undefined
        }
        focusRing
        onSubmitEditing={next}
      />
      {platform === 'alipay' && (
        <View style={styles.gap}>
          <UserInput
            value={firstName}
            onChangeText={edit(setFirstName)}
            placeholder={t('paymentApps.firstName')}
            focusRing
          />
        </View>
      )}
      {!!error && (
        <ThemeText
          styles={[styles.error, { color: tokens.danger }]}
          content={error}
        />
      )}
      <View style={styles.gap}>
        <ListCard>
          <ListRow
            title={t('paymentApps.ownAccount')}
            trailing="switch"
            value={isSelf}
            onPress={() => setIsSelf(prev => !prev)}
          />
        </ListCard>
      </View>
      {!checked && !!parsed && (
        <View style={styles.gap}>
          <ConsentRow
            checked={confirmed}
            onPress={() => {
              setConfirmed(prev => !prev);
              setError(null);
            }}
            text={t('paymentApps.unchecked', { app, handle: parsed.label })}
          />
        </View>
      )}
      <CustomButton
        size="regular"
        textContent={t('constants.next')}
        actionFunction={next}
        useLoading={checking}
        buttonStyles={[
          styles.next,
          keyboardVisible && styles.nextWithKeyboard,
          !ready && styles.dimmed,
        ]}
      />
    </CustomScrollView>
  );
}

const HANDLE_KINDS = {
  zelle: 'email',
  cashapp: 'cashtag',
  chime: 'chimesign',
  upi: 'upi',
  alipay: 'alipay',
  paypal: 'paypal',
};
const handleKind = platform => HANDLE_KINDS[platform] || 'username';

const styles = StyleSheet.create({
  container: { flex: 1 },
  fill: { flex: 1 },
  list: { paddingBottom: 20 },
  section: { marginBottom: 20 },
  loading: { paddingVertical: 60, alignItems: 'center' },
  currencies: { paddingTop: 10, paddingBottom: 20 },
  recipient: { paddingTop: 10, paddingBottom: 10 },
  stepTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  gap: { marginTop: 16 },
  error: { fontSize: SIZES.smedium, marginTop: 8 },
  next: { marginTop: 20 },
  nextWithKeyboard: { marginBottom: 10 },
  dimmed: { opacity: 0.5 },
});
