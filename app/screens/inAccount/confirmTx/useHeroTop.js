import { useWindowDimensions } from 'react-native';

// Gap from the bottom of the TopBar slot to the top of the hero amount. Review
// and result screens share it so the amount does not move between them.
export default function useHeroTop() {
  const { height } = useWindowDimensions();
  return Math.min(128, Math.max(56, Math.round(height * 0.15)));
}
