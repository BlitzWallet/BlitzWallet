import { PixelRatio } from 'react-native';
import { AlphaType, ColorType, Skia } from '@shopify/react-native-skia';

// The family AmountDust registers Poppins-Medium under.
export const DUST_FAMILY = 'DustAmount';

// The amount as one SkParagraph: HarfBuzz shaping and Unicode bidi using
// Poppins-Medium (which includes all supported currency symbols directly so
// AmountHero and AmountDust render identical glyphs/metrics across iOS and
// Android without relying on OS font fallback).
export function makeAmountParagraph(
  text,
  provider,
  fontSize,
  letterSpacing,
  color,
  fontFamilies = [DUST_FAMILY],
) {
  const p = Skia.ParagraphBuilder.Make({}, provider)
    .pushStyle({
      fontFamilies,
      fontSize,
      letterSpacing,
      color: Skia.Color(color),
    })
    .addText(text)
    .build();
  p.layout(1e5); // one line, however long the amount
  return p;
}

// The paragraph's ink when painted at (x, y), rasterised once at device
// resolution (a shaped paragraph exposes no glyph outlines).
// image/rect: that raster, placed on whole device pixels, to draw it as is.
// inked(px, py): the pixel under the point is at least half covered, the
// raster stand-in for Path.contains. bounds: the box of any coverage.
export function rasterInk(paragraph, x, y) {
  const s = PixelRatio.get();
  const pad = Math.ceil(paragraph.getHeight() / 2); // ink past the line box
  const ox = Math.floor((x - pad) * s) / s;
  const oy = Math.floor((y - pad) * s) / s;
  const w = Math.ceil((x - ox + paragraph.getMaxIntrinsicWidth() + pad) * s);
  const h = Math.ceil((y - oy + paragraph.getHeight() + pad) * s);
  const surface = Skia.Surface.Make(w, h);
  const canvas = surface.getCanvas();
  canvas.scale(s, s);
  paragraph.paint(canvas, x - ox, y - oy);
  const image = surface.makeImageSnapshot();
  const px =
    image.readPixels(0, 0, {
      width: w,
      height: h,
      colorType: ColorType.RGBA_8888,
      alphaType: AlphaType.Premul,
    }) ?? [];
  let x0 = w;
  let y0 = h;
  let x1 = -1;
  let y1 = -1;
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++)
      if (px[(j * w + i) * 4 + 3]) {
        if (i < x0) x0 = i;
        if (i > x1) x1 = i;
        if (j < y0) y0 = j;
        if (j > y1) y1 = j;
      }
  return {
    image,
    rect: { x: ox, y: oy, width: w / s, height: h / s },
    bounds:
      x1 < 0
        ? null
        : {
            x: ox + x0 / s,
            y: oy + y0 / s,
            width: (x1 - x0 + 1) / s,
            height: (y1 - y0 + 1) / s,
          },
    touchesEdge: x1 >= 0 && (!x0 || !y0 || x1 === w - 1 || y1 === h - 1),
    inked: (X, Y) => {
      const i = Math.floor((X - ox) * s);
      const j = Math.floor((Y - oy) * s);
      return (
        i >= 0 && j >= 0 && i < w && j < h && px[(j * w + i) * 4 + 3] >= 128
      );
    },
  };
}
