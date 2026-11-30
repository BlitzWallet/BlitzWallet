import { StyleSheet, View } from 'react-native';
import ThemeIcon from '../../../functions/CustomElements/themeIcon';
import GetThemeColors from '../../../hooks/themeColors';

// Status disc for the result screen; the glyph is half the disc. Redesign icon.
const KINDS = {
  success: { disc: 'accent', icon: 'Check', glyph: 'onAccent' },
  pending: { disc: 'surface', icon: 'Clock', glyph: 'ink' },
  error: { disc: 'dangerFill', icon: 'X', glyph: 'onAccent' },
  warn: { disc: 'warnBg', icon: 'CircleAlert', glyph: 'warn' },
};

export default function StatusMark({ kind = 'success', size = 22 }) {
  const { tokens } = GetThemeColors();
  const spec = KINDS[kind] || KINDS.success;
  return (
    <View
      style={[
        styles.disc,
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: tokens[spec.disc],
        },
      ]}
    >
      <ThemeIcon
        redesign
        iconName={spec.icon}
        size={Math.round(size * 0.5)}
        colorOverride={tokens[spec.glyph]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  disc: { alignItems: 'center', justifyContent: 'center' },
});
