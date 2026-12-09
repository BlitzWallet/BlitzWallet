import { StyleSheet, TouchableOpacity, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useAppStatus } from '../../../../../context-store/appStatus';
import { useGlobalContextProvider } from '../../../../../context-store/context';
import useGuardedNavigation from '../../../../hooks/useGuardedNavigation';
import CustomButton from '../../../../functions/CustomElements/button';
import IconButton from '../../../../functions/CustomElements/redesign/IconButton';
import ThemeIcon from '../../../../functions/CustomElements/themeIcon';
import ThemeText from '../../../../functions/CustomElements/textTheme';
import { useTheme } from '../../../../../context-store/theme';
import { FONT } from '../../../../constants';

// Send · Receive · Swap row for Home and the balance pages. `receiveOnlyLabel`
// swaps the row for one Receive pill (a balance of zero has nothing to send).
// `tiles` draws Send and Receive as two tall pills (Bitcoin-only Home).
export default function BalanceActions({
  tiles = false,
  showSwap = true,
  receiveOnlyLabel,
  receiveRoute = 'ReceiveHomeRedesign',
  receiveParams,
  swapParams,
  sendParams,
}) {
  const navigateGuarded = useGuardedNavigation();
  const { isConnectedToTheInternet } = useAppStatus();
  const { t } = useTranslation();
  const { masterInfoObject } = useGlobalContextProvider();
  const { tokens } = useTheme();

  const go = (route, params) => {
    if (!isConnectedToTheInternet) {
      navigateGuarded('ErrorScreen', {
        errorMessage: t('errormessages.nointernet'),
      });
      return;
    }
    navigateGuarded(route, params);
  };
  const handleSend = () => go('SendList', sendParams);
  const handleReceive = () => go(receiveRoute, receiveParams);
  const handleSwap = () =>
    go('CustomHalfModal', {
      wantedContent: 'swapFlow',
      sliderHight: 0.55,
      ...swapParams,
    });

  if (receiveOnlyLabel) {
    return (
      <CustomButton
        actionFunction={handleReceive}
        textContent={receiveOnlyLabel}
        size={'regular'}
      />
    );
  }

  if (tiles) {
    return (
      <View style={styles.row}>
        <ActionPill
          onPress={handleSend}
          icon={'ArrowUpRight'}
          label={t('constants.send')}
          backgroundColor={tokens.accent}
          color={tokens.onAccent}
        />
        <ActionPill
          onPress={handleReceive}
          icon={'ArrowDownLeft'}
          label={t('constants.receive')}
          backgroundColor={tokens.surface}
          color={tokens.ink}
        />
      </View>
    );
  }

  return (
    <View style={styles.row}>
      <CustomButton
        actionFunction={handleSend}
        textContent={t('constants.send')}
        size={'fill'}
      />
      <CustomButton
        actionFunction={handleReceive}
        textContent={t('constants.receive')}
        size={'fill'}
        tone={'secondary'}
      />
      {showSwap && !masterInfoObject.bitcoinOnlyMode && (
        <IconButton
          onPress={handleSwap}
          size={52}
          iconSize={20}
          icon={'ArrowRightLeft'}
          label={'constants.swap'}
        />
      )}
    </View>
  );
}

function ActionPill({ onPress, icon, label, backgroundColor, color }) {
  return (
    <TouchableOpacity
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={[styles.pill, { backgroundColor }]}
    >
      <ThemeIcon redesign iconName={icon} size={22} colorOverride={color} />
      <ThemeText
        CustomNumberOfLines={1}
        content={label}
        styles={[styles.pillText, { color }]}
      />
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 10 },
  pill: {
    flex: 1,
    height: 64,
    borderRadius: 32,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    cursor: 'pointer',
  },
  pillText: {
    fontFamily: FONT.Title_Medium,
    fontSize: 18,
    includeFontPadding: false,
  },
});
