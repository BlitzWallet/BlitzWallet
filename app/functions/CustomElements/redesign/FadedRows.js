import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useTheme } from '../../../../context-store/theme';
import CustomScrollView from '../scrollView';
import { RAMP, hex } from './TopFade';

const EDGE = 24;

// Detail rows that sit between a fixed hero and fixed bottom buttons. Hugs its
// content; when squeezed it scrolls, and only then fades the edge(s) with more
// content behind them. No padding needed above the buttons.
export default function FadedRows({ children, style }) {
  const { tokens } = useTheme();
  const [boxH, setBoxH] = useState(0);
  const [contentH, setContentH] = useState(0);
  const [atTop, setAtTop] = useState(true);
  const [atEnd, setAtEnd] = useState(false);
  const overflows = contentH - boxH > 1;
  const colors = RAMP.map(a => tokens.ground + hex(a));

  return (
    <View style={[styles.wrap, style]}>
      <CustomScrollView
        style={styles.scroll}
        onLayout={e => setBoxH(e.nativeEvent.layout.height)}
        onContentSizeChange={(_, h) => setContentH(h)}
        scrollEventThrottle={16}
        onScroll={e => {
          const { contentOffset, contentSize, layoutMeasurement } =
            e.nativeEvent;
          setAtTop(contentOffset.y <= 1);
          setAtEnd(
            contentOffset.y + layoutMeasurement.height >=
              contentSize.height - 1,
          );
        }}
      >
        {children}
      </CustomScrollView>
      {overflows && !atTop && (
        <LinearGradient
          pointerEvents="none"
          colors={colors}
          style={[styles.edge, styles.top]}
        />
      )}
      {overflows && !atEnd && (
        <LinearGradient
          pointerEvents="none"
          colors={[...colors].reverse()}
          style={[styles.edge, styles.bottom]}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flexShrink: 1, minHeight: 0 },
  scroll: { flexGrow: 0 },
  edge: { position: 'absolute', left: 0, right: 0, height: EDGE },
  top: { top: 0 },
  bottom: { bottom: 0 },
});
