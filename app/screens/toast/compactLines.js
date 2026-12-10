export const COMPACT_PAD_Y = 16;
export const COMPACT_LINE_HEIGHT = 20;

// Lines come from the laid-out height (same on native and web; onTextLayout is
// unavailable on RNW). `fontScale` is the system text scale: line height grows
// with it, so divide it out.
export const linesFromHeight = (height, fontScale = 1) =>
  Math.max(
    1,
    Math.round(
      (height - COMPACT_PAD_Y * 2) / (COMPACT_LINE_HEIGHT * fontScale),
    ),
  );
