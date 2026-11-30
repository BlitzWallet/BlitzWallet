import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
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
} from '@shopify/react-native-skia';
import {
  makeMutable,
  startMapper,
  stopMapper,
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
// Grain alpha is picked from a strip of ink cells, one per alpha step: each
// grain's sprite rect selects its cell. Rects are host objects both threads
// share, so a React re-render redraws the current alpha. A `colors` array is
// only updated on the UI thread, and a re-render redraws its stale JS copy
// (every grain at alpha 1 for a frame).
const LEVELS = 64;
const CELL = 4; // a grain samples the inner 2×2 of its cell, so cells never bleed
const CONDENSE_MAX_STEP_MS = 34; // two 60 Hz frames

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
  // step: sample spacing (pt), sized so every amount makes ~DUST.GRAINS grains.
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
    if (pts.length) {
      st *= Math.sqrt(pts.length / DUST.GRAINS);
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

  // Plain array: worklet closures copy it to the UI thread.
  const ink = useMemo(
    () => Array.from(Skia.Color(debugOverlay ? MODES.light.danger : color)),
    [color, debugOverlay],
  );
  // The ink at LEVELS alpha steps, premultiplied, one CELL×CELL cell each.
  const sprite = useMemo(() => {
    const w = LEVELS * CELL;
    const px = new Uint8Array(w * CELL * 4);
    for (let i = 0; i < w * CELL; i++) {
      const a = Math.floor((i % w) / CELL) / (LEVELS - 1);
      px.set(
        [ink[0] * a, ink[1] * a, ink[2] * a, a].map(c => Math.round(c * 255)),
        i * 4,
      );
    }
    return Skia.Image.MakeImage(
      {
        width: w,
        height: CELL,
        alphaType: AlphaType.Premul,
        colorType: ColorType.RGBA_8888,
      },
      Skia.Data.fromBytes(px),
      w * 4,
    );
  }, [ink]);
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
  const sprites = useMemo(
    () => new Array(N).fill(0).map(() => Skia.XYWHRect(0, 0, 2, 2)),
    [N],
  );
  // Each grain's alpha cell in `sprite` (see LEVELS).
  const cells = useMemo(
    () =>
      makeMutable(
        new Array(N)
          .fill(0)
          .map(() => Skia.XYWHRect((LEVELS - 1) * CELL + 1, 1, 2, 2)),
      ),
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
    if (start.value < 0) {
      start.value = info.timestamp;
      t.value = 0;
    } else {
      // The condense advances at most CONDENSE_MAX_STEP_MS per drawn frame, so
      // a UI stall (the Sent screen mounts while the wallet saves the payment:
      // ~450 ms on a real send) pauses the gather instead of skipping it.
      // Other modes keep wall time: the review must be fully spread when the
      // Sent screen takes over.
      const dt = info.timeSincePreviousFrame ?? 0;
      t.value += mode === 'condense' ? Math.min(dt, CONDENSE_MAX_STEP_MS) : dt;
    }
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

  // The clock and slide inputs: the mapper below re-runs when any of them
  // changes. `snap` reads them once per pass (not per grain), on the UI thread
  // per frame and from JS when priming, where each read is a synchronised call.
  const inputs = [t, modeStart, scatterStart, sweep0, progress];
  const snap = ([tc, ms, ss, s0, pr]) => {
    'worklet';
    return {
      tm: tc.value - ms.value,
      scatterTm: tc.value - ss.value,
      sweep: pr?.value ?? 0,
      sweep0: Math.max(0, s0.value),
      wt: Date.now(),
    };
  };
  // 0 = the grain still sits in the solid text (drawn as text, not as a
  // grain), 1 = it has left and its spot in the text is empty.
  const released = (p, f) => {
    'worklet';
    if (!mode || mode === 'scrub') return releasedAt(p, slideTime(f.sweep));
    if (mode === 'scatter')
      return releasedAt(p, commitTime(f.sweep0, f.scatterTm));
    if (mode === 'condense') return condenseReleased(p, f.tm);
    return 0;
  };
  // Wide enough that a fully released patch leaves no anti-aliased glyph edge.
  const hole = step * DUST.HOLE_K;
  // One pass fills the holes, the grain transforms and the alpha cells. The
  // wander runs on wall-clock time, so the review's cloud and the Sent
  // screen's (a separate mount) sway in step and the hand-off does not jump.
  const fill = (P, C, Hs, Ts, f) => {
    'worklet';
    for (let i = 0; i < P.length; i++) {
      const p = P[i];
      const r = released(p, f);
      const hs = (hole * r) / 2;
      Hs[i].set(hs, 0, p.hx - hs, p.hy - hs);
      const o = debugOverlay
        ? { x: p.hx, y: p.hy, a: 0.5 }
        : !mode || mode === 'scrub'
        ? sweepAt(p, f.sweep, f.wt)
        : mode === 'scatter'
        ? scatterAt(p, f.sweep0, f.tm, f.wt)
        : condenseAt(p, f.tm, f.wt);
      // A grain still in the solid text has scale 0.
      const sc = (p.s / 2) * (debugOverlay ? 1 : r);
      Ts[i].set(sc, 0, o.x - sc, o.y - sc);
      C[i].setXYWH(Math.round(o.a * (LEVELS - 1)) * CELL + 1, 1, 2, 2);
    }
  };
  const holes = useMemo(
    () => makeMutable(new Array(N).fill(0).map(() => Skia.RSXform(1, 0, 0, 0))),
    [N],
  );
  const transforms = useMemo(
    () => makeMutable(new Array(N).fill(0).map(() => Skia.RSXform(1, 0, 0, 0))),
    [N],
  );
  // Skia's useRSXformBuffer calls its worklet once per grain, so the inputs
  // were read (and a snapshot allocated) 2N times a frame; this reads them
  // once. `_value` assignment notifies the canvas, as Skia's buffers do.
  useEffect(() => {
    if (!N) return;
    const id = startMapper(() => {
      'worklet';
      fill(
        parts.value,
        cells.value,
        holes.value,
        transforms.value,
        snap(inputs),
      );
      holes._value = holes.value;
      transforms._value = transforms.value;
    }, inputs);
    return () => stopMapper(id);
  }, [N, parts, cells, holes, transforms, progress, mode, hole, debugOverlay]);
  // The buffers start as RSXform(1, 0, 0, 0) and the mapper first runs a
  // frame after the canvas first draws: with no holes cut, that first frame
  // shows the whole solid amount (a flash on the Sent screen, whose dust
  // starts fully spread). Fill them before the first draw, which runOnUI
  // defers until after this commit.
  useLayoutEffect(() => {
    if (!N) return;
    fill(particles, cells.value, holes.value, transforms.value, snap(inputs));
  }, [holes, transforms]);
  // The text mask's layers cover only the glyphs (plus anti-aliasing), not
  // the whole screen-sized canvas: holes elsewhere have nothing to cut.
  const band = useMemo(() => {
    if (!glyphs) return null;
    const b = glyphs.getBounds();
    return Skia.XYWHRect(b.x - 2, b.y - 2, b.width + 4, b.height + 4);
  }, [glyphs]);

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
        <Group clip={band}>
          <Mask
            mode="luminance"
            mask={
              <Group>
                <Rect x={0} y={0} width={W} height={H} color="white" />
                <Atlas
                  image={holeSprite}
                  sprites={sprites}
                  transforms={holes}
                />
              </Group>
            }
          >
            <Path path={glyphs} color={color} />
          </Mask>
        </Group>
      )}
      {!!N && !!sprite && (
        <Atlas image={sprite} sprites={cells} transforms={transforms} />
      )}
    </Canvas>
  );
}
