import { StyleSheet } from 'react-native';
import CircularProgress from './circularProgress';
import { useNodeContext } from '../../../../../context-store/nodeContext';
import { displayDenominationWithDust } from '../../../../functions/displayCorrectDenomination';
import { DustText } from '../../../../functions/CustomElements/redesign/DustChevron';
import { useGlobalContextProvider } from '../../../../../context-store/context';
import { useTranslation } from 'react-i18next';
import GetThemeColors from '../../../../hooks/themeColors';
import ListRow from '../../../../functions/CustomElements/redesign/ListRow';
import formatDate from '../../../../functions/formatDate';

/**
 * Pool card for the management list.
 * Active: shows progress + amount raised on the right
 * Closed: shows "Closed [date]" instead of amount
 */
export default function PoolCard({ pool, onPress }) {
  const { fiatStats } = useNodeContext();
  const { masterInfoObject } = useGlobalContextProvider();
  const { t } = useTranslation();
  const { tokens } = GetThemeColors();

  const isActive = !pool.closedAt;

  const amount = displayDenominationWithDust({
    amount: pool.currentAmount,
    masterInfoObject,
    fiatStats,
  });

  const closedDate = pool.closedAt ? formatDate(pool.closedAt, 'date') : '';

  return (
    <ListRow
      onPress={onPress}
      lead={
        <CircularProgress
          current={pool.currentAmount}
          goal={pool.goalAmount}
          size={48}
          strokeWidth={3}
          showPercentage={true}
          showConfirmed={pool.currentAmount >= pool.goalAmount}
          trackColor={tokens.divider}
        />
      }
      title={pool.poolTitle}
      sub={
        isActive
          ? t('wallet.pools.payment', {
              count: pool.contributorCount || 0,
            })
          : `${t('wallet.pools.closed')}${closedDate}`
      }
      trailing={
        isActive && (
          <DustText
            styles={styles.amountText}
            text={amount.text}
            isDust={amount.isDust}
          />
        )
      }
    />
  );
}

const styles = StyleSheet.create({
  amountText: {
    includeFontPadding: false,
  },
});
