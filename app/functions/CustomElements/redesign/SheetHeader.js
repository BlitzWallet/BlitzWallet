import { StyleSheet, View } from 'react-native';
import ThemeText from '../textTheme';
import { DustText } from './DustChevron';
import { FONT, TYPE } from '../../../constants';
import { useTheme } from '../../../../context-store/theme';

// Half modal title block: 20/26 Medium title, optional 15/22 muted sub, 16 to
// the first content block. Sets no width: the shell owns the 20 gutter.
// Top margin: `first` = 20 under the grab handle, `afterIcon` = 16 under a
// Disc, neither = 4 under a TopBar or back button.
export default function SheetHeader({
  title,
  sub,
  first = false,
  afterIcon = false,
  centered = false,
  // Amount text inside `sub` that is sub-cent fiat shown as 0.01.
  subDustAmount,
}) {
  const { tokens } = useTheme();
  return (
    <View
      style={[
        styles.container,
        first && styles.first,
        afterIcon && styles.afterIcon,
      ]}
    >
      <ThemeText
        styles={[styles.title, centered && styles.centered]}
        content={title}
      />
      {!!sub && (
        <DustText
          variant={'body'}
          styles={[
            styles.sub,
            { color: tokens.muted },
            centered && styles.centered,
          ]}
          style={centered && styles.centeredRow}
          text={sub}
          amount={subDustAmount}
          isDust={!!subDustAmount}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { marginTop: 4, marginBottom: 16 },
  first: { marginTop: 20 },
  afterIcon: { marginTop: 16 },
  title: {
    fontFamily: FONT.Title_Medium,
    ...TYPE.section,
    includeFontPadding: false,
  },
  sub: { marginTop: 4 },
  centered: { textAlign: 'center' },
  centeredRow: { alignSelf: 'center' },
});
