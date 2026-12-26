import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  FadeIn,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { FONT, TYPE } from '../../../../constants';
import { fadeMs, useReducedMotion } from '../../../../constants/motion';
import { useTheme } from '../../../../../context-store/theme';
import { ThemeText } from '../../../../functions/CustomElements';
import ThemeIcon from '../../../../functions/CustomElements/themeIcon';
import Spinner from '../../../../functions/CustomElements/redesign/Spinner';

const NODE = 36;

// The stages of a payment, top to bottom. stages: [{ key,
// state: 'done' | 'active' | 'todo', title, sub, time, extra }]
export default function PayoutTimeline({ stages, style }) {
  const { tokens } = useTheme();
  return (
    <View style={[styles.card, { backgroundColor: tokens.surface }, style]}>
      {stages.map((stage, index) => {
        const isLast = index === stages.length - 1;
        const active = stage.state === 'active';
        return (
          <View
            key={stage.key}
            style={styles.stage}
            accessible
            accessibilityState={{
              checked: stage.state === 'done',
              busy: active,
            }}
            accessibilityLabel={[stage.title, stage.sub, stage.time]
              .filter(Boolean)
              .join(', ')}
          >
            <View style={styles.rail}>
              <Node state={stage.state} />
              {!isLast && <Line done={stage.state === 'done'} />}
            </View>
            <View style={[styles.texts, !isLast && styles.gap]}>
              <View style={styles.head}>
                <ThemeText
                  content={stage.title}
                  styles={[
                    styles.title,
                    active && styles.titleActive,
                    stage.state === 'todo' && { color: tokens.muted },
                  ]}
                />
                {!!stage.time && (
                  <ThemeText variant="hint" content={stage.time} />
                )}
              </View>
              {!!stage.sub && <ThemeText variant="hint" content={stage.sub} />}
              {stage.extra}
            </View>
          </View>
        );
      })}
    </View>
  );
}

function Node({ state }) {
  const { tokens } = useTheme();
  if (state === 'done')
    return (
      <Animated.View
        key="done"
        entering={FadeIn.duration(fadeMs * 2)}
        style={[styles.node, { backgroundColor: tokens.accent }]}
      >
        <ThemeIcon
          iconName="Check"
          size={18}
          strokeWidth={3}
          colorOverride={tokens.onAccent}
        />
      </Animated.View>
    );
  if (state === 'active')
    return (
      <View style={styles.node}>
        <Spinner
          size={NODE}
          strokeWidth={3}
          duration={2400}
          trackColor={tokens.accentPastel}
          style={styles.layer}
        />
        <View style={[styles.core, { backgroundColor: tokens.accent }]} />
      </View>
    );
  return (
    <View style={[styles.node, { backgroundColor: tokens.disc }]}>
      <View style={[styles.dot, { backgroundColor: tokens.muted }]} />
    </View>
  );
}

// Fills when its stage completes while the screen is open.
function Line({ done }) {
  const { tokens } = useTheme();
  const reduced = useReducedMotion();
  const drawn = useSharedValue(done ? 1 : 0);
  useEffect(() => {
    drawn.value = withTiming(done ? 1 : 0, { duration: reduced ? 0 : 500 });
  }, [done, reduced, drawn]);
  const fill = useAnimatedStyle(() => ({ height: `${drawn.value * 100}%` }));
  return (
    <View style={[styles.line, { backgroundColor: tokens.disc }]}>
      <Animated.View style={[{ backgroundColor: tokens.accent }, fill]} />
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 28, padding: 24 },
  stage: { flexDirection: 'row', gap: 16 },
  rail: { width: NODE, alignItems: 'center' },
  node: {
    width: NODE,
    height: NODE,
    borderRadius: NODE / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  layer: { position: 'absolute', top: 0, left: 0 },
  core: { width: 12, height: 12, borderRadius: 6 },
  dot: { width: 8, height: 8, borderRadius: 4, opacity: 0.4 },
  line: {
    flex: 1,
    width: 3,
    minHeight: 16,
    marginVertical: 4,
    borderRadius: 1.5,
    overflow: 'hidden',
  },
  texts: { flex: 1, minHeight: NODE, paddingTop: 6 },
  gap: { paddingBottom: 12 },
  head: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    gap: 12,
  },
  title: { flexShrink: 1, includeFontPadding: false },
  titleActive: { fontFamily: FONT.Title_Medium },
});
