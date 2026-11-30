import { useEffect, useMemo, useRef } from 'react';
import { useWindowDimensions } from 'react-native';
import {
  AlphaType,
  Atlas,
  Canvas,
  ColorType,
  Group,
  Mask,
  Path,
  Rect,
  Skia,
  useFont,
  useRSXformBuffer,
} from '@shopify/react-native-skia';
import {
  makeMutable,
  useAnimatedReaction,
  useFrameCallback,
  useSharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { MODES } from '../../../constants/themes';
import {
  DUST,
  commitTime,
  condenseAt,
  condenseEndMs,
  condenseReleased,
  makeParticles,
  releasedAt,
  scatterAt,
  slideTime,
  sweepAt,
} from './dustModel';

const FONT = require('../../../assets/fonts/Poppins-Medium.ttf');
// Last sampling, reused by the next mount with the same text and size: the
// Sent screen's dust is then drawable on its first frame (no font load or
// glyph sampling while its condense clock should already be running).
let lastSample = null;
const BASE = 60;
const LS = -BASE * 0.035; // RN letterSpacing is absolute, it does not shrink with fontSize

// Review screens: mount the dust in 'scrub' mode as soon as the slider moves.
// `progress` is the shared value passed to SwipeButtonNew.
export function useSwipeDust(progress, setDustMode, enabled) {
  const startScrub = () => setDustMode(m => m ?? 'scrub');
  useAnimatedReaction(
    () => progress.value,
    (v, prev) => {
      if (enabled && v > 0 && v !== prev) scheduleOnRN(startScrub);
    },
    [enabled],
  );
}

// mode: null = idle: mounted ahead of the slide (font loaded, glyphs sampled),
// drawing the amount itself (callers hide their text in onReady) and already
// following `progress` on the UI thread, so the first slide frame dissolves
// without waiting for React; 'scrub' is the same plus the clock, and finishes
// when `progress` is back at 0;
// 'scatter' runs on from where the slider left it (or on the clock when there
// was no slide); 'condense' gathers back into the amount.
export default function AmountDust({
  mode,
  progress,
  text,
  box,
  color,
  wanderBase = 2000,
  onDone,
  onReady,
  debugOverlay: debugProp,
}) {
  const debugOverlay = __DEV__ && !!debugProp;
  const { width: W, height: SH } = useWindowDimensions();
  // Centred on the amount and tall enough for the spread to reach the screen edges.
  const H = Math.round(SH * 1.2);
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

  // particles: one grain per sample point; glyphs: the same text as one solid
  // path, drawn wherever grains have not yet left.
  // step: sample spacing (pt), finer for short amounts so a "₿5" makes as
  // much dust as a long one.
  const sampleKey = `${text}|${box?.width}|${W}|${H}`;
  const { particles, glyphs, step } = useMemo(() => {
    if (lastSample?.key === sampleKey) return lastSample;
    if (!font || !w60 || font.getSize() !== fontSize)
      return { particles: [], glyphs: null, step: DUST.SAMPLE_STEP };
    const all = Skia.Path.Make();
    const g = chars.map(c => font.getGlyphIDs(c)[0]);
    const widths = font.getGlyphWidths(g);
    const { ascent, descent } = font.getMetrics();
    const baseline = H / 2 - (-ascent + descent) / 2 - ascent;
    let x = (W - widths.reduce((a, b) => a + b + LS, 0)) / 2;
    const paths = [];
    chars.forEach((c, i) => {
      const path = Skia.Path.MakeFromText(c, x, baseline, font);
      x += widths[i] + LS;
      if (!path) return;
      all.addPath(path);
      paths.push(path);
    });
    const sample = st => {
      const pts = [];
      for (const path of paths) {
        const b = path.getBounds();
        const x0 = Math.ceil(b.x / st) * st;
        const y0 = Math.ceil(b.y / st) * st;
        for (let py = y0; py <= b.y + b.height; py += st)
          for (let px = x0; px <= b.x + b.width; px += st)
            if (path.contains(px, py)) pts.push({ x: px, y: py });
      }
      return pts;
    };
    let st = DUST.SAMPLE_STEP;
    let pts = sample(st);
    if (pts.length && pts.length < DUST.MIN_GRAINS) {
      st *= Math.sqrt(pts.length / DUST.MIN_GRAINS);
      pts = sample(st);
    }
    lastSample = {
      key: sampleKey,
      particles: makeParticles(pts, DUST.SEED),
      glyphs: all,
      step: st,
    };
    return lastSample;
  }, [font, fontSize, w60, chars, W, H, sampleKey]);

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
  // Opaque black 2×2: a released grain's hole in the solid text (luminance mask).
  const holeSprite = useMemo(
    () =>
      Skia.Image.MakeImage(
        {
          width: 2,
          height: 2,
          alphaType: AlphaType.Premul,
          colorType: ColorType.RGBA_8888,
        },
        Skia.Data.fromBytes(
          new Uint8Array([
            0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 255,
          ]),
        ),
        8,
      ),
    [],
  );

  const N = particles.length;
  // One shared copy on the UI thread. Skia's buffer hooks restart their mapper
  // on every render with the closure as deps, so a captured particles array
  // would be re-copied to the UI thread on each render (a ~170 ms hitch at
  // commit with ~2,600 grains).
  const parts = useMemo(() => makeMutable(particles), [particles]);
  const t = useSharedValue(0);
  const modeStart = useSharedValue(0);
  const sweep0 = useSharedValue(-1);
  const scatterStart = useSharedValue(0);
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
  const active = !!mode;
  const ready = N > 0 && !!sprite && !!holeSprite && !debugOverlay;
  const frameRef = useRef(null);
  const done = () => {
    frameRef.current?.setActive(false);
    onDone?.();
  };
  const frame = useFrameCallback(info => {
    'worklet';
    if (start.value < 0) start.value = info.timestamp;
    t.value = info.timestamp - start.value;
    if (finished.value) return;
    if (
      (mode === 'condense' && t.value - modeStart.value >= endMs) ||
      (mode === 'scrub' && progress.value <= 0)
    ) {
      finished.value = true;
      scheduleOnRN(done);
    }
  }, false);
  frameRef.current = frame;
  // The clock starts at the first drawable frame and runs for the whole mount,
  // so the wander stays continuous across mode switches; each mode measures
  // its own time from modeStart.
  useEffect(() => {
    start.value = -1;
    t.value = 0;
    modeStart.value = 0;
    frame.setActive(ready && active);
    return () => frame.setActive(false);
  }, [ready, active]);
  useEffect(() => {
    modeStart.value = t.value;
    if (mode === 'scatter') {
      sweep0.value = progress?.value > 0 ? progress.value : -1;
      scatterStart.value = t.value;
    }
    finished.value = false;
  }, [mode]);
  // From here the canvas draws the amount, so callers hide their text.
  useEffect(() => {
    if (ready) onReady?.();
  }, [ready, mode]);

  // Plain [r, g, b, a] arrays, sized with N in the same render as the
  // transforms buffer (Float32Array colours from useColorBuffer throw in
  // drawAtlas on worklets 0.8; a derived value lags a frame behind N).
  const colors = useMemo(
    () =>
      makeMutable(Array.from({ length: N }, () => [ink[0], ink[1], ink[2], 1])),
    [N, ink],
  );
  // 0 = the grain still sits in the solid text (drawn as text, not as a
  // grain), 1 = it has left and its spot in the text is empty.
  const released = (p, tm) => {
    'worklet';
    if (!mode || mode === 'scrub')
      return releasedAt(p, slideTime(progress?.value ?? 0));
    if (mode === 'scatter')
      return releasedAt(
        p,
        commitTime(Math.max(0, sweep0.value), t.value - scatterStart.value),
      );
    if (mode === 'condense') return condenseReleased(p, tm);
    return 0;
  };
  // Wide enough that a fully released patch leaves no anti-aliased glyph edge.
  const hole = step * DUST.HOLE_K;
  const holes = useRSXformBuffer(N, (val, i) => {
    'worklet';
    const p = parts.value[i];
    const sc = (hole * released(p, t.value - modeStart.value)) / 2;
    val.set(sc, 0, p.hx - sc, p.hy - sc);
  });
  // One pass per frame: position and alpha. Skia re-reads `colors` when it
  // applies the transforms update.
  const transforms = useRSXformBuffer(N, (val, i) => {
    'worklet';
    const p = parts.value[i];
    const tm = t.value - modeStart.value;
    const o = debugOverlay
      ? { x: p.hx, y: p.hy, a: 0.5 }
      : !mode || mode === 'scrub'
      ? sweepAt(p, progress?.value ?? 0, t.value)
      : mode === 'scatter'
      ? scatterAt(p, Math.max(0, sweep0.value), tm, t.value)
      : condenseAt(p, tm, modeStart.value > 0 ? modeStart.value : wanderBase);
    // A grain still in the solid text has scale 0. Visibility goes in the
    // transform, not the alpha: RSXforms are host objects both threads see,
    // but `colors` is mutated in place on the UI thread only, so a re-render
    // (idle ↔ scrub on a quick back-and-forth) redraws it from the JS copy at
    // alpha 1 — every grain opaque at home, fattening the amount.
    const sc = (p.s / 2) * (debugOverlay ? 1 : released(p, tm));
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
      {!!N && !!holeSprite && !debugOverlay && (
        <Mask
          mode="luminance"
          mask={
            <Group>
              <Rect x={0} y={0} width={W} height={H} color="white" />
              <Atlas image={holeSprite} sprites={sprites} transforms={holes} />
            </Group>
          }
        >
          <Path path={glyphs} color={color} />
        </Mask>
      )}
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
