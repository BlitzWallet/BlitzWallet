import { StyleSheet, TouchableOpacity, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { FONT, TYPE } from '../../../constants';
import { useTheme } from '../../../../context-store/theme';
import { useToast } from '../../../../context-store/toastManager';
import copyToClipboard from '../../copyToClipboard';
import ThemeText from '../textTheme';
import ThemeIcon from '../themeIcon';
import { DustText } from './DustChevron';

// Label · value (D294 key/value rows). `layout="stacked"` puts the value under
// the label (fee rows, D300). `truncate="middle"` fits long ids on one line.
export function middleEllipsis(value, first = 9, last = 6) {
  const text = String(value ?? '');
  if (text.length <= first + last + 1) return text;
  return `${text.slice(0, first)}…${text.slice(-last)}`;
}

export default function KeyValueRow({
  label,
  value,
  copyValue,
  copyLabel,
  layout = 'inline',
  truncate,
  mono = true,
  valueColor,
  enableValueClick = false,
  valueDust = false,
  valueDustAmount,
}) {
  const { tokens } = useTheme();
  const { t } = useTranslation();
  const { showToast } = useToast();
  const displayValue =
    truncate === 'middle' ? middleEllipsis(value) : String(value ?? '');
  const isValueDust = valueDust || !!valueDustAmount;

  if (layout === 'stacked') {
    return (
      <View style={styles.stacked}>
        <ThemeText
          variant="body"
          content={label}
          styles={styles.stackedLabel}
        />
        <DustText
          variant="body"
          text={displayValue}
          amount={valueDustAmount}
          isDust={isValueDust}
          styles={[styles.stackedValue, { color: tokens.muted }]}
        />
      </View>
    );
  }

  if (enableValueClick) {
    return (
      <View style={styles.row}>
        <ThemeText
          variant="body"
          content={label}
          styles={[styles.label, { color: tokens.muted }]}
        />
        {copyValue != null && (
          <TouchableOpacity
            onPress={() => copyToClipboard(copyValue, showToast)}
            accessibilityRole="button"
            accessibilityLabel={
              copyLabel || t('settings.sparkInfo.copyA11y', { label })
            }
            style={styles.copyButtonFull}
          >
            <ThemeText
              content={displayValue}
              CustomNumberOfLines={1}
              styles={[
                styles.value,
                !mono && styles.valueText,
                { color: valueColor || tokens.ink },
              ]}
            />
            <ThemeIcon
              redesign
              iconName="Copy"
              size={16}
              colorOverride={tokens.muted}
            />
          </TouchableOpacity>
        )}
      </View>
    );
  }

  if (copyValue == null && !truncate) {
    return (
      <View style={[styles.row, styles.wrapRow]}>
        <ThemeText
          variant="body"
          content={label}
          styles={[styles.label, { color: tokens.muted }]}
        />
        {isValueDust ? (
          <DustText
            text={displayValue}
            amount={valueDustAmount}
            isDust={true}
            style={[styles.wrapValue, styles.dustValueRight]}
            styles={[
              styles.dustValueText,
              !mono && styles.valueText,
              { color: valueColor || tokens.ink },
            ]}
          />
        ) : (
          <ThemeText
            content={displayValue}
            styles={[
              styles.value,
              styles.wrapValue,
              !mono && styles.valueText,
              { color: valueColor || tokens.ink },
            ]}
          />
        )}
      </View>
    );
  }

  return (
    <View style={styles.row}>
      <ThemeText
        variant="body"
        content={label}
        styles={[styles.label, { color: tokens.muted }]}
      />
      <ThemeText
        content={displayValue}
        CustomNumberOfLines={1}
        styles={[
          styles.value,
          !mono && styles.valueText,
          { color: valueColor || tokens.ink },
        ]}
      />
      {copyValue != null && (
        <TouchableOpacity
          onPress={() => copyToClipboard(copyValue, showToast)}
          accessibilityRole="button"
          accessibilityLabel={
            copyLabel || t('settings.sparkInfo.copyA11y', { label })
          }
          style={styles.copyButton}
        >
          <ThemeIcon
            redesign
            iconName="Copy"
            size={16}
            colorOverride={tokens.muted}
          />
        </TouchableOpacity>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  label: { flexGrow: 0, flexShrink: 1 },
  value: {
    flex: 1,
    minWidth: 0,
    textAlign: 'right',
    fontFamily: FONT.mono,
    ...TYPE.hint,
    includeFontPadding: false,
  },
  wrapRow: {
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    rowGap: 2,
    paddingVertical: 10,
  },

  wrapValue: { flex: 0, flexGrow: 1, flexShrink: 1, flexBasis: 'auto' },
  dustValueRight: { textAlign: 'right' },
  dustValueText: {
    fontFamily: FONT.mono,
    ...TYPE.hint,
    includeFontPadding: false,
  },
  valueText: {
    fontFamily: FONT.Title_Regular,
    ...TYPE.body,
  },
  copyButton: {
    width: 44,
    height: 44,
    marginRight: -12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  copyButtonFull: {
    flex: 1,
    alignItems: 'center',
    flexDirection: 'row',
    gap: 12,
  },
  stacked: { paddingVertical: 14 },
  stackedLabel: { ...TYPE.body },
  stackedValue: { ...TYPE.label, marginTop: 2 },
});
