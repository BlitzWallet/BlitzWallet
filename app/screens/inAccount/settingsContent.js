import { StyleSheet, useWindowDimensions, View } from 'react-native';
import {
  AboutPage,
  LoginSecurity,
  DisplayOptions,
  FastPay,
  SpendAndReplace,
  FiatCurrencyPage,
  PosSettingsPage,
  ResetPage,
  SeedPhrasePage,
  SeedPhraseWarning,
  CrashReportingSettingsPage,
  CreateCustodyAccounts,
  SparkInfo,
  NotificationPreferances,
  BlitzFeeInformation,
  ViewSwapsHome,
  SdkLogs,
} from '../../components/admin/homeComponents/settingsContent';
import { GlobalThemeView } from '../../functions/CustomElements';
import { EditMyProfilePage } from '../../components/admin';

import { useGlobalThemeContext } from '../../../context-store/theme';
import ExploreUsers from './explorePage';
import NostrHome from '../../components/admin/homeComponents/settingsContent/nostrHome';
import { useTranslation } from 'react-i18next';
import ChooseLangugae from '../../components/admin/homeComponents/settingsContent/langugae';
import { MAX_WEB_CONTENT_WIDTH } from '../../constants';
import TopBar from '../../functions/CustomElements/redesign/TopBar';

export default function SettingsContentIndex(props) {
  const { t } = useTranslation();
  const { theme } = useGlobalThemeContext();
  const { width } = useWindowDimensions();
  const contentWidth = Math.min(width, MAX_WEB_CONTENT_WIDTH) - 40;
  const selectedPage = props?.route?.params?.for;
  const isDoomsday = props?.route?.params?.isDoomsday;

  const extraData = props?.route?.params?.extraData;

  const page = selectedPage?.toLowerCase();
  const isChunk19Page =
    page === 'display currency' ||
    page === 'language' ||
    page === 'display options' ||
    page === 'fast pay' ||
    page === 'spend and replace' ||
    page === 'notifications';

  if (isChunk19Page) {
    return (
      <>
        {page === 'display currency' && <FiatCurrencyPage theme={theme} />}
        {page === 'language' && <ChooseLangugae />}
        {page === 'display options' && <DisplayOptions theme={theme} />}
        {page === 'fast pay' && <FastPay />}
        {page === 'spend and replace' && <SpendAndReplace />}
        {page === 'notifications' && <NotificationPreferances />}
      </>
    );
  }

  const isChunk21Page =
    page === 'wallet settings' ||
    page === 'crash reports' ||
    page === 'about' ||
    page === 'blitz fee details' ||
    page === 'blitz stats';

  if (isChunk21Page) {
    return (
      <>
        {page === 'wallet settings' && <SparkInfo />}
        {page === 'crash reports' && <CrashReportingSettingsPage />}
        {page === 'about' && <AboutPage />}
        {page === 'blitz fee details' && <BlitzFeeInformation />}
        {page === 'blitz stats' && <ExploreUsers />}
      </>
    );
  }

  return (
    <>
      {selectedPage?.toLowerCase() === 'display currency' ||
      selectedPage?.toLowerCase() === 'point-of-sale' ||
      selectedPage?.toLowerCase() === 'edit contact profile' ||
      selectedPage?.toLowerCase() === 'accounts' ||
      selectedPage?.toLowerCase() === 'viewallswaps' ||
      selectedPage?.toLowerCase() === 'logs' ? (
        <>
          {selectedPage?.toLowerCase() === 'display currency' && (
            <FiatCurrencyPage theme={theme} />
          )}
          {selectedPage?.toLowerCase() === 'point-of-sale' && (
            <PosSettingsPage />
          )}
          {selectedPage?.toLowerCase() === 'edit contact profile' && (
            <EditMyProfilePage fromSettings={true} pageType="myProfile" />
          )}
          {selectedPage?.toLowerCase() === 'accounts' && (
            <CreateCustodyAccounts />
          )}
          {selectedPage?.toLowerCase() === 'viewallswaps' && (
            <ViewSwapsHome
              theme={theme}
              swapType={props?.route?.params?.swapType}
            />
          )}
          {selectedPage?.toLowerCase() === 'logs' && <SdkLogs />}
        </>
      ) : (
        <GlobalThemeView
          edgeToEdge={page === 'login mode' || page === 'show seed phrase'}
          useStandardWidth={true}
        >
          <View style={[styles.largeDeviceWrapper, { width: contentWidth }]}>
            <TopBar
              fade
              title={
                selectedPage?.toLowerCase() === 'backup wallet'
                  ? ''
                  : selectedPage?.toLowerCase() === 'show seed phrase' &&
                    extraData?.mnemonic
                  ? t('settings.seedPhrase.accountTitle')
                  : t(
                      `screens.inAccount.settingsContent.${selectedPage.toLowerCase()}`,
                    )
              }
            />

            {/* {selectedPage?.toLowerCase() === 'node info' && (
              <NodeInfo theme={theme} />
            )} */}
            {/* {selectedPage?.toLowerCase() === 'support our work' && (
              <SupportWorkPage />
            )} */}

            {/* {selectedPage?.toLowerCase() === 'balance info' && (
              <WalletInformation theme={theme} />
            )} */}

            {selectedPage?.toLowerCase() === 'nostr' && (
              <NostrHome theme={theme} />
            )}
            {selectedPage?.toLowerCase() === 'login mode' && (
              <LoginSecurity extraData={extraData} theme={theme} />
            )}

            {selectedPage?.toLowerCase() === 'backup wallet' && (
              <SeedPhraseWarning
                fromPage={'settings'}
                extraData={extraData}
                theme={theme}
              />
            )}
            {selectedPage?.toLowerCase() === 'show seed phrase' && (
              <SeedPhrasePage extraData={extraData} theme={theme} />
            )}

            {/* {selectedPage?.toLowerCase() === 'lsp' && <LSPPage theme={theme} />} */}

            {selectedPage?.toLowerCase() === 'delete wallet' && (
              <ResetPage isDoomsday={isDoomsday} />
            )}
            {/* {selectedPage?.toLowerCase() === 'restore channels' && (
              <RestoreChannel isDoomsday={isDoomsday} />
            )} */}
          </View>
        </GlobalThemeView>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  largeDeviceWrapper: {
    flex: 1,
    width: '100%',
    maxWidth: MAX_WEB_CONTENT_WIDTH,
    alignSelf: 'center',
  },
});
