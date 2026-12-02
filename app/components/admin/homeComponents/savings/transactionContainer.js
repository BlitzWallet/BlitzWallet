import { StyleSheet } from 'react-native';
import { formatTxDate, fromMicros, microsToDollars } from './utils';
import { useGlobalContextProvider } from '../../../../../context-store/context';
import { useNodeContext } from '../../../../../context-store/nodeContext';
import displayCorrectDenomination from '../../../../functions/displayCorrectDenomination';
import formatDollarBalance, {
  isDollarDust,
} from '../../../../functions/dollarBalance';
import { DustText } from '../../../../functions/CustomElements/redesign/DustChevron';
import ListRow from '../../../../functions/CustomElements/redesign/ListRow';
import Disc from '../../../../functions/CustomElements/redesign/Disc';
import { TYPE } from '../../../../constants';

const ICON_BY_TYPE = {
  interest: 'Sparkles',
  deposit: 'ArrowDown',
  withdrawal: 'ArrowUp',
  bitcoinWithdrawal: 'ArrowUp',
};

export default function SavingsTransactionComponenet({ item }) {
  const { masterInfoObject } = useGlobalContextProvider();
  const { fiatStats } = useNodeContext();
  const amount =
    fromMicros(item.amountMicros) *
    (item.type === 'bitcoinWithdrawal' ? -1 : 1);
  const isPositive = amount >= 0;

  const showSats =
    item.type === 'interest' || item.type === 'bitcoinWithdrawal';
  // Dollar rows use exact micros so sub-cent amounts read "‹ $0.01".
  const usd = Math.abs(microsToDollars(item.amountMicros));
  const amountText = showSats
    ? displayCorrectDenomination({
        amount: Math.abs(amount),
        masterInfoObject: {
          ...masterInfoObject,
          userBalanceDenomination: 'sats',
        },
        fiatStats,
      })
    : formatDollarBalance({ amount: usd, masterInfoObject, fiatStats });

  return (
    <ListRow
      lead={<Disc icon={ICON_BY_TYPE[item.type]} size={40} />}
      title={item.description}
      titleStyle={styles.title}
      sub={formatTxDate(item.createdAt)}
      subLines={1}
      minHeight={64}
      trailing={
        <DustText
          styles={[styles.activityAmount]}
          text={`${isPositive ? '+' : '−'}${amountText}`}
          amount={amountText}
          isDust={!showSats && isDollarDust(usd)}
        />
      }
    />
  );
}

const styles = StyleSheet.create({
  title: {
    ...TYPE.body,
  },
  activityAmount: {
    ...TYPE.body,
    fontVariant: ['tabular-nums'],
    includeFontPadding: false,
  },
});
