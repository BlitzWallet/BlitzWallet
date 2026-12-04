import { Platform, StyleSheet, TouchableOpacity, View } from 'react-native';
import { DUST_PREFIX, FONT, TYPE } from '../../../constants';
import { useTheme } from '../../../../context-store/theme';
import ThemeText from '../textTheme';
import ThemeIcon from '../themeIcon';
import CustomToggleSwitch from '../switch';
import { HIDDEN_OPACITY } from '../../../constants/theme';
import { DustText } from './DustChevron';

// Row: lead · title/sub (wrap) · trailing. The trailing value drops under
// the title when both don't fit (rule 2). Self-contained, so it can be a
// FlatList renderItem.
const noop = () => {};

export default function ListRow({
  title,
  sub,
  lead,
  trailing,
  value,
  tone = 'default',
  onPress,
  minHeight = 56,
  paddingVertical = 12,
  titleStyle,
  subStyle,
  showChevron = false,
  chevronSize = 20,
  accessibilityLabel,
  subLines,
  subEllipsizeMode,
  titleLines,
  // Title/sub/value amounts above zero but under one cent read "<0.01"
  // instead of "0.00".
  titleDust = false,
  // Amount text inside `title` when `title` is a sentence (e.g. "Alex requested $0.01").
  titleDustAmount,
  subDust = false,
  // Amount text inside `sub` when `sub` is a localized sentence (e.g. "Can send $0.01 daily").
  subDustAmount,
  // Text that sits before a dust amount in the sub row (e.g. "Dollars · "),
  // so the "<" lands next to the amount rather than the label.
  subPrefix = '',
  valueDust = false,
}) {
  const { tokens } = useTheme();
  const isNode = trailing && typeof trailing !== 'string';
  return (
    <RowShell
      onPress={onPress}
      lead={lead}
      minHeight={minHeight}
      paddingVertical={paddingVertical}
      accessibilityLabel={accessibilityLabel || title}
      accessibilityRole={trailing === 'switch' ? 'switch' : 'button'}
      accessibilityState={
        trailing === 'switch'
          ? { checked: !!value }
          : trailing === 'check'
          ? { selected: true }
          : undefined
      }
      isHidden={tone === 'hidden'}
      middleStyle={trailing === 'value' ? styles.middleWithValue : undefined}
      trailing={
        <View
          style={[
            styles.trailing,
            trailing === 'value' && styles.trailingValue,
          ]}
        >
          {trailing === 'chevron' ? (
            <ThemeIcon
              redesign
              iconName="ChevronRight"
              size={chevronSize}
              colorOverride={tokens.muted}
            />
          ) : trailing === 'switch' ? (
            <CustomToggleSwitch
              stateValue={!!value}
              accessibilityLabel={accessibilityLabel || title}
              // Never let the switch fall back to its masterInfoObject writes.
              toggleSwitchFunction={onPress || noop}
            />
          ) : trailing === 'check' ? (
            <ThemeIcon
              redesign
              iconName="Check"
              size={20}
              colorOverride={tokens.accent}
            />
          ) : isNode ? (
            trailing
          ) : trailing === 'value' ? (
            <ThemeText
              variant="body"
              content={valueDust ? `${DUST_PREFIX}${value}` : value}
              styles={{ color: tokens.muted, flexShrink: 1 }}
              CustomNumberOfLines={1}
            />
          ) : null}
          {showChevron && (
            <ThemeIcon
              redesign
              iconName="ChevronRight"
              size={chevronSize}
              colorOverride={tokens.muted}
            />
          )}
        </View>
      }
    >
      <View
        style={[styles.texts, trailing === 'value' && styles.textsWithValue]}
      >
        <DustText
          numberOfLines={titleLines}
          text={title}
          amount={titleDustAmount}
          isDust={titleDust || !!titleDustAmount}
          styles={[
            styles.title,
            titleStyle,
            tone === 'danger' && { color: tokens.danger },
          ]}
        />
        {!!sub &&
          (subDustAmount ? (
            <DustText
              variant="hint"
              numberOfLines={subLines}
              ellipsizeMode={subEllipsizeMode}
              text={sub}
              amount={subDustAmount}
              isDust={true}
              styles={subStyle}
            />
          ) : (
            <ThemeText
              variant="hint"
              CustomNumberOfLines={subLines}
              CustomEllipsizeMode={subEllipsizeMode}
              content={
                subDust
                  ? `${subPrefix}${DUST_PREFIX}${sub}`
                  : subPrefix
                  ? `${subPrefix}${sub}`
                  : sub
              }
              styles={subStyle}
            />
          ))}
      </View>
    </RowShell>
  );
}

// Shared row frame for ListRow and PickRow: min height 56, gap 12.
export function RowShell({
  onPress,
  lead,
  trailing,
  minHeight = 56,
  paddingVertical = 12,
  accessibilityRole,
  accessibilityState,
  accessibilityLabel,
  children,
  isHidden,
  middleStyle,
}) {
  return (
    <TouchableOpacity
      disabled={!onPress}
      onPress={onPress}
      accessibilityRole={onPress ? accessibilityRole : undefined}
      accessibilityState={accessibilityState}
      accessibilityLabel={accessibilityLabel}
      style={[
        styles.row,
        { minHeight, paddingVertical },
        isHidden && { opacity: HIDDEN_OPACITY },
      ]}
    >
      {lead}
      <View style={[styles.middle, middleStyle]}>{children}</View>
      {trailing}
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  middle: {
    flex: 1,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: 12,
  },
  // Title wins the row: up to 70% wide and never shrinks; the value
  // takes (and truncates in) whatever is left.
  // Resets styles.middle's flex: 1 (basis 0) so it sizes to content. RNW
  middleWithValue: {
    ...Platform.select({
      web: { flexGrow: 0, flexBasis: 'auto' },
      default: { flex: 0 },
    }),
    flexShrink: 0,
    flexWrap: 'nowrap',
    maxWidth: '70%',
  },
  texts: { flexGrow: 1, flexShrink: 1 },
  textsWithValue: { flexGrow: 0 },
  title: {
    fontFamily: FONT.Title_Regular,
    ...TYPE.rowTitle,
    includeFontPadding: false,
  },
  trailing: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  trailingValue: { flexGrow: 1, flexShrink: 1, justifyContent: 'flex-end' },
});
