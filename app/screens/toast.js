import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  AccessibilityInfo,
  Platform,
  StyleSheet,
  View,
  useWindowDimensions,
} from 'react-native';
import Animated, {
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { useTranslation } from 'react-i18next';
import { fadeMs, useReducedMotion } from '../constants/motion';
import { makeShadow } from '../constants/theme';
import { useGlobalInsets } from '../../context-store/insetsProvider';
import { useGlobalThemeContext } from '../../context-store/theme';
import { holdFor, useToast } from '../../context-store/toastManager';
import GetThemeColors from '../hooks/themeColors';
import CompactToastContent from './toast/CompactToastContent';

const SPRING = { stiffness: 500, damping: 32, mass: 1 };
const EXIT_MS = 260;
const LEAVE_MS = 120;
const PILL = { w: 120, h: 36, r: 18 };
const CARD = { h: 220, r: 36, top: 0, maxW: 440 };
const COMPACT = { h: 52, wrappedMinH: 76, r: 26 };
const REVEAL_EASE = Easing.out(Easing.cubic);

export const REVEAL_DELAYS = {
  icon: 110,
  label: 170,
  amount: 220,
  status: 360,
};
const COMPACT_REVEAL_DELAY = 110;

function ToastLayer({
  toast,
  leaving,
  exiting,
  ready,
  reduced,
  layerWidth,
  renderContent,
  onMeasure,
  onGone,
}) {
  const isPayment = toast.kind === 'payment';
  // Payment rows reveal themselves (staggered); compact reveals as one unit.
  const reveal = useSharedValue(isPayment ? 1 : 0);
  const rise = useSharedValue(isPayment || reduced ? 0 : 6);
  const fade = useSharedValue(1);

  useEffect(() => {
    if (isPayment || !ready || leaving) return;
    if (reduced) {
      reveal.value = withTiming(1, {
        duration: fadeMs,
        reduceMotion: ReduceMotion.Never,
      });
      return;
    }
    reveal.value = withDelay(
      COMPACT_REVEAL_DELAY,
      withTiming(1, { duration: 200, easing: REVEAL_EASE }),
    );
    rise.value = withDelay(
      COMPACT_REVEAL_DELAY,
      withTiming(0, { duration: 200, easing: REVEAL_EASE }),
    );
  }, [ready, leaving, isPayment, reduced, reveal, rise]);

  useEffect(() => {
    if (!leaving && !exiting) return;
    // Exit: content fades over the first 45% of the shape's 260ms.
    const duration = reduced ? fadeMs : leaving ? LEAVE_MS : EXIT_MS * 0.45;
    fade.value = withTiming(
      0,
      { duration, reduceMotion: ReduceMotion.Never },
      finished => {
        if (finished && leaving) scheduleOnRN(onGone, toast.id);
      },
    );
  }, [leaving, exiting, reduced, fade, onGone, toast.id]);

  const style = useAnimatedStyle(() => ({
    opacity: reveal.value * fade.value,
    transform: [{ translateY: rise.value }],
  }));

  return (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.layer,
        {
          width: layerWidth,
          marginLeft: -layerWidth / 2,
          // No bottom: a definite height would cap the title's text measure.
          ...(isPayment ? { height: CARD.h } : null),
        },
        style,
      ]}
    >
      {isPayment ? (
        renderContent(toast, { revealDelays: REVEAL_DELAYS, reduced })
      ) : (
        <CompactToastContent
          toast={toast}
          maxWidth={layerWidth}
          onMeasure={onMeasure}
        />
      )}
    </Animated.View>
  );
}

