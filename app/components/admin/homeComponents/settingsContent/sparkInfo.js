import { StyleSheet, View, useWindowDimensions } from 'react-native';
import { useCallback, useMemo } from 'react';
import { useNavigation } from '@react-navigation/native';
import { useTranslation } from 'react-i18next';
import Animated, { LinearTransition } from 'react-native-reanimated';
import { useReducedMotion } from '../../../../constants/motion';
import {
  MAX_WEB_CONTENT_WIDTH,
  TYPE,
  SPEND_AND_REPLACE_STORAGE_KEY,
} from '../../../../constants';
import {
  GlobalThemeView,
  ThemeText,
} from '../../../../functions/CustomElements';
import CustomScrollView from '../../../../functions/CustomElements/scrollView';
import { useGlobalContextProvider } from '../../../../../context-store/context';
import { useSparkWallet } from '../../../../../context-store/sparkContext';
import { useTheme } from '../../../../../context-store/theme';
import TopBar from '../../../../functions/CustomElements/redesign/TopBar';
import SectionHeader from '../../../../functions/CustomElements/redesign/SectionHeader';
import ListCard from '../../../../functions/CustomElements/redesign/ListCard';
import ListRow from '../../../../functions/CustomElements/redesign/ListRow';
import KeyValueRow from '../../../../functions/CustomElements/redesign/KeyValueRow';
import { FADE_TOP } from '../../../../functions/CustomElements/redesign/TopFade';
import { useGlobalInsets } from '../../../../../context-store/insetsProvider';

