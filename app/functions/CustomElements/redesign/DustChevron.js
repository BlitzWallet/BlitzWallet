import { StyleSheet } from 'react-native';
import ThemeText from '../textTheme';

// The "<" glyph in our Poppins files is redrawn as a Lucide-style chevron (see
// scripts/add-dust-chevron-glyph.py), so the "less than" marker before a
// sub-cent amount (shown as 0.01) is plain text and must render in Poppins.
export const DUST_PREFIX = '<';

// Puts DUST_PREFIX right before `amount` wherever the locale put it in `text`,
// or at the start when `amount` is missing or not found.
export function withDustPrefix(text, amount, isDust) {
  if (!isDust || (typeof text !== 'string' && typeof text !== 'number')) {
    return text;
  }
  const str = String(text);
  const at = amount ? str.indexOf(amount) : -1;
  if (at < 0) return `${DUST_PREFIX}${str}`;
  return `${str.slice(0, at)}${DUST_PREFIX}${str.slice(at)}`;
}

// A sentence with a USD amount in it ("Available: $0.01 · from Savings").
export function DustText({
  text,
  amount,
  isDust,
  variant,
  styles,
  style,
  numberOfLines,
  ellipsizeMode,
  adjustsFontSizeToFit,
  minimumFontScale,
}) {
  return (
    <ThemeText
      variant={variant}
      content={withDustPrefix(text, amount, isDust)}
      styles={style ? StyleSheet.flatten([style, styles]) : styles}
      CustomNumberOfLines={numberOfLines}
      CustomEllipsizeMode={ellipsizeMode}
      adjustsFontSizeToFit={adjustsFontSizeToFit}
      minimumFontScale={minimumFontScale}
    />
  );
}
