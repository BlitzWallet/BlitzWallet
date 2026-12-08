import { StyleSheet, View } from 'react-native';
import {
  AMOUNT_HERO_SIZE,
  FONT,
  HIDDEN_BALANCE_CLOSE,
} from '../../../constants';
import { useTheme } from '../../../../context-store/theme';
import { useGlobalContextProvider } from '../../../../context-store/context';
import ThemeText from '../textTheme';
import { formatSats, formatTyped } from '../../displayAmount';

// Centred denomination-aware amount. Amounts shrink to fit (OQ-17).
// `splitCents` draws the ".00" at half size in muted (Dollar goals heroes);
// `splitUnit` does the same for a trailing " sats". `isHidden` draws dots.
export function splitAmountUnit(value) {
  return String(value).match(/^(.*\d)(\s*\D+)$/);
}

export default function AmountHero({
  amount,
  fiatStats,
  masterInfoObject: masterInfoOverride,
  amountSize = AMOUNT_HERO_SIZE.secondary,
  accessibilityLabel,
  mutedValue = false,
  splitCents = false,
  // false: `amount` is finished text (from displayAmount). Otherwise it is
  // sats, shown in the display of `masterInfoObject` (hidden reads as sats;
  // `isHidden` draws the dots).
  formatAmount = true,
  // For amount inputs: `amount` is the keypad's string and this is the display
  // it is typed in (useCurrencyDisplay's primaryDisplay). See formatTyped.
  typedIn,
  isHidden = false,
  splitUnit = false,
  lineHeight,
  amountFont = FONT.Title_Medium,
  fractionFont = FONT.Title_Regular,
  align = 'center',
  // Span the row and centre the line in the Text itself (see styles.fill).
  fill = false,
}) {
  const { tokens } = useTheme();
  const { masterInfoObject: contextMasterInfoObject } =
    useGlobalContextProvider();
  const ctx = {
    masterInfoObject: masterInfoOverride || contextMasterInfoObject,
    fiatStats,
  };
  const shownValue = typedIn
    ? formatTyped(amount, typedIn, ctx)
    : formatAmount
    ? formatSats(amount, ctx, { reveal: true })
    : amount;
  const centsMatch =
    (splitCents
      ? String(shownValue).match(/^(.*\d)([.,]\d{2})(\D*)$/)
      : null) || (splitUnit ? splitAmountUnit(shownValue) : null);

  return (
    <View
      style={[styles.row, align === 'left' && { justifyContent: 'flex-start' }]}
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="text"
    >
      <ThemeText
        content={
          isHidden
            ? HIDDEN_BALANCE_CLOSE
            : centsMatch
            ? [
                centsMatch[1],
                <ThemeText
                  key="cents"
                  content={centsMatch[2] + (centsMatch[3] || '')}
                  styles={[
                    styles.cents,
                    {
                      fontFamily: fractionFont,
                      fontSize: amountSize / 2,
                      color: tokens.muted,
                    },
                  ]}
                />,
              ]
            : shownValue
        }
        CustomNumberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.5}
        styles={[
          styles.amount,
          fill && styles.fill,
          {
            fontFamily: amountFont,
            fontSize: isHidden ? amountSize * 0.73 : amountSize,
            letterSpacing: isHidden
              ? amountSize * 0.088
              : -(amountSize * 0.035),
            color: mutedValue ? tokens.muted : tokens.ink,
          },
          !!lineHeight && { lineHeight },
        ]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'center',
    flexWrap: 'wrap',
  },
  amount: {
    fontVariant: ['tabular-nums'],
    includeFontPadding: false,
    flexShrink: 1,
  },
  // A Text sized to its content gets re-laid at floor(width) on Android; when
  // the line no longer fits, adjustsFontSizeToFit shrinks an amount that fits
  // (د.إ0.01: 60 → 57). The send dust draws this text, so it must not move.
  fill: { flexGrow: 1, textAlign: 'center' },
  cents: {
    letterSpacing: 0,
    includeFontPadding: false,
  },
});
