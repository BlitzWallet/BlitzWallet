import { StyleSheet, useWindowDimensions, View } from 'react-native';
import {
  GlobalThemeView,
  ThemeText,
} from '../../../../functions/CustomElements';
import {
  AMOUNT_HERO_SIZE,
  CENTER,
  MAX_WEB_CONTENT_WIDTH,
} from '../../../../constants';
import TopBar from '../../../../functions/CustomElements/redesign/TopBar';
import { useTranslation } from 'react-i18next';
import { useNodeContext } from '../../../../../context-store/nodeContext';
import { useGlobalContextProvider } from '../../../../../context-store/context';
import { useUserBalanceContext } from '../../../../../context-store/userBalanceContext';
import AmountHero from '../../../../functions/CustomElements/redesign/AmountHero';
import CustomScrollView from '../../../../functions/CustomElements/scrollView';
import { getAssetBalanceText } from './balanceCard';
import { isDollarDust } from '../../../../functions/dollarBalance';
import BalanceActions from './balanceActions';
import ActivityCard from './activityCard';
import { useGlobalInsets } from '../../../../../context-store/insetsProvider';
import { FADE_TOP } from '../../../../functions/CustomElements/redesign/TopFade';

export default function BalancePage(props) {
  const { asset } = props?.route?.params;
  const { fiatStats } = useNodeContext();
  const { masterInfoObject } = useGlobalContextProvider();
  const { t } = useTranslation();
  const isBitcoin = asset === 'bitcoin';
  const { bottomPadding } = useGlobalInsets();
  const { width } = useWindowDimensions();
  const contentWidth = Math.min(width, MAX_WEB_CONTENT_WIDTH) - 40;
  const { bitcoinBalance, dollarBalanceToken } = useUserBalanceContext();
  const balance = isBitcoin ? bitcoinBalance : dollarBalanceToken;
  // Under a cent reads $0.00: nothing to send.
  const isEmpty = isBitcoin ? !balance : balance < 0.01;

  return (
    <GlobalThemeView edgeToEdge useStandardWidth={true}>
      <View style={[styles.container, { width: contentWidth }]}>
        <TopBar
          fade
          title={t(`constants.${isBitcoin ? 'bitcoin' : 'dollars'}_upper`)}
        />
        <CustomScrollView
          contentContainerStyle={[
            styles.scrollContent,
            { paddingBottom: bottomPadding },
          ]}
        >
          <ThemeText
            content={t('constants.balance')}
            variant={'hint'}
            styles={styles.label}
          />
          <View style={styles.hero}>
            <AmountHero
              formatAmount={false}
              amount={getAssetBalanceText({
                isBitcoin,
                amount: balance,
                masterInfoObject,
                fiatStats,
                roundUpDust: true,
              })}
              isDust={!isBitcoin && isDollarDust(balance)}
              amountSize={AMOUNT_HERO_SIZE.primary}
              isHidden={masterInfoObject.userBalanceDenomination === 'hidden'}
            />
          </View>
          <View style={styles.buttons}>
            <BalanceActions
              receiveOnlyLabel={
                isEmpty
                  ? t(
                      `wallet.homeLightning.balancePage.${
                        isBitcoin ? 'receiveBitcoin' : 'receiveDollars'
                      }`,
                    )
                  : undefined
              }
              receiveRoute={'CustomHalfModal'}
              receiveParams={{ wantedContent: 'receiveAsset', asset }}
              swapParams={{ fromAsset: isBitcoin ? 'BTC' : 'USD' }}
              sendParams={{
                preSelectedPaymentMethod: isBitcoin ? 'BTC' : 'USD',
              }}
            />
          </View>
          <ActivityCard
            scrollPosition={isBitcoin ? 'sats' : 'usd'}
            emptyText={t(
              `wallet.homeLightning.balancePage.${
                isBitcoin ? 'emptyBitcoin' : 'emptyDollars'
              }`,
            )}
            style={styles.activity}
          />
        </CustomScrollView>
      </View>
    </GlobalThemeView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, ...CENTER },
  hero: { alignItems: 'flex-start', minHeight: 84, justifyContent: 'center' },
  scrollContent: { paddingTop: FADE_TOP },
  label: { marginTop: 16, fontSize: 14 },
  buttons: { marginTop: 24 },
  activity: { marginTop: 36 },
});