export default function SparkInfo() {
  const reduced = useReducedMotion();
  const navigate = useNavigation();
  const { toggleMasterInfoObject, masterInfoObject, updateAccountsLnurlEntry } =
    useGlobalContextProvider();
  const { sparkInformation, showTokensInformation } = useSparkWallet();
  const { tokens: themeTokens } = useTheme();
  const { t } = useTranslation();
  const { bottomPadding } = useGlobalInsets();
  const { width } = useWindowDimensions();
  const contentWidth = Math.min(width, MAX_WEB_CONTENT_WIDTH) - 40;

  const { sparkAddress = '', identityPubKey = '', tokens } = sparkInformation;
  const selectedToken = masterInfoObject.defaultSpendToken;
  const bitcoinOnlyMode = masterInfoObject.bitcoinOnlyMode;
  const selectedTokenName =
    selectedToken?.toLowerCase() === 'bitcoin'
      ? 'Bitcoin'
      : tokens?.[selectedToken]?.tokenMetadata?.tokenName;
  // R21-1: a stored token that is no longer held falls back to Bitcoin.
  const defaultTokenName = selectedTokenName || 'Bitcoin';

  const bktnTokens = useCallback(
    () =>
      toggleMasterInfoObject({
        enabledBTKNTokens: !showTokensInformation,
      }),
    [showTokensInformation, toggleMasterInfoObject],
  );
  const toggleBitcoinOnlyMode = useCallback(() => {
    if (bitcoinOnlyMode) {
      toggleMasterInfoObject({ bitcoinOnlyMode: false });
      return;
    }
    navigate.navigate('ConfirmActionPage', {
      confirmMessage: t('settings.sparkInfo.bitcoinOnlyWarning'),
      confirmFunction: () => {
        toggleMasterInfoObject({
          bitcoinOnlyMode: true,
          lnurlReceiveCurrency: 'btc',
          [SPEND_AND_REPLACE_STORAGE_KEY]: { isEnabled: false },
        });
        Object.entries(masterInfoObject.accountsLnurl || {}).forEach(
          ([id, entry]) => {
            if (entry?.receiveCurrency && entry.receiveCurrency !== 'btc') {
              updateAccountsLnurlEntry(id, { receiveCurrency: 'btc' });
            }
          },
        );
      },
    });
  }, [
    bitcoinOnlyMode,
    masterInfoObject.accountsLnurl,
    navigate,
    t,
    toggleMasterInfoObject,
    updateAccountsLnurlEntry,
  ]);

  const tokenOptions = useMemo(() => {
    const heldTokens = Object.entries(tokens || {}).map(
      ([tokenIdentifier, tokenDetails]) => ({
        label: tokenDetails?.tokenMetadata?.tokenName,
        value: tokenIdentifier,
      }),
    );
    return [{ label: 'Bitcoin', value: 'Bitcoin' }, ...heldTokens];
  }, [tokens]);

  const openTokenPicker = useCallback(() => {
    navigate.navigate('CustomHalfModal', {
      wantedContent: 'defaultTokenPicker',
      options: tokenOptions,
      selected: selectedToken || 'Bitcoin',
    });
  }, [navigate, selectedToken, tokenOptions]);

  return (
    <GlobalThemeView edgeToEdge useStandardWidth={true}>
      <View style={[styles.content, { width: contentWidth }]}>
        <TopBar
          fade
          title={t('screens.inAccount.settingsContent.wallet settings')}
        />
        <CustomScrollView
          style={styles.scroll}
          contentContainerStyle={[
            styles.scrollContent,
            { paddingBottom: bottomPadding },
          ]}
        >
          <SectionHeader first title={t('settings.sparkInfo.title')} />
          <ListCard dividerInset={0}>
            <KeyValueRow
              label={t('settings.sparkInfo.sparkAddress')}
              value={sparkAddress || '—'}
              copyValue={sparkAddress || undefined}
              copyLabel={t('settings.sparkInfo.copyA11y', {
                label: t('settings.sparkInfo.sparkAddress'),
              })}
              truncate="middle"
              enableValueClick
            />
            <KeyValueRow
              label={t('settings.sparkInfo.pubKey')}
              value={identityPubKey || '—'}
              copyValue={identityPubKey || undefined}
              copyLabel={t('settings.sparkInfo.copyA11y', {
                label: t('settings.sparkInfo.pubKey'),
              })}
              truncate="middle"
              enableValueClick
            />
          </ListCard>

          <SectionHeader title={t('settings.sparkInfo.walletMode')} />
          <ListCard dividerInset={0}>
            <ListRow
              title={t('settings.sparkInfo.walletModeTitle')}
              sub={t('settings.sparkInfo.walletModeSub')}
              minHeight={60}
              paddingVertical={8}
              titleStyle={styles.rowTitle}
              trailing="switch"
              value={bitcoinOnlyMode}
              onPress={toggleBitcoinOnlyMode}
            />
          </ListCard>

          {/* Bitcoin only: no token settings at all (not a dead switch). */}
          {!bitcoinOnlyMode && (
            <>
              <SectionHeader title={t('constants.tokens')} />
              <ListCard dividerInset={0}>
                <ListRow
                  title={t('settings.sparkLrc20.switchLabel')}
                  sub={t('settings.sparkLrc20.switchSub')}
                  minHeight={60}
                  paddingVertical={8}
                  titleStyle={styles.rowTitle}
                  trailing="switch"
                  value={showTokensInformation}
                  onPress={bktnTokens}
                />
                {showTokensInformation && (
                  <Animated.View
                    key="default-token"
                    layout={
                      reduced ? undefined : LinearTransition.duration(200)
                    }
                  >
                    <ListRow
                      title={t('settings.sparkLrc20.selectTokenHeader')}
                      minHeight={56}
                      titleStyle={styles.rowTitle}
                      onPress={openTokenPicker}
                      value={defaultTokenName}
                      trailing="value"
                      showChevron
                      chevronSize={18}
                    />
                  </Animated.View>
                )}
              </ListCard>
              <ThemeText
                variant="hint"
                content={t('settings.sparkLrc20.disclaimer')}
                styles={[styles.note, { color: themeTokens.muted }]}
              />
            </>
          )}
        </CustomScrollView>
      </View>
    </GlobalThemeView>
  );
}

const styles = StyleSheet.create({
  content: { alignSelf: 'center', flex: 1 },
  scroll: { flex: 1 },
  scrollContent: { paddingTop: FADE_TOP },
  rowTitle: { ...TYPE.body },
  note: { marginTop: 8, marginHorizontal: 4 },
});
