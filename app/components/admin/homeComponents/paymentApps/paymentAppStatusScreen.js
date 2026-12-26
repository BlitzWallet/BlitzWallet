import { useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useNavigation, useRoute } from '@react-navigation/native';
import { useTranslation } from 'react-i18next';
import {
  GlobalThemeView,
  ThemeText,
} from '../../../../functions/CustomElements';
import CustomButton from '../../../../functions/CustomElements/button';
import CustomScrollView from '../../../../functions/CustomElements/scrollView';
import AmountHero from '../../../../functions/CustomElements/redesign/AmountHero';
import BottomActions from '../../../../functions/CustomElements/redesign/BottomActions';
import EmptyState from '../../../../functions/CustomElements/redesign/EmptyState';
import IconButton from '../../../../functions/CustomElements/redesign/IconButton';
import Note from '../../../../functions/CustomElements/redesign/Note';
import ProgressBar from '../../../../functions/CustomElements/redesign/ProgressBar';
import ResultAnimation from '../../../../functions/CustomElements/redesign/ResultAnimation';
import TextButton from '../../../../functions/CustomElements/redesign/TextButton';
import TopBar from '../../../../functions/CustomElements/redesign/TopBar';
import { FADE } from '../../../../functions/CustomElements/redesign/BottomFade';
import { FADE_TOP } from '../../../../functions/CustomElements/redesign/TopFade';
import useContentWidth from '../../../../functions/CustomElements/redesign/useContentWidth';
import { AMOUNT_HERO_SIZE, CENTER, TYPE } from '../../../../constants';
import { useTheme } from '../../../../../context-store/theme';
import { useNodeContext } from '../../../../../context-store/nodeContext';
import { useGlobalContextProvider } from '../../../../../context-store/context';
import { formatFiat } from '../../../../functions/displayAmount';
import formatDate from '../../../../functions/formatDate';
import openWebBrowser from '../../../../functions/openWebBrowser';
import {
  retry,
  takeBack,
  usePeerOperations,
} from '../../../../functions/peer/peerEngine';
import { platformName } from '../../../../functions/peer/constants';
import {
  describeOperation,
  describeProgress,
  errorKey,
  etaText,
  operationName,
} from '../../../../functions/peer/peerText';
import StatusMark from '../../../../screens/inAccount/confirmTx/StatusMark';
import PayoutTimeline from './payoutTimeline';
import PlatformLogo, { PayeeAvatar } from './platformLogo';

