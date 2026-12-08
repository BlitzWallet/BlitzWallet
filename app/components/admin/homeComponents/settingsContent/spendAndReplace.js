import { StyleSheet, View, useWindowDimensions } from 'react-native';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import CustomScrollView from '../../../../functions/CustomElements/scrollView';
import {
  GlobalThemeView,
  ThemeText,
} from '../../../../functions/CustomElements';
import {
  MAX_WEB_CONTENT_WIDTH,
  SPEND_AND_REPLACE_STORAGE_KEY,
  TYPE,
} from '../../../../constants';
import { useGlobalContextProvider } from '../../../../../context-store/context';
import { useNodeContext } from '../../../../../context-store/nodeContext';
import { useUserBalanceContext } from '../../../../../context-store/userBalanceContext';
import { useGlobalThemeContext } from '../../../../../context-store/theme';
import { formatUsd } from '../../../../functions/displayAmount';
import { getAssetBalanceText } from '../homeLightning/balanceCard';
import TopBar from '../../../../functions/CustomElements/redesign/TopBar';
import ListCard from '../../../../functions/CustomElements/redesign/ListCard';
import ListRow from '../../../../functions/CustomElements/redesign/ListRow';
import { FADE_TOP } from '../../../../functions/CustomElements/redesign/TopFade';
import { useGlobalInsets } from '../../../../../context-store/insetsProvider';

export default function SpendAndReplace() {
  const { t } = useTranslation();
  const { masterInfoObject, toggleMasterInfoObject } =
    useGlobalContextProvider();
  const { fiatStats } = useNodeContext();
  const { dollarBalanceToken } = useUserBalanceContext();
  const { tokens } = useGlobalThemeContext();
  const { bottomPadding } = useGlobalInsets();
  const { width } = useWindowDimensions();
  const contentWidth = Math.min(width, MAX_WEB_CONTENT_WIDTH) - 40;

  const isEnabled =
    masterInfoObject[SPEND_AND_REPLACE_STORAGE_KEY]?.isEnabled ?? false;

  const handleToggle = useCallback(() => {
    toggleMasterInfoObject({
      [SPEND_AND_REPLACE_STORAGE_KEY]: { isEnabled: !isEnabled },
    });
  }, [toggleMasterInfoObject, isEnabled]);

  const dollarBalance = getAssetBalanceText({
    isBitcoin: false,
    amount: dollarBalanceToken,
    masterInfoObject,
    fiatStats,
  });

  return (
    <GlobalThemeView edgeToEdge useStandardWidth={true}>
      <View style={[styles.content, { width: contentWidth }]}>
        <TopBar
          fade
          title={t('screens.inAccount.settingsContent.spend and replace')}
        />
        <CustomScrollView
          style={styles.scroll}
          contentContainerStyle={[
            styles.scrollContent,
            { paddingBottom: bottomPadding },
          ]}
        >
          <ListCard style={styles.firstCard}>
            <ListRow
              title={t('screens.inAccount.settingsContent.spend and replace')}
              minHeight={60}
              titleStyle={styles.rowTitle}
              trailing="switch"
              value={isEnabled}
              onPress={handleToggle}
            />
          </ListCard>

          <View
            style={[styles.balanceCard, { backgroundColor: tokens.surface }]}
          >
            <ThemeText
              content={t(
                'screens.inAccount.sendAndReplace.userDollarAmountLabel',
              )}
              styles={[styles.balanceLabel, { color: tokens.muted }]}
            />
            <ThemeText
              content={dollarBalance}
              styles={[styles.balanceValue, { color: tokens.ink }]}
            />
            <View
              style={[styles.divider, { backgroundColor: tokens.divider }]}
            />
            <ThemeText
              content={t('screens.inAccount.sendAndReplace.explainer', {
                minAmount: formatUsd(1, { masterInfoObject }),
              })}
              styles={[styles.explainer, { color: tokens.muted }]}
            />
          </View>
        </CustomScrollView>
      </View>
    </GlobalThemeView>
  );
}

const styles = StyleSheet.create({
  content: { alignSelf: 'center', flex: 1 },
  scroll: { flex: 1 },
  scrollContent: { paddingTop: FADE_TOP },
  firstCard: { marginTop: 0 },
  rowTitle: { ...TYPE.body },
  balanceCard: {
    marginTop: 12,
    borderRadius: 20,
    padding: 16,
  },
  balanceLabel: {
    ...TYPE.hint,
    includeFontPadding: false,
  },
  balanceValue: {
    ...TYPE.title,
    fontVariant: ['tabular-nums'],
    includeFontPadding: false,
    marginTop: 2,
    marginBottom: 14,
  },
  divider: { height: 1 },
  explainer: {
    ...TYPE.hint,
    includeFontPadding: false,
    marginTop: 14,
  },
});
