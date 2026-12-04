import { StyleSheet, View } from 'react-native';
import { TYPE } from '../../../constants';
import { useTheme } from '../../../../context-store/theme';
import ThemeText from '../textTheme';
import ThemeIcon from '../themeIcon';
import { RowShell } from './ListRow';
import Spinner from './Spinner';
import { DustText } from './DustChevron';

// Radio row: 24 radio, off = 2 px `grab` ring, on = accent + white check
// 14 / stroke 3 (SHARED_FINDINGS C5).
export default function PickRow({
  title,
  sub,
  lead,
  selected,
  onPress,
  minHeight = 56,
  paddingVertical = 12,
  titleStyle,
  saving = false,
  // Sub amount above zero but under one cent (USD) reads "0.01" with a
  // "<" prefix before `subAmount` (the amount text inside `sub`).
  subDust = false,
  subAmount,
}) {
  const { tokens } = useTheme();
  return (
    <RowShell
      onPress={onPress}
      lead={lead}
      minHeight={minHeight}
      paddingVertical={paddingVertical}
      accessibilityLabel={title}
      accessibilityRole="radio"
      accessibilityState={{ checked: !!selected, busy: saving }}
      trailing={
        <View
          style={[
            styles.radio,
            saving
              ? styles.radioSaving
              : selected
              ? { backgroundColor: tokens.accent }
              : { borderWidth: 2, borderColor: tokens.grab },
          ]}
        >
          {saving ? (
            <Spinner size="small" />
          ) : (
            selected && (
              <ThemeIcon
                iconName="Check"
                size={14}
                strokeWidth={3}
                colorOverride={tokens.onAccent}
              />
            )
          )}
        </View>
      }
    >
      <View style={styles.texts}>
        <ThemeText
          variant="body"
          content={title}
          styles={[styles.title, titleStyle]}
        />
        {!!sub && (
          <DustText
            variant="hint"
            text={sub}
            amount={subAmount}
            isDust={subDust}
          />
        )}
      </View>
    </RowShell>
  );
}

const styles = StyleSheet.create({
  texts: { flex: 1 },
  title: { ...TYPE.rowTitle },
  radioSaving: { borderWidth: 0, backgroundColor: 'transparent' },
  radio: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
