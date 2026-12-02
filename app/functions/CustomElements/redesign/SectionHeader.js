import { StyleSheet, View } from 'react-native';
import { TYPE } from '../../../constants';
import { useTheme } from '../../../../context-store/theme';
import { DustText } from './DustChevron';

// 14/400 muted, 24 above (SHARED §1.3, SHARED_FINDINGS I.8). `right` adds a
// trailing control (D284 pencil); `first` drops the top margin to the design's
// 16 after a top bar.
// `titleDustAmount`: amount text inside `title` that is sub-cent fiat shown
// as 0.01.
export default function SectionHeader({
  title,
  right,
  first = false,
  style,
  titleDustAmount,
}) {
  const { tokens } = useTheme();
  return (
    <View
      style={[
        styles.row,
        first ? styles.first : styles.spaced,
        !!right && styles.withRight,
        style,
      ]}
    >
      <DustText
        text={title}
        styles={[styles.header, { color: tokens.muted }]}
        amount={titleDustAmount}
        isDust={!!titleDustAmount}
      />
      {right}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginHorizontal: 4,
    gap: 12,
  },
  spaced: { marginTop: 24, marginBottom: 8 },
  first: { marginTop: 16, marginBottom: 8 },
  withRight: { minHeight: 44, marginBottom: 8 },
  header: {
    ...TYPE.label,
    includeFontPadding: false,
    flexShrink: 1,
  },
});
