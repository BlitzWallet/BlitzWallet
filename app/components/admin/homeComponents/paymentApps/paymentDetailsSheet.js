import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { ThemeText } from '../../../../functions/CustomElements';
import CustomScrollView from '../../../../functions/CustomElements/scrollView';
import KeyValueRow from '../../../../functions/CustomElements/redesign/KeyValueRow';
import ListCard from '../../../../functions/CustomElements/redesign/ListCard';
import ListRow from '../../../../functions/CustomElements/redesign/ListRow';
import SheetHeader from '../../../../functions/CustomElements/redesign/SheetHeader';
import { useNodeContext } from '../../../../../context-store/nodeContext';
import { useGlobalContextProvider } from '../../../../../context-store/context';
import { formatFiat, formatSats } from '../../../../functions/displayAmount';
import formatDate from '../../../../functions/formatDate';
import { usePeerOperation } from '../../../../functions/peer/peerEngine';
import { platformName } from '../../../../functions/peer/constants';
import {
  describeFill,
  describeProgress,
  receivedFiat,
} from '../../../../functions/peer/peerText';
import { APPROXIMATE_SYMBOL, TYPE } from '../../../../constants';

// Everything about a payment that the status screen leaves out.
export default function PaymentDetailsSheet({ id, setContentHeight }) {
  const { t } = useTranslation();
  const { masterInfoObject } = useGlobalContextProvider();
  const { fiatStats } = useNodeContext();
  const op = usePeerOperation(id);
  if (!op) return null;

  const ctx = { masterInfoObject, fiatStats };
  const usd = micros => formatFiat(Number(micros) / 1e6, 'USD', ctx);
  const returned = op.order?.returnedAmount;
  const received = op.phase === 'delivered' ? receivedFiat(op) : null;
  // The estimate is for the whole amount: wrong once any of it came back.
  const estimated =
    !!describeProgress(op) ||
    (op.phase === 'delivered' && !(Number(returned) > 0));
  const payout = received || (estimated && op.expectedReceive);
  const rows = [
    op.platform && [platformName(op.platform), op.label || '—'],
    payout && [
      t(op.kind === 'cashout' ? 'paymentApps.youGet' : 'paymentApps.theyGet'),
      `${received ? '' : APPROXIMATE_SYMBOL}${formatFiat(
        payout.amount,
        payout.currency,
        ctx,
        { floor: true },
      )}`,
    ],
    Number(returned) > 0 && [t('paymentApps.returned'), usd(returned)],
    op.total && [
      t('constants.total'),
      op.total.method === 'BTC'
        ? formatSats(Number(op.total.amount), ctx, { as: 'sats' })
        : usd(op.total.amount),
    ],
    // A recovered payment only knows when it was found, not when it was sent.
    !op.recovered && [
      t('transactionLabelText.date'),
      formatDate(new Date(op.createdAt), 'dateTime'),
    ],
  ].filter(Boolean);
  // What support needs to find the payment; no seed, key or handle.
  const references = [
    [t('paymentApps.reference'), op.id],
    op.depositId && [t('paymentApps.orderId'), op.depositId],
    op.steps.createDeposit?.transactionHash && [
      t('paymentApps.transaction'),
      op.steps.createDeposit.transactionHash,
    ],
  ].filter(Boolean);
  const payouts = (op.order?.fills || []).map((fill, index) => {
    const amount = fill.fiatPaid ?? fill.fiatOwed;
    const currency =
      fill.fiatPaid != null
        ? fill.paidCurrency ?? fill.currency
        : fill.currency;
    const time = fill.fulfilledAt ?? fill.signaledAt;
    const status = describeFill(fill);
    return {
      key: fill.intentHash || index,
      title:
        amount != null && currency
          ? formatFiat(amount, currency, ctx)
          : usd(fill.amount || '0'),
      sub: time ? formatDate(new Date(time * 1000), 'dateTime') : null,
      status: status && t(status),
    };
  });

  return (
    <CustomScrollView
      style={styles.fill}
      contentContainerStyle={styles.content}
      // 49 = sheet grabber (15) + bottom padding (34).
      onContentSizeChange={(_, height) =>
        setContentHeight(Math.round(height) + 49)
      }
    >
      <SheetHeader first title={t('constants.details')} />
      <ListCard>
        {rows.map(([label, value]) => (
          <KeyValueRow key={label} label={label} value={value} mono={false} />
        ))}
        {references.map(([label, value]) => (
          <KeyValueRow
            key={label}
            label={label}
            value={value}
            copyValue={value}
            truncate="middle"
          />
        ))}
      </ListCard>
      {!!payouts.length && (
        <View style={styles.payouts}>
          <ThemeText
            styles={styles.heading}
            content={t('paymentApps.payouts.title')}
          />
          <ListCard>
            {payouts.map(({ key, title, sub, status }) => (
              <ListRow
                key={key}
                title={title}
                sub={sub}
                trailing={status ? 'value' : undefined}
                value={status}
              />
            ))}
          </ListCard>
        </View>
      )}
    </CustomScrollView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { paddingBottom: 20 },
  payouts: { marginTop: 20 },
  heading: { ...TYPE.rowTitle, marginBottom: 8, includeFontPadding: false },
});
