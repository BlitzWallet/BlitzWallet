import { StyleSheet, TouchableOpacity, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { useReducedMotion, enterAnim } from '../../../../constants/motion';
import GetThemeColors from '../../../../hooks/themeColors';
import ThemeIcon from '../../../../functions/CustomElements/themeIcon';
import { ThemeText } from '../../../../functions/CustomElements';
import {
  CARD_RADIUS,
  FONT,
  HIDDEN_BALANCE_CLOSE,
  TYPE,
} from '../../../../constants';
import CurrencyIcon from '../../../../functions/CustomElements/redesign/CurrencyIcon';
import SkeletonBar from '../../../../functions/CustomElements/redesign/SkeletonBar';
import { withDustPrefix } from '../../../../functions/CustomElements/redesign/DustChevron';
import { splitAmountUnit } from '../../../../functions/CustomElements/redesign/AmountHero';
import displayCorrectDenomination from '../../../../functions/displayCorrectDenomination';
import formatDollarBalance from '../../../../functions/dollarBalance';

// Fixed-unit balance text: Dollars always in USD, Bitcoin always in sats.
// `roundUpDust` shows sub-cent dollars as 0.01; the caller adds the "<" prefix.
export function getAssetBalanceText({
  isBitcoin,
  amount,
  masterInfoObject,
  fiatStats,
  roundUpDust = false,
}) {
  if (isBitcoin) {
    return displayCorrectDenomination({
      amount,
      masterInfoObject: {
        ...masterInfoObject,
        userBalanceDenomination: 'sats',
      },
      fiatStats,
    });
  }
  return formatDollarBalance({
    amount,
    masterInfoObject,
    fiatStats,
    roundUpDust,
  });
}

export default function BalanceCard({
  onPress,
  isBitcoin,
  amount = '',
  label = '',
  isHidden = false,
  isLoading = false,
  isDust = false,
}) {
  const reduced = useReducedMotion();
  const { tokens } = GetThemeColors();
  const shownAmount = withDustPrefix(amount, null, isDust);
  const unitMatch = splitAmountUnit(shownAmount);

  return (
    <TouchableOpacity
      style={[styles.card, { backgroundColor: tokens.surface }]}
      onPress={onPress}
      disabled={isLoading}
      accessibilityRole="button"
      accessibilityLabel={label}
      activeOpacity={!onPress ? 1 : 0.2}
    >
      <View style={styles.top}>
        <CurrencyIcon size={40} isBitcoin={isBitcoin} />
        {!!onPress && (
          <ThemeIcon
            redesign
            iconName="ChevronRight"
            size={18}
            colorOverride={tokens.muted}
          />
        )}
      </View>
      <View style={styles.bottom}>
        <ThemeText
          styles={[styles.label, { color: tokens.muted }]}
          content={label}
        />
        {isLoading ? (
          <View style={styles.skeleton}>
            <SkeletonBar
              width={96}
              height={22}
              borderRadius={8}
              color={tokens.disc}
            />
          </View>
        ) : (
          <Animated.View
            key={isHidden ? 'hidden' : 'shown'}
            entering={enterAnim(FadeIn.duration(150).delay(40), reduced)}
          >
            <ThemeText
              CustomNumberOfLines={1}
              adjustsFontSizeToFit={true}
              styles={[styles.amount, isHidden && styles.hiddenAmount]}
              content={
                isHidden
                  ? HIDDEN_BALANCE_CLOSE
                  : unitMatch
                  ? [
                      unitMatch[1],
                      <ThemeText
                        key="unit"
                        content={unitMatch[2]}
                        styles={[styles.unit, { color: tokens.muted }]}
                      />,
                    ]
                  : shownAmount
              }
            />
          </Animated.View>
        )}
      </View>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  card: {
    flex: 1,
    minHeight: 152,
    borderRadius: CARD_RADIUS,
    padding: 18,
    justifyContent: 'space-between',
  },
  top: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
  },
  bottom: { gap: 2 },
  label: {
    fontFamily: FONT.Title_Medium,
    ...TYPE.label,
    includeFontPadding: false,
  },
  amount: {
    fontFamily: FONT.Title_Medium,
    ...TYPE.title,
    letterSpacing: -0.44,
    fontVariant: ['tabular-nums'],
    includeFontPadding: false,
  },
  hiddenAmount: { letterSpacing: 2.64 },
  unit: {
    fontFamily: FONT.Title_Medium,
    fontSize: 15,
    letterSpacing: 0,
    includeFontPadding: false,
  },
  skeleton: { marginVertical: 3 },
});
