import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { fadeMs, useReducedMotion } from '../../../constants/motion';
import { useSwipeDust } from './AmountDust';
import { clearDustHandoff, setDustHandoff } from './dustModel';

// Commit motion shared by the send review screens. `sending` false->true: rows
// fade down, the to-line becomes "Sending to", the amount scatters to dust (or
// dims when reduced motion) and the dust hand-off to ConfirmTxPage is stored.
// true->false (send failed, screen stays): all reverse and the dust condenses
// back. The page wires the returned styles, `onHeroLayout` on the hero View,
// `dustProps` on <AmountDust> and `swipeProgress` on the slider.
export default function useSendCommitMotion(sending, amountText) {
  const reduced = useReducedMotion();
  const wasSending = useRef(false);
  const [dustMode, setDustMode] = useState(null); // null | 'scrub' | 'scatter' | 'condense'
  const [amountBox, setAmountBox] = useState(null);
  const rowsOut = useSharedValue(0); // 0 = review, 1 = sending
  const toOut = useSharedValue(0);
  const toIn = useSharedValue(0);
  const heroOpacity = useSharedValue(1);
  const swipeProgress = useSharedValue(0);
  useSwipeDust(swipeProgress, setDustMode, !reduced);

  useEffect(() => {
    const was = wasSending.current;
    wasSending.current = sending;
    if (was === sending) return;
    const slide = reduced ? fadeMs : 200;
    const ease = { duration: slide, easing: Easing.out(Easing.cubic) };
    if (sending) {
      rowsOut.value = withTiming(1, ease);
      toOut.value = withTiming(1, { duration: reduced ? fadeMs : 150 });
      toIn.value = withTiming(1, { duration: slide });
      if (reduced) {
        heroOpacity.value = withTiming(0.4, { duration: fadeMs });
      } else {
        setDustMode('scatter');
      }
      setDustHandoff({
        text: amountText,
        startedAt: Date.now(),
        box: amountBox,
      });
    } else {
      clearDustHandoff();
      rowsOut.value = withTiming(0, ease);
      toOut.value = withTiming(0, { duration: slide });
      toIn.value = withTiming(0, { duration: reduced ? fadeMs : 150 });
      if (dustMode === 'scatter') {
        setDustMode('condense');
      } else {
        heroOpacity.value = withTiming(1, { duration: fadeMs });
      }
    }
  }, [sending]);

  const onReady = useCallback(() => {
    heroOpacity.value = 0;
  }, []);
  // The dust stays mounted (idle) and keeps drawing the amount.
  const onDone = useCallback(() => setDustMode(null), []);

  const onHeroLayout = useCallback(e => {
    const { width, height } = e.nativeEvent.layout;
    setAmountBox(b =>
      b && b.width === width && b.height === height ? b : { width, height },
    );
  }, []);

  const rowsStyle = useAnimatedStyle(() => ({
    opacity: 1 - rowsOut.value,
    transform: [{ translateY: reduced ? 0 : 8 * rowsOut.value }],
  }));
  const toLineStyle = useAnimatedStyle(() => ({ opacity: 1 - toOut.value }));
  const sendingToStyle = useAnimatedStyle(() => ({ opacity: toIn.value }));
  const heroStyle = useAnimatedStyle(() => ({ opacity: heroOpacity.value }));

  return {
    reduced,
    swipeProgress,
    onHeroLayout,
    rowsStyle,
    toLineStyle,
    sendingToStyle,
    heroStyle,
    dustProps: {
      mode: dustMode,
      progress: swipeProgress,
      text: amountText,
      box: amountBox,
      onReady,
      onDone,
    },
  };
}
