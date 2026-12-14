// Redesign motion constants (audit/IMPLEMENTATION_PLAN.md §10 T7).
// Presentation only: callers skip or shorten animations when
// useReducedMotion() is true (O-5); no logic may depend on it.
import { Platform } from 'react-native';
import { FadeIn, FadeOut, ReduceMotion } from 'react-native-reanimated';
export { useReducedMotion, ReduceMotion } from 'react-native-reanimated';

// Reanimated web leaves `animation-name` on an element after its entering
// animation ends. A covered screen is display:none, and CSS restarts the
// animation when it shows again, so every entering fade replayed on going
// back. Clear it once done (bubbles after Reanimated's own onanimationend).
// Exit clones (isDummy) are removed by Reanimated itself.
if (Platform.OS === 'web' && typeof document !== 'undefined') {
  document.addEventListener('animationend', e => {
    const el = e.target;
    if (!el.isDummy && el.style?.animationName === e.animationName) {
      el.style.animationName = '';
    }
  });
}

// Reduced-motion fade: the one crossfade duration (ms).
export const fadeMs = 150;
// Pass `reduced` from useReducedMotion(). Never-reduce so the fade itself plays.
export const enterAnim = (anim, reduced) =>
  reduced ? FadeIn.duration(fadeMs).reduceMotion(ReduceMotion.Never) : anim;
export const exitAnim = (anim, reduced) =>
  reduced ? FadeOut.duration(fadeMs).reduceMotion(ReduceMotion.Never) : anim;
// Navigation `animation:` option: 'none' stays, everything else fades.
export const screenAnimation = (name, reduced) =>
  name === 'none' || !reduced ? name : 'fade';

// Popups that dim the screen beneath instead of covering it.
export const DIM_ROUTES = [
  'AddOrDeleteContactImage',
  'ConfirmActionPage',
  'ConfirmDialog',
  'ConfirmLeaveChatGPT',
  'ConfirmSMSReceivePage',
  'ErrorScreen',
  'InformationPopup',
  'SkipCreateAccountPathMessage',
];
// Reduced motion: how long a covered screen waits before resetting under
// the next one. Longer than react-native-screens' Android transition (~400ms).
export const LEAVE_MS = 500;

export const sheetSpring = { damping: 30, stiffness: 300 };
export const digitSpring = { damping: 30, stiffness: 500 };
export const successPop = { damping: 18, stiffness: 260 };
export const pressScale = 0.98;

// No haptics in the redesign (OQ-7). Kept so call sites stay stable.
export function haptic(kind) {}