export function ToastHost({ renderContent }) {
  const { current, removeToast, hideToast } = useToast();
  const { topPadding } = useGlobalInsets();
  const { width: screenWidth } = useWindowDimensions();
  const { tokens } = GetThemeColors();
  const { mode } = useGlobalThemeContext();
  const { t } = useTranslation();
  const reduced = useReducedMotion();

  const cardWidth = Math.min(screenWidth - 16, CARD.maxW);
  const compactTop = topPadding === 0 ? 10 : topPadding;

  const w = useSharedValue(PILL.w);
  const h = useSharedValue(PILL.h);
  const r = useSharedValue(PILL.r);
  const top = useSharedValue(compactTop);
  const opacity = useSharedValue(0);
  const dragY = useSharedValue(0);
  // Worklets can't read React refs, so the gesture reads the id from here.
  const idSV = useSharedValue(null);

  const [layers, setLayers] = useState([]);
  const [measure, setMeasure] = useState(null);
  const visibleRef = useRef(false);
  const openedIdRef = useRef(null);
  const currentIdRef = useRef(null);
  const timerRef = useRef(null);
  currentIdRef.current = current?.id ?? null;
  useEffect(() => {
    idSV.value = current?.id ?? null;
  }, [current?.id, idSV]);

  const clearTimer = useCallback(() => {
    clearTimeout(timerRef.current);
    timerRef.current = null;
  }, []);
  useEffect(() => clearTimer, [clearTimer]);

  // Layers: the incoming toast on top, the previous one fading out.
  useEffect(() => {
    if (!current) return;
    setLayers(prev => {
      if (prev.some(l => l.toast.id === current.id)) return prev;
      const leaving = prev.map(l => ({ ...l, leaving: true }));
      return [...leaving.slice(-1), { toast: current, leaving: false }];
    });
  }, [current?.id]);

  const onGone = useCallback(id => {
    setLayers(prev => prev.filter(l => l.toast.id !== id));
  }, []);

  const onMeasure = useCallback(m => {
    setMeasure(prev =>
      prev &&
      prev.width === m.width &&
      prev.height === m.height &&
      prev.id === currentIdRef.current
        ? prev
        : { ...m, id: currentIdRef.current },
    );
  }, []);

  // The shape's end state for the current toast (null until compact content is measured).
  const target = useMemo(() => {
    if (!current) return null;
    if (current.kind === 'payment') {
      return { w: cardWidth, h: CARD.h, r: CARD.r, top: compactTop, lines: 1 };
    }
    if (!measure || measure.id !== current.id) return null;
    return {
      w: Math.min(measure.width, cardWidth),
      h:
        measure.lines > 1
          ? Math.max(COMPACT.wrappedMinH, measure.height)
          : COMPACT.h,
      r: COMPACT.r,
      top: compactTop,
      lines: measure.lines,
    };
  }, [current, measure, cardWidth, compactTop]);

  // Open / retarget the shape.
  useEffect(() => {
    if (!current || !target || current.exiting) return;
    const isNew = openedIdRef.current !== current.id;
    const wasVisible = visibleRef.current;
    openedIdRef.current = current.id;
    visibleRef.current = true;

    if (isNew) {
      clearTimer();
      const id = current.id;
      timerRef.current = setTimeout(
        () => hideToast(id),
        holdFor(current, target.lines),
      );
      if (current.kind !== 'payment') {
        AccessibilityInfo.announceForAccessibility?.(t(current.title));
      }
    }

    if (reduced) {
      w.value = target.w;
      h.value = target.h;
      r.value = target.r;
      top.value = target.top;
      dragY.value = 0;
      if (!wasVisible || isNew) {
        opacity.value = withTiming(1, {
          duration: fadeMs,
          reduceMotion: ReduceMotion.Never,
        });
      }
      return;
    }

    const spring = to =>
      withSpring(to, { ...SPRING, reduceMotion: ReduceMotion.Never });
    if (!wasVisible) {
      w.value = PILL.w;
      h.value = PILL.h;
      r.value = PILL.r;
      top.value = compactTop;
      dragY.value = 0;
      opacity.value = withTiming(1, { duration: 60 });
      w.value = withDelay(60, spring(target.w));
      h.value = withDelay(60, spring(target.h));
      r.value = withDelay(60, spring(target.r));
      top.value = withDelay(60, spring(target.top));
    } else {
      // Retarget from wherever the shape is now (also cancels an exit in flight).
      if (isNew) {
        opacity.value = withTiming(1, { duration: 80 });
        // A swipe-away in flight leaves dragY off-screen: bring it back.
        dragY.value = spring(0);
      }
      w.value = spring(target.w);
      h.value = spring(target.h);
      r.value = spring(target.r);
      top.value = spring(target.top);
    }
  }, [current?.id, target?.w, target?.h, target?.r, target?.top, reduced]);

  const onExitDone = useCallback(
    id => {
      if (currentIdRef.current !== id) return;
      visibleRef.current = false;
      openedIdRef.current = null;
      dragY.value = 0;
      setLayers([]);
      setMeasure(null);
      removeToast(id);
    },
    [dragY, removeToast],
  );

  // Exit: shape shrinks back into the pill, then fades.
  useEffect(() => {
    if (!current?.exiting) return;
    clearTimer();
    const id = current.id;
    if (reduced) {
      opacity.value = withTiming(
        0,
        { duration: fadeMs, reduceMotion: ReduceMotion.Never },
        finished => {
          if (finished) scheduleOnRN(onExitDone, id);
        },
      );
      return;
    }
    const ease = {
      duration: EXIT_MS,
      easing: Easing.in(Easing.cubic),
      reduceMotion: ReduceMotion.Never,
    };
    w.value = withTiming(PILL.w, ease);
    h.value = withTiming(PILL.h, ease);
    r.value = withTiming(PILL.r, ease);
    top.value = withTiming(compactTop, ease);
    dragY.value = withTiming(0, ease);
    opacity.value = withDelay(
      EXIT_MS * 0.75,
      withTiming(
        0,
        { duration: EXIT_MS * 0.25, reduceMotion: ReduceMotion.Never },
        finished => {
          if (finished) scheduleOnRN(onExitDone, id);
        },
      ),
    );
  }, [current?.exiting, current?.id]);

  const onFlingStart = useCallback(() => clearTimer(), [clearTimer]);

  const pan = useMemo(
    () =>
      Gesture.Pan()
        .activeOffsetY([-6, 6])
        .onUpdate(e => {
          if (reduced) return;
          const dy = e.translationY;
          dragY.value = dy < 0 ? dy : Math.pow(dy, 0.7);
        })
        .onEnd(e => {
          if (e.translationY < -24 || e.velocityY < -500) {
            scheduleOnRN(onFlingStart);
            const id = idSV.value;
            const done = finished => {
              if (finished) scheduleOnRN(onExitDone, id);
            };
            if (reduced) {
              opacity.value = withTiming(
                0,
                { duration: fadeMs, reduceMotion: ReduceMotion.Never },
                done,
              );
              return;
            }
            dragY.value = withTiming(-(h.value + top.value + 40), {
              duration: EXIT_MS,
              easing: Easing.out(Easing.cubic),
            });
            opacity.value = withTiming(0, { duration: EXIT_MS }, done);
          } else if (!reduced) {
            dragY.value = withSpring(0);
          }
        }),
    [reduced, onFlingStart, onExitDone],
  );

  const positionerStyle = useAnimatedStyle(() => ({
    top: top.value,
    opacity: opacity.value,
  }));
  const shapeStyle = useAnimatedStyle(() => ({
    width: w.value,
    height: h.value,
    borderRadius: r.value,
    transform: [{ translateY: dragY.value }],
  }));
  // Explicit size: an absoluteFill child collapses under an animated-size parent.
  const clipStyle = useAnimatedStyle(() => ({
    width: w.value,
    height: h.value,
    borderRadius: r.value,
  }));

  const shadow = useMemo(
    () =>
      mode === 'light'
        ? makeShadow('#15161A', 14, 0.14, 17)
        : makeShadow('#000000', 14, 0.45, 17),
    [mode],
  );

  if (!current && layers.length === 0) return null;

  return (
    <View pointerEvents="box-none" style={styles.root}>
      <Animated.View
        pointerEvents="box-none"
        style={[styles.positioner, positionerStyle]}
      >
        <GestureDetector gesture={pan}>
          <Animated.View
            accessibilityLiveRegion={
              Platform.OS === 'android' ? 'polite' : undefined
            }
            style={[{ backgroundColor: tokens.surface }, shadow, shapeStyle]}
          >
            <Animated.View style={[styles.clip, clipStyle]}>
              {layers.map(layer => (
                <ToastLayer
                  key={layer.toast.id}
                  toast={layer.toast}
                  leaving={layer.leaving}
                  exiting={!layer.leaving && !!current?.exiting}
                  ready={layer.toast.kind === 'payment' || target !== null}
                  reduced={reduced}
                  layerWidth={cardWidth}
                  renderContent={renderContent}
                  onMeasure={onMeasure}
                  onGone={onGone}
                />
              ))}
            </Animated.View>
            {/* Hairline ring: the drop shadow sits below, so without it the
                toast's edges vanish over same-colored controls. */}
            <Animated.View
              pointerEvents="none"
              style={[
                styles.clip,
                styles.ring,
                {
                  borderColor:
                    mode === 'light'
                      ? 'rgba(21,22,26,0.10)'
                      : 'rgba(255,255,255,0.12)',
                },
                clipStyle,
              ]}
            />
          </Animated.View>
        </GestureDetector>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { ...StyleSheet.absoluteFill, zIndex: 1000 },
  positioner: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
  },
  clip: { position: 'absolute', top: 0, left: 0, overflow: 'hidden' },
  ring: { borderWidth: 1 },
  layer: {
    position: 'absolute',
    top: 0,
    left: '50%',
    alignItems: 'center',
  },
});
