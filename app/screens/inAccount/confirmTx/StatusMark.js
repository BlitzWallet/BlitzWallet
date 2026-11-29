import { StyleSheet, View } from 'react-native';
import ThemeIcon from '../../../functions/CustomElements/themeIcon';
import GetThemeColors from '../../../hooks/themeColors';

// 22 pt status disc for the result screen. Glyph is 14 pt, redesign icon.
const KINDS = {
  success: { disc: 'accent', icon: 'Check', glyph: 'onAccent' },
  pending: { disc: 'disc', icon: 'Clock', glyph: 'ink' },
  error: { disc: 'dangerFill', icon: 'X', glyph: 'onAccent' },
  warn: { disc: 'warnBg', icon: 'CircleAlert', glyph: 'warn' },
};

export default function StatusMark({ kind = 'success' }) {
  const { tokens } = GetThemeColors();
  const spec = KINDS[kind] || KINDS.success;
  return (
    <View style={[styles.disc, { backgroundColor: tokens[spec.disc] }]}>
      <ThemeIcon
        redesign
        iconName={spec.icon}
        size={14}
        colorOverride={tokens[spec.glyph]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  disc: {
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