// Where a payment-app payment stands, right after sending and later from
// history. Everything shown follows the saved operation and Peer's order;
// the rest is in paymentDetailsSheet.
export default function PaymentAppStatusScreen() {
  const navigate = useNavigation();
  const { id } = useRoute().params;
  const { t } = useTranslation();
  const { tokens } = useTheme();
  const contentWidth = useContentWidth();
  const { masterInfoObject } = useGlobalContextProvider();
  const { fiatStats } = useNodeContext();
  const { operations, loaded } = usePeerOperations();
  const [busy, setBusy] = useState(false);
  const acting = useRef(false);
  const op = operations.find(item => item.id === id);

  if (!op)
    return (
      <GlobalThemeView useStandardWidth>
        <TopBar title={t('paymentApps.payment')} />
        <View style={styles.empty}>
          {loaded && (
            <EmptyState icon="CircleAlert" title={t('paymentApps.missing')} />
          )}
        </View>
      </GlobalThemeView>
    );

  const ctx = { masterInfoObject, fiatStats };
  const view = describeOperation(op);
  const progress = describeProgress(op);
  const app = op.platform ? platformName(op.platform) : '';
  const name = operationName(op) || app;
  const usd = micros => formatFiat(Number(micros) / 1e6, 'USD', ctx);
  // An order counts the USDC sold, which includes the speed fee. Show it as the
  // amount the user typed.
  const paid = micros =>
    usd(
      op.payAmount
        ? (Number(micros) * Number(op.payAmount)) / Number(op.amount)
        : micros,
    );
  const returned = op.order?.returnedAmount;
  const textValues = {
    app,
    name,
    returned: usd(returned || '0'),
    delivered: paid(op.order?.filledAmount || '0'),
  };

  const act = async fn => {
    if (acting.current) return;
    acting.current = true;
    setBusy(true);
    try {
      await fn();
    } catch (err) {
      navigate.navigate('ErrorScreen', { errorMessage: t(errorKey(err)) });
    } finally {
      acting.current = false;
      setBusy(false);
    }
  };
  const confirmTakeBack = () =>
    navigate.navigate('ConfirmActionPage', {
      confirmMessage: t('paymentApps.takeBackConfirm'),
      confirmFunction: () =>
        act(() =>
          takeBack(op.id, masterInfoObject.bitcoinOnlyMode ? 'BTC' : undefined),
        ),
    });

  const again = progress?.labelKey === 'paymentApps.progress.again';
  const waiting =
    again || progress?.labelKey === 'paymentApps.progress.waiting';
  // The estimate is for the first payout: it says nothing about later ones.
  const timing =
    waiting &&
    !(progress.fraction > 0) &&
    (progress.slow
      ? t('paymentApps.progress.slow')
      : etaText(op.etaSeconds, t, 'paymentApps.progress.usual'));

  const clock = ms => {
    if (!ms) return null;
    const today = new Date(ms).toDateString() === new Date().toDateString();
    return formatDate(ms, today ? 'time' : 'date');
  };
  const buyer = op.order?.fills?.find(f => f.status === 'SIGNALED');
  const fills = progress?.mode === 'fill';
  // [stage, when it was done]
  const milestones = [
    ['converted', op.fundedAt],
    ['ready', op.liveAt],
    // Paid in parts there is no single start, so that stage is left out.
    ...(fills ? [] : [['started', buyer?.signaledAt * 1000]]),
    ['paid'],
  ];
  const current = fills ? milestones.length : progress?.step;
  const stages = milestones.map(([key, doneAt], index) => {
    if (index + 1 !== current)
      return {
        key,
        state: index + 1 < current ? 'done' : 'todo',
        title: t(`paymentApps.stages.${key}`, textValues),
        time: index + 1 < current ? clock(doneAt) : null,
      };
    const paidSoFar =
      fills &&
      t('paymentApps.progress.filled', {
        paid: paid(op.order.filledAmount || '0'),
        total: paid(op.order.totalAmount || '0'),
      });
    return {
      key,
      state: 'active',
      title: t(again ? 'paymentApps.progress.waiting' : progress.labelKey),
      sub: progress.canClose
        ? again
          ? t(progress.labelKey)
          : timing || paidSoFar
        : t('paymentApps.states.startingSub'),
      extra: fills && (
        <ProgressBar
          value={progress.fraction}
          height={10}
          style={styles.filled}
        />
      ),
    };
  });

  const amount = !!op.amount && (
    <View style={styles.amount}>
      <AmountHero
        amount={usd(op.payAmount ?? op.amount)}
        formatAmount={false}
        amountSize={AMOUNT_HERO_SIZE.primary}
        mutedValue={view.kind === 'error'}
        fill
      />
    </View>
  );
  const payee = !!op.label && (
    <View style={styles.who}>
      <PayeeAvatar
        label={op.label}
        platform={op.platform}
        size={32}
        ringColor={tokens.ground}
      />
      <ThemeText
        styles={styles.name}
        CustomNumberOfLines={1}
        CustomEllipsizeMode="middle"
        content={op.label}
      />
    </View>
  );

  const primaryButton = view.canRetry ? (
    <CustomButton
      size="regular"
      textContent={t('constants.tryAgain')}
      useLoading={busy}
      actionFunction={() => act(() => retry(op.id))}
    />
  ) : op.phase === 'checkout' ? (
    <CustomButton
      size="regular"
      textContent={t('paymentApps.continueTo', { app })}
      actionFunction={() => openWebBrowser({ navigate, link: op.checkoutUrl })}
    />
  ) : (
    <CustomButton
      size="regular"
      textContent={t('constants.done')}
      actionFunction={() => navigate.popToTop()}
    />
  );

  return (
    <GlobalThemeView useStandardWidth={false}>
      <View style={[styles.container, { width: contentWidth }]}>
        <TopBar
          fade
          title={t('paymentApps.payment')}
          right={
            <IconButton
              icon="Info"
              label="constants.details"
              onPress={() =>
                navigate.navigate('CustomHalfModal', {
                  wantedContent: 'paymentAppDetails',
                  id: op.id,
                  sliderHight: 0.5,
                })
              }
            />
          }
        />
        <CustomScrollView
          style={styles.fill}
          contentContainerStyle={[
            styles.content,
            !!progress && styles.progress,
          ]}
        >
          {progress ? (
            <>
              <View style={styles.logo}>
                <PlatformLogo platform={op.platform} size={72} />
              </View>
              {amount}
              {!!op.label && (
                <ThemeText
                  styles={[styles.name, styles.username]}
                  CustomNumberOfLines={1}
                  CustomEllipsizeMode="middle"
                  content={op.label}
                />
              )}
              <PayoutTimeline stages={stages} style={styles.timeline} />
            </>
          ) : (
            <>
              <View style={styles.mark}>
                {view.kind === 'success' || view.kind === 'error' ? (
                  <ResultAnimation key={view.kind} type={view.kind} />
                ) : (
                  <StatusMark kind={view.kind} size={72} />
                )}
              </View>
              <ThemeText
                styles={styles.title}
                content={t(view.titleKey, textValues)}
              />
              {amount}
              {payee}
              <ThemeText
                styles={[styles.body, { color: tokens.muted }]}
                content={view.bodyText || t(view.bodyKey, textValues)}
              />
            </>
          )}
          {!!view.noteKey && (
            <View style={styles.warning}>
              <Note tone="warn" text={t(view.noteKey, textValues)} />
            </View>
          )}
        </CustomScrollView>
        {(!progress || view.canTakeBack) && (
          <BottomActions>
            {!progress && primaryButton}
            {view.canTakeBack && (
              <TextButton
                align="center"
                text={t('paymentApps.takeBack')}
                disabled={busy}
                onPress={confirmTakeBack}
              />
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
  content: { flexGrow: 1, paddingTop: FADE_TOP, paddingBottom: FADE },
  // Fixed, not centred: the header must not move as the stages change height.
  progress: { paddingTop: FADE_TOP + 48 },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  mark: {
    minHeight: 125,
    marginTop: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { ...TYPE.section, textAlign: 'center', includeFontPadding: false },
  amount: { marginTop: 8 },
  who: {
    marginTop: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 14,
  },
  name: { ...TYPE.rowTitle, flexShrink: 1, includeFontPadding: false },
  body: { ...TYPE.body, marginTop: 14, textAlign: 'center' },
  warning: { marginTop: 16 },
  logo: { marginTop: 8, marginBottom: 8, alignItems: 'center' },
  username: { marginTop: 8, textAlign: 'center' },
  timeline: { marginTop: 32 },
  filled: { marginTop: 12 },
});
