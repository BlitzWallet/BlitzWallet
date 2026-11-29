import { useEffect, useMemo, useRef } from 'react';
import { useWindowDimensions } from 'react-native';
import {
  AlphaType,
  Atlas,
  Canvas,
  ColorType,
  Skia,
  useFont,
  useRSXformBuffer,
} from '@shopify/react-native-skia';
import {
  makeMutable,
  useFrameCallback,
  useSharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { MODES } from '../../../constants/themes';
import {
  DUST,
  condenseAt,
  condenseEndMs,
  makeParticles,
  scatterAt,
} from './dustModel';

const FONT = require('../../../assets/fonts/Poppins-Medium.ttf');
const BASE = 60;
const LS = -BASE * 0.035; // RN letterSpacing is absolute, it does not shrink with fontSize

export default function AmountDust({
  mode,
  text,
  box,
  color,
  wanderBase = 2000,
  onDone,
  onReady,
  debugOverlay: debugProp,
}) {
  const debugOverlay = __DEV__ && !!debugProp;
  const { width: W } = useWindowDimensions();
  const H = DUST.CANVAS_H;
  const chars = useMemo(() => Array.from(text), [text]);
  const font60 = useFont(FONT, BASE);
  const w60 = useMemo(() => {
    if (!font60) return 0;
    const g = chars.map(c => font60.getGlyphIDs(c)[0]);
    return font60.getGlyphWidths(g).reduce((a, b) => a + b + LS, 0);
  }, [font60, chars]);
  // adjustsFontSizeToFit: shrink only when the text is wider than the box
  const fontSize =
    w60 && box?.width ? BASE * Math.min(1, box.width / w60) : BASE;
  const font = useFont(FONT, fontSize);

  const particles = useMemo(() => {
    if (!font || !w60 || font.getSize() !== fontSize) return [];
    const g = chars.map(c => font.getGlyphIDs(c)[0]);
    const widths = font.getGlyphWidths(g);
    const { ascent, descent } = font.getMetrics();
    const baseline = H / 2 - (-ascent + descent) / 2 - ascent;
    let x = (W - widths.reduce((a, b) => a + b + LS, 0)) / 2;
    const pts = [];
    chars.forEach((c, i) => {
      const path = Skia.Path.MakeFromText(c, x, baseline, font);
      x += widths[i] + LS;
      if (!path) return;
      const b = path.getBounds();
      const x0 = Math.ceil(b.x / DUST.SAMPLE_STEP) * DUST.SAMPLE_STEP;
      const y0 = Math.ceil(b.y / DUST.SAMPLE_STEP) * DUST.SAMPLE_STEP;
      for (let py = y0; py <= b.y + b.height; py += DUST.SAMPLE_STEP)
        for (let px = x0; px <= b.x + b.width; px += DUST.SAMPLE_STEP)
          if (path.contains(px, py)) pts.push({ x: px, y: py });
    });
    return makeParticles(pts, DUST.SEED);
  }, [font, fontSize, w60, chars, W, H]);

  // 2×2 transparent sprite from raw pixels. With Atlas's default colour blend
  // (dstOver) each quad draws exactly its `colors` entry; Skia 2.2 also applies
  // `blendMode` to the paint, so it must stay unset.
  const sprite = useMemo(
    () =>
      Skia.Image.MakeImage(
        {
          width: 2,
          height: 2,
          alphaType: AlphaType.Premul,
          colorType: ColorType.RGBA_8888,
        },
        Skia.Data.fromBytes(new Uint8Array(16)),
        8,
      ),
    [],
  );

  const N = particles.length;
  const t = useSharedValue(0);
  const finished = useSharedValue(false);
  const endMs = condenseEndMs(particles);
  // Plain array: worklet closures copy it to the UI thread.
  const ink = useMemo(
    () => Array.from(Skia.Color(debugOverlay ? MODES.light.danger : color)),
    [color, debugOverlay],
  );
  const sprites = useMemo(
    () => new Array(N).fill(0).map(() => Skia.XYWHRect(0, 0, 2, 2)),
    [N],
  );

  const start = useSharedValue(-1);
  const ready = N > 0 && !!sprite && !debugOverlay;
  const frameRef = useRef(null);
  const done = () => {
    frameRef.current?.setActive(false);
    onDone?.();
  };
  const frame = useFrameCallback(info => {
    'worklet';
    if (start.value < 0) start.value = info.timestamp;
    t.value = info.timestamp - start.value;
    if (mode === 'condense' && t.value >= endMs && !finished.value) {
      finished.value = true;
      scheduleOnRN(done);
    }
  }, false);
  frameRef.current = frame;
  // The clock starts at the first drawable frame and restarts on a mode switch
  // (scatter → condense on the review error path).
  useEffect(() => {
    start.value = -1;
    t.value = 0;
    finished.value = false;
    frame.setActive(ready);
    return () => frame.setActive(false);
  }, [ready, mode]);
  // Particles sit on the glyphs at t = 0, so callers hide their text here.
  useEffect(() => {
    if (ready) onReady?.();
  }, [ready]);

  // Plain [r, g, b, a] arrays, sized with N in the same render as the
  // transforms buffer (Float32Array colours from useColorBuffer throw in
  // drawAtlas on worklets 0.8; a derived value lags a frame behind N).
  const colors = useMemo(
    () =>
      makeMutable(Array.from({ length: N }, () => [ink[0], ink[1], ink[2], 1])),
    [N, ink],
  );
  // One pass per frame: position and alpha. Skia re-reads `colors` when it
  // applies the transforms update.
  const transforms = useRSXformBuffer(N, (val, i) => {
    'worklet';
    const p = particles[i];
    const o = debugOverlay
      ? { x: p.hx, y: p.hy, a: 0.5 }
      : mode === 'scatter'
      ? scatterAt(p, t.value)
      : condenseAt(p, t.value, wanderBase);
    const sc = p.s / 2;
    val.set(sc, 0, o.x - sc, o.y - sc);
    colors.value[i][3] = o.a;
  });

  if (!box?.width) return null;
  return (
    <Canvas
      pointerEvents="none"
      style={{
        position: 'absolute',
        alignSelf: 'center',
        width: W,
        height: H,
        top: box.height / 2 - H / 2,
      }}
    >
      {!!N && !!sprite && (
        <Atlas
          image={sprite}
          sprites={sprites}
          transforms={transforms}
          colors={colors}
        />
      )}
    </Canvas>
  );
}
