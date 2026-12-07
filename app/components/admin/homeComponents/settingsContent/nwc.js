import { useNavigation } from '@react-navigation/native';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import CustomScrollView from '../../../../functions/CustomElements/scrollView';
import {
  CENTER,
  CONTENT_KEYBOARD_OFFSET,
  MAX_WEB_CONTENT_WIDTH,
  NWC_ACCOUNT_UUID,
} from '../../../../constants';
import { useGlobalContextProvider } from '../../../../../context-store/context';
import NostrWalletConnectNoNotifications from './nwc/noNotifications';
import { GlobalThemeView } from '../../../../functions/CustomElements';
import CustomButton from '../../../../functions/CustomElements/button';
import CombinedOnboardingWarning from './nwc/combinedOnboardingWarning';
import { useTranslation } from 'react-i18next';
import useNWCNotificationsEnabled from '../../../../hooks/useNWCNotificationsEnabled';
import TopBar from '../../../../functions/CustomElements/redesign/TopBar';
import EmptyState from '../../../../functions/CustomElements/redesign/EmptyState';
import ListCard from '../../../../functions/CustomElements/redesign/ListCard';
import ListRow from '../../../../functions/CustomElements/redesign/ListRow';
import Disc from '../../../../functions/CustomElements/redesign/Disc';
import useAccountBalancePreviews from '../../../../hooks/useAccountBalancePreviews';
import { displayDenominationWithDust } from '../../../../functions/displayCorrectDenomination';
import { useNodeContext } from '../../../../../context-store/nodeContext';
import SectionHeader from '../../../../functions/CustomElements/redesign/SectionHeader';
import DiscText from '../../../../functions/CustomElements/redesign/DiscText';
import BottomActions from '../../../../functions/CustomElements/redesign/BottomActions';
import { FADE } from '../../../../functions/CustomElements/redesign/BottomFade';
import { FADE_TOP } from '../../../../functions/CustomElements/redesign/TopFade';

export default function NosterWalletConnect({ route }) {
  const navigate = useNavigation();
  const { masterInfoObject } = useGlobalContextProvider();
  const hasEnabledPushNotifications = useNWCNotificationsEnabled();
  const { fiatStats } = useNodeContext();
  const { computeTotalSats } = useAccountBalancePreviews();

  const savedNWCAccounts = masterInfoObject.NWC;
  const didViewWarningMessage = masterInfoObject.didViewNWCMessage;

  // Opened from the NWC account page: the user already knows it's a separate wallet.
  const fromAccounts = route?.params?.fromAccounts;
  const fromPage = route?.params?.from || 'SettingsContentHome';

  const { t } = useTranslation();

  // Step 1, enable push notifications
  if (!hasEnabledPushNotifications) {
    return (
      <CustomPageWrapper>
        <NostrWalletConnectNoNotifications />
      </CustomPageWrapper>
    );
  }
  // Step 2, intro (Settings path only)
  if (!didViewWarningMessage && !fromAccounts) {
    return (
      <CustomPageWrapper>
        <CombinedOnboardingWarning />
      </CustomPageWrapper>
    );
  }

  const savedNWCAccountsList = savedNWCAccounts?.accounts
    ? Object.entries(savedNWCAccounts?.accounts)
    : [];

  // null = no balance known yet, so the row shows none.
  const nwcSats = computeTotalSats({ uuid: NWC_ACCOUNT_UUID });
  const nwcBalance =
    nwcSats != null
      ? displayDenominationWithDust({
          amount: nwcSats,
          masterInfoObject,
          fiatStats,
        })
      : null;

  return (
    <CustomPageWrapper>
      <CustomScrollView contentContainerStyle={styles.scrollContent}>
        {savedNWCAccountsList.length > 0 ? (
          <View style={styles.accountsList}>
            <ListCard>
              <ListRow
                title={t('settings.nwc.accountBalance.title')}
                sub={t('settings.nwc.accountBalance.subtitle')}
                lead={<Disc icon={'Plug'} />}
                value={nwcBalance?.text}
                valueDust={nwcBalance?.isDust}
                trailing={'value'}
                showChevron={true}
                onPress={() =>
                  navigate.popTo('EditAccountPage', {
                    accountId: NWC_ACCOUNT_UUID,
                    from: fromPage,
                  })
                }
              />
            </ListCard>
            <SectionHeader
              title={t('settings.nwc.connectionsHeader')}
              first={true}
            />
            <ListCard>
              {savedNWCAccountsList.map(([key, value]) => {
                const budgetAmount =
                  value.permissions?.sendPayments &&
                  typeof value.budgetRenewalSettings?.amount === 'number'
                    ? displayDenominationWithDust({
                        amount: value.budgetRenewalSettings.amount,
                        masterInfoObject,
                        fiatStats,
                      })
                    : null;
                return (
                  <ListRow
                    key={key}
                    onPress={() =>
                      navigate.navigate('NWCAccountPage', { accountID: key })
                    }
                    lead={
                      <DiscText
                        tone="primaryLight"
                        size={40}
                        fontSize={15}
                        text={value.accountName?.[0]?.toUpperCase()}
                      />
                    }
                    title={value.accountName}
                    sub={
                      value.permissions?.sendPayments
                        ? !budgetAmount
                          ? t('settings.nwc.connectionSummary.noBudget')
                          : t('settings.nwc.connectionSummary.canSend', {
                              amount: budgetAmount.text,
                              period: t(
                                `settings.nwc.authRequest.period.${value.budgetRenewalSettings.option?.toLowerCase()}`,
                              ),
                            })
                        : t('settings.nwc.connectionSummary.cantSend')
                    }
                    subDustAmount={
                      budgetAmount?.isDust ? budgetAmount.text : undefined
                    }
                    showChevron={true}
                  />
                );
              })}
            </ListCard>
          </View>
        ) : (
          <View style={styles.emptyContainer}>
            <EmptyState
              icon={'Plug'}
              title={t('settings.nwc.empty.title')}
              sub={t('settings.nwc.empty.subtitle')}
            />
          </View>
        )}
      </CustomScrollView>
      <BottomActions>
        <CustomButton
          actionFunction={() => {
            navigate.navigate('CreateNWCName');
          }}
          buttonStyles={{
            marginTop: CONTENT_KEYBOARD_OFFSET,
          }}
          size={'regular'}
          textContent={t('settings.nwc.addAccount')}
        />
      </BottomActions>
    </CustomPageWrapper>
  );
}

function CustomPageWrapper({ children }) {
  const { t } = useTranslation();
  const { width } = useWindowDimensions();
  const contentWidth = Math.min(width, MAX_WEB_CONTENT_WIDTH) - 40;

  return (
    <GlobalThemeView useStandardWidth={true}>
      <View style={[styles.contentContianer, { width: contentWidth }]}>
        <TopBar fade title={t('settings.nwc.pageTitle')} />
        {children}
      </View>
    </GlobalThemeView>
  );
}

const styles = StyleSheet.create({
  contentContianer: {
    flex: 1,
    ...CENTER,
  },

  scrollContent: {
    paddingTop: FADE_TOP,
    paddingBottom: FADE,
    flexGrow: 1,
  },
  accountsList: {
    width: '100%',
    gap: 8,
  },
  emptyContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
