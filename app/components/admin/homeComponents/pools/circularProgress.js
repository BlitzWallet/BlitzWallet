import { useMemo, useRef, useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import { ThemeText } from '../../../../functions/CustomElements';
import { FONT, SIZES } from '../../../../constants';
import { withDustPrefix } from '../../../../functions/CustomElements/redesign/DustChevron';
import GetThemeColors from '../../../../hooks/themeColors';
import Animated, {
  useSharedValue,
  useAnimatedProps,
  withTiming,
  Easing,
  cancelAnimation,
} from 'react-native-reanimated';
import ThemeIcon from '../../../../functions/CustomElements/themeIcon';
import { useTranslation } from 'react-i18next';
import { useReducedMotion } from '../../../../constants/motion';

const AnimatedCircle = Animated.createAnimatedComponent(Circle);

/**
 * Circular progress ring component for pool progress display.
 * Goals are NOT caps — the ring fills to 100% max but the text shows actual amount.
 *
 * @param {number} current - Current amount in sats
 * @param {number} goal - Goal amount in sats
 * @param {number} size - Diameter of the circle (default 120)
 * @param {number} strokeWidth - Width of the progress stroke (default 6)
 * @param {string} centerText - Optional override text for center
 * @param {boolean} showPercentage - Show percentage instead of amounts
 * @param {boolean} useFillAnimation - Show fill animation
 * @param {boolean} showConfirmed - Show goal met
 */
export default function CircularProgress({
  current = 0,
  goal = 0,
  size = 120,
  strokeWidth = 6,
  centerText,
  showPercentage = false,
  fundedAmount,
  // Funded amount above zero but under one cent reads <0.01.
  fundedDust = false,
  goalAmount,
  useAltBackground = false,
  useFillAnimation = false,
  showConfirmed = false,
  trackColor: trackColorOverride,
}) {
  const { t } = useTranslation();
  const { backgroundOffset, backgroundColor, tokens } = GetThemeColors();
  const reduced = useReducedMotion();
  const animatedPercentage = useSharedValue(0);
  const isInitialLoadRef = useRef(true);

  const { percentage, displayText } = useMemo(() => {
    const pct = goal > 0 ? (current / goal) * 100 : 0;
    // Cap visual at 100% but show real percentage
    const visualPct = Math.min(pct, 100);

    let text = centerText;
    if (!text) {
      if (showPercentage) {
        text = `${Math.round(pct)}%`;
      }
    }

    return { percentage: visualPct, displayText: text };
  }, [current, goal, centerText, showPercentage]);

  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;

  const progressColor = tokens.accent;
  const trackColor =
    trackColorOverride ||
    (useAltBackground ? backgroundColor : backgroundOffset);

  useEffect(() => {
    let timer;
    if (useFillAnimation) {
      timer = setTimeout(
        () => {
          animatedPercentage.value = reduced
            ? percentage
            : withTiming(percentage, {
                duration: 600,
                easing: Easing.out(Easing.cubic),
              });
        },
        isInitialLoadRef.current ? 150 : 0,
      );
      isInitialLoadRef.current = false;
    } else {
      animatedPercentage.value = percentage;
    }
    return () => {
      clearTimeout(timer);
      cancelAnimation(animatedPercentage);
    };
  }, [percentage]);

  const animatedProps = useAnimatedProps(() => {
    const strokeDashoffset =
      circumference - (animatedPercentage.value / 100) * circumference;

    return {
      strokeDashoffset,
    };
  });

  return (
    <View style={[styles.container, { width: size, height: size }]}>
      <Svg width={size} height={size}>
        {/* Background track */}
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          stroke={trackColor}
          strokeWidth={strokeWidth}
          fill="none"
        />
        {/* Progress arc */}
        {percentage > 0 && (
          <AnimatedCircle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            stroke={progressColor}
            strokeWidth={strokeWidth}
            fill="none"
            strokeDasharray={circumference}
            animatedProps={animatedProps}
            strokeLinecap="round"
            transform={`rotate(-90 ${size / 2} ${size / 2})`}
          />
        )}
      </Svg>
      {showConfirmed ? (
        <View style={[styles.centerTextContainer, { padding: 30 }]}>
          <ThemeIcon
            size={size / 2}
            strokeWidth={strokeWidth}
            iconName={'Check'}
          />
        </View>
      ) : !showPercentage ? (
        <View style={[styles.centerTextContainer, { padding: 30 }]}>
          <ThemeText
            CustomNumberOfLines={1}
            adjustsFontSizeToFit={true}
            minimumFontScale={0.6}
            styles={styles.fundeedAmount}
            content={withDustPrefix(fundedAmount, null, fundedDust)}
          />
          <ThemeText
            CustomNumberOfLines={1}
            adjustsFontSizeToFit={true}
            minimumFontScale={0.6}
            styles={styles.goalAmount}
            content={t('wallet.pools.ofAmount', { amount: goalAmount })}
          />
        </View>
      ) : (
        <View style={[styles.centerTextContainer, { padding: 5 }]}>
          <ThemeText
            CustomNumberOfLines={1}
            adjustsFontSizeToFit={true}
            minimumFontScale={0.6}
            styles={styles.centerText}
            content={displayText}
          />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    justifyContent: 'center',
    alignItems: 'center',
    position: 'relative',
  },
  centerTextContainer: {
    position: 'absolute',
    justifyContent: 'center',
    alignItems: 'center',
    width: '100%',
    flexShrink: 1,
  },
  fundeedAmount: {
    fontSize: SIZES.xxLarge,
    fontFamily: FONT.Title_Medium,
    textAlign: 'center',
    includeFontPadding: false,
    flexShrink: 1,
  },
  goalAmount: {
    fontSize: SIZES.small,
    opacity: 0.8,
    includeFontPadding: false,
    textAlign: 'center',
    flexShrink: 1,
  },
  centerText: {
    width: '100%',
    fontSize: SIZES.small,
    textAlign: 'center',
    flexShrink: 1,
  },
});
