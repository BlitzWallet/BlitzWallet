import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigation } from '@react-navigation/native';
import { PixelRatio, Platform, useWindowDimensions, View } from 'react-native';
import {
  AlphaType,
  BlendMode,
  Canvas,
  ColorType,
  FilterMode,
  MipmapMode,
  Picture,
  Skia,
  useTypeface,
} from '@shopify/react-native-skia';
import {
  makeMutable,
  startMapper,
  stopMapper,
  useAnimatedReaction,
  useFrameCallback,
  useSharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';
import { MODES } from '../../../constants/themes';
import {
  DUST,
  PARTICLE_STRIDE,
  SWEEP_MS,
  makeParticles,
  packParticles,
} from './dustModel';
import { DUST_FAMILY, makeAmountParagraph, rasterInk } from './dustText';

const FONT = require('../../../assets/fonts/Poppins-Medium.ttf');
// Last sampling, reused by the next mount with the same text and size: the
// Sent screen's dust is then drawable on its first frame (no font load or
// glyph sampling while its condense clock should already be running).
let lastSample = null;

const BASE = 60;
const LS = -BASE * 0.035; // RN letterSpacing is absolute, it does not shrink with fontSize
// Grain alpha is picked from a strip of ink cells, one per alpha step: each
// grain's sprite rect selects a pre-allocated palette rect for its cell.
const LEVELS = 64;
const CELL = 4; // a grain samples the inner 2×2 of its cell, so cells never bleed
const MAX_LEVEL = LEVELS - 1;
const DEBUG_LEVEL = Math.round(0.5 * MAX_LEVEL);
const CONDENSE_MAX_STEP_MS = 34; // two 60 Hz frames

const MODE_IDLE = 0;
const MODE_SCRUB = 1;
const MODE_SCATTER = 2;
const MODE_CONDENSE = 3;

const modeToCode = m =>
  m === 'scrub'
    ? MODE_SCRUB
    : m === 'scatter'
    ? MODE_SCATTER
    : m === 'condense'
    ? MODE_CONDENSE
    : MODE_IDLE;

const BLEND_DST_OUT = BlendMode.DstOut;
const FILTER_LINEAR = FilterMode.Linear;
const NEAREST_SAMPLING = { filter: FilterMode.Nearest };
const MIPMAP_NONE = MipmapMode.None;

const INV_RELEASE_MS = 1 / DUST.RELEASE_MS;
const INV_SCATTER_MS = 1 / DUST.SCATTER_MS;
const INV_EXPAND_MS = 1 / DUST.EXPAND_MS;
const INV_CONDENSE_MS = 1 / DUST.CONDENSE_MS;
const ALPHA_BURST_DROP = 1 - DUST.BURST_ALPHA;
const ALPHA_EXPAND_DROP = DUST.BURST_ALPHA - DUST.CLOUD_ALPHA;
const ALPHA_CLOUD_DROP = 1 - DUST.CLOUD_ALPHA;
// Conservative u where condenseOut(u) >= 0.125 (so condenseReleased === 1 for
// every grain): 1 - cbrt(0.25) / 2 ≈ 0.68502.
const CONDENSE_ALL_RELEASED_MS = DUST.CONDENSE_MS * 0.685;

// Lazily allocates per-runtime Skia scratch objects on `globalThis.__dustPool`
// (isolated per runtime: JS thread vs UI thread) so the frame loop does zero
// JS allocations, reuses buffers across Review -> Sent hand-off, and caches
// bound `RSXform.set` functions to bypass the per-grain prototype lookup.
// Since Skia 2.14 native objects are plain objects whose prototype methods
// resolve `this`, so an extracted method must be bound (2.2.x host-object
// methods ignored `this`, so `px.set` could be called unbound).
function getPool() {
  'worklet';
  let pool = globalThis.__dustPool;
  if (pool) return pool;
  const palette = new Array(LEVELS);
  for (let k = 0; k < LEVELS; k++) {
    palette[k] = Skia.XYWHRect(k * CELL + 1, 1, 2, 2);
  }
  const hRect = Skia.XYWHRect(0, 0, 2, 2);
  const rec = Skia.PictureRecorder();
  const imgPaint = Skia.Paint();
  imgPaint.setAntiAlias(true);
  const pPaint = Skia.Paint();
  pPaint.setAntiAlias(true);
  const hPaint = Skia.Paint();
  hPaint.setAntiAlias(true);
  hPaint.setBlendMode(BLEND_DST_OUT);
  pool = {
    pCap: 0,
    pX: [],
    pSet: [],
    hCap: 0,
    hX: [],
    hSet: [],
    palette,
    hRect,
    pTransforms: [],
    pRects: [],
    hTransforms: [],
    hRects: [],
    rec,
    imgPaint,
    pPaint,
    hPaint,
  };
  globalThis.__dustPool = pool;
  return pool;
}

function ensureParticlePool(pool, count) {
  'worklet';
  if (pool.pCap >= count) return;
  for (let i = pool.pCap; i < count; i++) {
    const px = Skia.RSXform(0, 0, 0, 0);
    pool.pX[i] = px;
    pool.pSet[i] = px.set.bind(px);
  }
  pool.pCap = count;
}

function ensureHolePool(pool, count) {
  'worklet';
  if (pool.hCap >= count) return;
  for (let i = pool.hCap; i < count; i++) {
    const hx = Skia.RSXform(0, 0, 0, 0);
    pool.hX[i] = hx;
    pool.hSet[i] = hx.set.bind(hx);
  }
  pool.hCap = count;
}

// Records one frame into an SkPicture. Skips the solid text and `dstOut` hole
// atlas whenever all grains are released (most of scatter and condense), skips
// both atlases when no grains are released, culls off-screen grains, and uses
// precomputed angle-addition trig so there are only 4 sin/cos calls per frame.
function recordDustPicture(
  buf,
  count,
  minD,
  maxD,
  minDCondense,
  endMs,
  holeHalf,
  glyphsImage,
  glyphsSrc,
  glyphsDst,
  sprite,
  holeSprite,
  W,
  H,
  debugOverlay,
  modeCode,
  solidVal,
  tm,
  scatterTm,
  sweep,
  sweep0,
  wt,
) {
  'worklet';
  const pool = getPool();
  const canvas = pool.rec.beginRecording();
  if (count <= 0 || !sprite) {
    return pool.rec.finishRecordingAsPicture();
  }

  if (debugOverlay) {
    ensureParticlePool(pool, count);
    const pX = pool.pX;
    const pSet = pool.pSet;
    const pTransforms = pool.pTransforms;
    const pRects = pool.pRects;
    const debugRect = pool.palette[DEBUG_LEVEL];
    for (let i = 0; i < count; i++) {
      const o = i * PARTICLE_STRIDE;
      const hx = buf[o];
      const hy = buf[o + 1];
      const sc = buf[o + 9];
      pSet[i](sc, 0, hx - sc, hy - sc);
      pTransforms[i] = pX[i];
      pRects[i] = debugRect;
    }
    pTransforms.length = count;
    pRects.length = count;
    canvas.drawAtlas(
      sprite,
      pRects,
      pTransforms,
      pool.pPaint,
      undefined,
      undefined,
      NEAREST_SAMPLING,
    );
    return pool.rec.finishRecordingAsPicture();
  }

  if (modeCode === MODE_CONDENSE) {
    if (tm >= endMs) {
      if (solidVal > 0 && glyphsImage && glyphsSrc && glyphsDst) {
        pool.imgPaint.setAlphaf(solidVal);
        canvas.drawImageRectOptions(
          glyphsImage,
          glyphsSrc,
          glyphsDst,
          FILTER_LINEAR,
          MIPMAP_NONE,
          pool.imgPaint,
        );
      }
      return pool.rec.finishRecordingAsPicture();
    }

    const allReleased = tm <= minDCondense + CONDENSE_ALL_RELEASED_MS;
    const drawSolid =
      !allReleased &&
      solidVal > 0 &&
      !!glyphsImage &&
      !!glyphsSrc &&
      !!glyphsDst &&
      !!holeSprite;

    ensureParticlePool(pool, count);
    if (drawSolid) ensureHolePool(pool, count);
    const pX = pool.pX;
    const pSet = pool.pSet;
    const palette = pool.palette;
    const pTransforms = pool.pTransforms;
    const pRects = pool.pRects;
    const hX = pool.hX;
    const hSet = pool.hSet;
    const hRect = pool.hRect;
    const hTransforms = pool.hTransforms;
    const hRects = pool.hRects;

    const a1 = wt * 0.0011;
    const s1 = Math.sin(a1);
    const c1 = Math.cos(a1);
    const a2 = wt * 0.0013;
    const s2 = Math.sin(a2);
    const c2 = Math.cos(a2);

    let pCount = 0;
    let hCount = 0;
    for (let i = 0; i < count; i++) {
      const o = i * PARTICLE_STRIDE;
      const dtc = tm - buf[o + 8];
      let k;
      if (dtc <= 0) {
        k = 1;
      } else if (dtc >= DUST.CONDENSE_MS) {
        continue;
      } else {
        const u = dtc * INV_CONDENSE_MS;
        if (u < 0.5) {
          k = 1 - 4 * u * u * u;
        } else {
          const v = -2 * u + 2;
          k = v * v * v * 0.5;
        }
      }
      const r = k >= 0.125 ? 1 : k * 8;
      const hx = buf[o];
      const hy = buf[o + 1];
      if (drawSolid) {
        const hs = holeHalf * r;
        hSet[hCount](hs, 0, hx - hs, hy - hs);
        hTransforms[hCount] = hX[hCount];
        hRects[hCount] = hRect;
        hCount++;
      }
      const rad = (buf[o + 4] + buf[o + 5]) * k;
      const ys = 1.2 + 0.4 * k;
      const px =
        hx + buf[o + 2] * rad + (s1 * buf[o + 10] + c1 * buf[o + 11]) * 5 * k;
      const py =
        hy +
        buf[o + 3] * rad * ys -
        DUST.BURST_LIFT * k * (1 - k) +
        (c2 * buf[o + 12] - s2 * buf[o + 13]) * 4 * k;
      const sc = buf[o + 9] * r;
      if (px + sc < 0 || px - sc > W || py + sc < 0 || py - sc > H) {
        continue;
      }
      const alpha = 1 - ALPHA_CLOUD_DROP * k;
      const lvl = Math.round(alpha * MAX_LEVEL);
      pSet[pCount](sc, 0, px - sc, py - sc);
      pTransforms[pCount] = pX[pCount];
      pRects[pCount] = palette[lvl];
      pCount++;
    }

    if (drawSolid) {
      pool.imgPaint.setAlphaf(solidVal);
      canvas.drawImageRectOptions(
        glyphsImage,
        glyphsSrc,
        glyphsDst,
        FILTER_LINEAR,
        MIPMAP_NONE,
        pool.imgPaint,
      );
      if (hCount > 0) {
        hTransforms.length = hCount;
        hRects.length = hCount;
        canvas.drawAtlas(
          holeSprite,
          hRects,
          hTransforms,
          pool.hPaint,
          undefined,
          undefined,
          NEAREST_SAMPLING,
        );
      }
    }
    if (pCount > 0) {
      pTransforms.length = pCount;
      pRects.length = pCount;
      canvas.drawAtlas(
        sprite,
        pRects,
        pTransforms,
        pool.pPaint,
        undefined,
        undefined,
        NEAREST_SAMPLING,
      );
    }
    return pool.rec.finishRecordingAsPicture();
  }

  // Idle, scrub, or scatter: all driven by virtual time `vt`.
  const vt =
    modeCode === MODE_SCATTER
      ? sweep0 * SWEEP_MS + scatterTm * DUST.COMMIT_RATE
      : sweep * SWEEP_MS;

  if (vt <= minD) {
    if (solidVal > 0 && glyphsImage && glyphsSrc && glyphsDst) {
      pool.imgPaint.setAlphaf(solidVal);
      canvas.drawImageRectOptions(
        glyphsImage,
        glyphsSrc,
        glyphsDst,
        FILTER_LINEAR,
        MIPMAP_NONE,
        pool.imgPaint,
      );
    }
    return pool.rec.finishRecordingAsPicture();
  }

  const allReleased = vt >= maxD + DUST.RELEASE_MS;
  const drawSolid =
    !allReleased &&
    solidVal > 0 &&
    !!glyphsImage &&
    !!glyphsSrc &&
    !!glyphsDst &&
    !!holeSprite;

  ensureParticlePool(pool, count);
  if (drawSolid) ensureHolePool(pool, count);
  const pX = pool.pX;
  const pSet = pool.pSet;
  const palette = pool.palette;
  const pTransforms = pool.pTransforms;
  const pRects = pool.pRects;
  const hX = pool.hX;
  const hSet = pool.hSet;
  const hRect = pool.hRect;
  const hTransforms = pool.hTransforms;
  const hRects = pool.hRects;

  const a1 = wt * 0.0011;
  const s1 = Math.sin(a1);
  const c1 = Math.cos(a1);
  const a2 = wt * 0.0013;
  const s2 = Math.sin(a2);
  const c2 = Math.cos(a2);

  let pCount = 0;
  let hCount = 0;
  for (let i = 0; i < count; i++) {
    const o = i * PARTICLE_STRIDE;
    const tau = vt - buf[o + 6];
    if (tau <= 0) continue;
    const r = tau >= DUST.RELEASE_MS ? 1 : tau * INV_RELEASE_MS;
    const hx = buf[o];
    const hy = buf[o + 1];
    if (drawSolid) {
      const hs = holeHalf * r;
      hSet[hCount](hs, 0, hx - hs, hy - hs);
      hTransforms[hCount] = hX[hCount];
      hRects[hCount] = hRect;
      hCount++;
    }
    let kb;
    if (tau >= DUST.SCATTER_MS) {
      kb = 1;
    } else {
      const u = 1 - tau * INV_SCATTER_MS;
      kb = 1 - u * u * u;
    }
    const tExp = vt - buf[o + 7];
    let ke;
    if (tExp <= 0) {
      ke = 0;
    } else if (tExp >= DUST.EXPAND_MS) {
      ke = 1;
    } else {
      const u = 1 - tExp * INV_EXPAND_MS;
      ke = 1 - u * u * u;
    }
    const rad = buf[o + 4] * kb + buf[o + 5] * ke;
    const ys = 1.2 + 0.4 * ke;
    const px =
      hx + buf[o + 2] * rad + (s1 * buf[o + 10] + c1 * buf[o + 11]) * 5 * kb;
    const py =
      hy +
      buf[o + 3] * rad * ys -
      DUST.BURST_LIFT * kb * (1 - ke) +
      (c2 * buf[o + 12] - s2 * buf[o + 13]) * 4 * kb;
    const sc = buf[o + 9] * r;
    if (px + sc < 0 || px - sc > W || py + sc < 0 || py - sc > H) {
      continue;
    }
    const alpha = 1 - ALPHA_BURST_DROP * kb - ALPHA_EXPAND_DROP * ke;
    const lvl = Math.round(alpha * MAX_LEVEL);
    pSet[pCount](sc, 0, px - sc, py - sc);
    pTransforms[pCount] = pX[pCount];
    pRects[pCount] = palette[lvl];
    pCount++;
  }

  if (drawSolid) {
    pool.imgPaint.setAlphaf(solidVal);
    canvas.drawImageRectOptions(
      glyphsImage,
      glyphsSrc,
      glyphsDst,
      FILTER_LINEAR,
      MIPMAP_NONE,
      pool.imgPaint,
    );
    if (hCount > 0) {
      hTransforms.length = hCount;
      hRects.length = hCount;
      canvas.drawAtlas(
        holeSprite,
        hRects,
        hTransforms,
        pool.hPaint,
        undefined,
        undefined,
        NEAREST_SAMPLING,
      );
    }
  }
  if (pCount > 0) {
    pTransforms.length = pCount;
    pRects.length = pCount;
    canvas.drawAtlas(
      sprite,
      pRects,
      pTransforms,
      pool.pPaint,
      undefined,
      undefined,
      NEAREST_SAMPLING,
    );
  }
  return pool.rec.finishRecordingAsPicture();
}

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
  // The text is shaped as a paragraph (see dustText) using Poppins-Medium,
  // which bundles all supported currency glyphs directly.
  const typeface = useTypeface(FONT);
  const provider = useMemo(() => {
    if (!typeface) return null;
    const p = Skia.TypefaceFontProvider.Make();
    p.registerFont(typeface, DUST_FAMILY);
    return p;
  }, [typeface]);
  const w60 = useMemo(
    () =>
      provider
        ? makeAmountParagraph(
            text,
            provider,
            BASE,
            LS,
            color,
          ).getMaxIntrinsicWidth()
        : 0,
    [provider, text, color],
  );
  // adjustsFontSizeToFit: shrink only when the text is wider than the box
  const fontSize =
    w60 && box?.width ? BASE * Math.min(1, box.width / w60) : BASE;

  // packed: flat Float32Array of grain data; glyphs: the same text as one solid
  // paragraph, drawn wherever grains have not yet left.
  // step: sample spacing (pt), sized so every amount makes ~DUST.GRAINS grains.
  const sampleKey = `${text}|${color}|${box?.width}|${box?.height}|${W}|${H}`;
  const { packed, glyphs, step } = useMemo(() => {
    if (lastSample?.key === sampleKey) return lastSample;
    if (!provider || !w60) {
      return {
        packed: packParticles([]),
        glyphs: null,
        step: DUST.SAMPLE_STEP,
      };
    }
    const para = makeAmountParagraph(text, provider, fontSize, LS, color);
    // One Poppins ascent below the top of RN's line (`box`, centred in the
    // canvas); fallback glyphs share its baseline. Android grows that line for
    // a fallback font's deeper descent (Arabic), so its height is box's.
    const { ascent, descent } = Skia.Font(typeface, fontSize).getMetrics();
    const baseline = H / 2 - (box?.height ?? -ascent + descent) / 2 - ascent;
    // Where RN Text puts it, so the hand-off doesn't jump: centred on a frame
    // Yoga snaps to the pixel grid. SkParagraph (like Android's text engine)
    // spends half of each glyph's letter spacing before it, shifting the line
    // by LS / 2 (its `left`); iOS CoreText spends it all after, so on iOS the
    // first glyph sits at the frame's edge.
    const x =
      PixelRatio.roundToNearestPixel((W - para.getMaxIntrinsicWidth()) / 2) -
      (Platform.OS === 'ios' ? para.getLineMetrics()[0].left : 0);
    const y = baseline - para.getLineMetrics()[0].baseline;
    const ink = rasterInk(para, x, y);
    const b = ink.bounds;
    const sample = st => {
      const pts = [];
      if (!b) return pts;
      const x0 = Math.ceil(b.x / st) * st;
      const y0 = Math.ceil(b.y / st) * st;
      for (let py = y0; py <= b.y + b.height; py += st)
        for (let px = x0; px <= b.x + b.width; px += st)
          if (ink.inked(px, py)) pts.push({ x: px, y: py });
      return pts;
    };
    let st = DUST.SAMPLE_STEP;
    let pts = sample(st);
    if (pts.length) {
      st *= Math.sqrt(pts.length / DUST.GRAINS);
      pts = sample(st);
    }
    const particles = makeParticles(pts, DUST.SEED);
    lastSample = {
      key: sampleKey,
      packed: packParticles(particles),
      glyphs: ink,
      step: st,
    };
    return lastSample;
  }, [
    provider,
    typeface,
    fontSize,
    w60,
    text,
    color,
    W,
    H,
    box?.height,
    sampleKey,
  ]);

  const ink = useMemo(
    () => Array.from(Skia.Color(debugOverlay ? MODES.light.danger : color)),
    [color, debugOverlay],
  );
  // The ink at LEVELS alpha steps, premultiplied, one CELL×CELL cell each.
  const sprite = useMemo(() => {
    const w = LEVELS * CELL;
    const px = new Uint8Array(w * CELL * 4);
    for (let i = 0; i < w * CELL; i++) {
      const a = Math.floor((i % w) / CELL) / MAX_LEVEL;
      const o = i * 4;
      px[o] = Math.round(ink[0] * a * 255);
      px[o + 1] = Math.round(ink[1] * a * 255);
      px[o + 2] = Math.round(ink[2] * a * 255);
      px[o + 3] = Math.round(a * 255);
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
  // Opaque black 2×2: a released grain's hole, erased from the solid text.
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
  const glyphsRects = useMemo(() => {
    if (!glyphs?.image || !glyphs?.rect) return null;
    return {
      src: Skia.XYWHRect(0, 0, glyphs.image.width(), glyphs.image.height()),
      dst: Skia.XYWHRect(
        glyphs.rect.x,
        glyphs.rect.y,
        glyphs.rect.width,
        glyphs.rect.height,
      ),
    };
  }, [glyphs]);

  const N = packed.count;
  // Wide enough that a fully released patch leaves no anti-aliased glyph edge.
  const holeHalf = (step * DUST.HOLE_K) / 2;
  // Single flat Float32Array copied once to the UI runtime via memcpy.
  const packedSV = useMemo(() => makeMutable(packed.buf), [packed]);
  const t = useSharedValue(0);
  const modeStart = useSharedValue(0);
  const sweep0 = useSharedValue(-1);
  const scatterStart = useSharedValue(0);
  const finished = useSharedValue(false);
  const start = useSharedValue(-1);
  const modeSV = useSharedValue(modeToCode(mode));
  const frameActive = useSharedValue(0);

  // Hand-off from the caller's text (onReady callers) to the canvas. A Skia
  // view paints only once its screen is on display, and then a frame or two
  // after it is asked (it presents asynchronously): hiding the text as soon as
  // the dust was ready left a frame with neither (the amount blinked out after
  // "Loading details"). So the solid amount turns on once the screen has
  // appeared (or the slide has started), and the text hides two frames later:
  // at worst the two overlap for a frame.
  const solid = useSharedValue(onReady ? 0 : 1);

  // Build the mount-time frame synchronously so <Picture> draws the spread
  // cloud on its very first frame (no solid-amount flash on the Sent screen).
  const initialModeRef = useRef(modeToCode(mode));
  const initialSolidRef = useRef(onReady ? 0 : 1);
  const initialPicture = useMemo(
    () =>
      recordDustPicture(
        packed.buf,
        N,
        packed.minD,
        packed.maxD,
        packed.minDCondense,
        packed.endMs,
        holeHalf,
        glyphs?.image ?? null,
        glyphsRects?.src ?? null,
        glyphsRects?.dst ?? null,
        sprite,
        holeSprite,
        W,
        H,
        debugOverlay,
        initialModeRef.current,
        initialSolidRef.current,
        0,
        0,
        0,
        0,
        Date.now(),
      ),
    // Only needed once to seed `pictureSV` at mount; later updates come from
    // the UI-thread frame callback or idle mapper.
    [],
  );
  const pictureSV = useSharedValue(initialPicture);

  const active = !!mode;
  const ready = N > 0 && !!sprite && !!holeSprite && !debugOverlay;
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;
  const frameRef = useRef(null);
  const done = useCallback(() => {
    frameRef.current?.setActive(false);
    onDoneRef.current?.();
  }, []);

  const glyphsImage = glyphs?.image ?? null;
  const glyphsSrc = glyphsRects?.src ?? null;
  const glyphsDst = glyphsRects?.dst ?? null;
  const minD = packed.minD;
  const maxD = packed.maxD;
  const minDCondense = packed.minDCondense;
  const endMs = packed.endMs;

  const renderCurrent = useCallback(() => {
    'worklet';
    const tc = t.value;
    const m = modeSV.value;
    const pic = recordDustPicture(
      packedSV.value,
      N,
      minD,
      maxD,
      minDCondense,
      endMs,
      holeHalf,
      glyphsImage,
      glyphsSrc,
      glyphsDst,
      sprite,
      holeSprite,
      W,
      H,
      debugOverlay,
      m,
      solid.value,
      tc - modeStart.value,
      tc - scatterStart.value,
      progress ? progress.value : 0,
      Math.max(0, sweep0.value),
      Date.now(),
    );
    // Assign directly on the UI runtime to notify Skia's <Picture> mapper
    // without triggering valueSetter's animation checks.
    pictureSV._value = pic;
  }, [
    packedSV,
    N,
    minD,
    maxD,
    minDCondense,
    endMs,
    holeHalf,
    glyphsImage,
    glyphsSrc,
    glyphsDst,
    sprite,
    holeSprite,
    W,
    H,
    debugOverlay,
    modeSV,
    solid,
    t,
    modeStart,
    scatterStart,
    sweep0,
    progress,
    pictureSV,
  ]);

  // Runs directly inside Choreographer / CADisplayLink on the UI thread, so
  // `pictureSV._value = pic` schedules Skia's mapper via microtask on the
  // exact same VSync (eliminating the 1-frame mapper-inside-mapper delay).
  const onFrame = useCallback(
    info => {
      'worklet';
      const m = modeSV.value;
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
        t.value +=
          m === MODE_CONDENSE ? Math.min(dt, CONDENSE_MAX_STEP_MS) : dt;
      }
      renderCurrent();
      if (finished.value) return;
      if (
        (m === MODE_CONDENSE && t.value - modeStart.value >= endMs) ||
        (m === MODE_SCRUB && (!progress || progress.value <= 0))
      ) {
        finished.value = true;
        scheduleOnRN(done);
      }
    },
    [modeSV, start, t, modeStart, endMs, progress, finished, renderCurrent, done],
  );

  const frame = useFrameCallback(onFrame, false);
  frameRef.current = frame;

  // Idle / pre-slide mapper: renders when the frame loop is inactive (e.g.,
  // `solid` turning on after transitionEnd, first drag frame before React
  // switches mode to 'scrub', or returning to idle). Declares `[pictureSV]` as
  // output so Reanimated sorts it before Skia's <Picture> mapper.
  useEffect(() => {
    const idleInputs = [
      solid,
      modeSV,
      modeStart,
      scatterStart,
      sweep0,
      frameActive,
    ];
    if (progress) idleInputs.push(progress);
    const id = startMapper(
      () => {
        'worklet';
        if (frameActive.value) return;
        renderCurrent();
      },
      idleInputs,
      [pictureSV],
    );
    return () => stopMapper(id);
  }, [
    solid,
    modeSV,
    modeStart,
    scatterStart,
    sweep0,
    frameActive,
    progress,
    pictureSV,
    renderCurrent,
  ]);

  // The clock starts at the first drawable frame and runs for the whole active
  // span, so the wander stays continuous across mode switches; each mode
  // measures its own time from modeStart. All shared-value updates run
  // atomically on the UI thread with no synchronous JS->UI reads.
  const prevRunRef = useRef(false);
  useEffect(() => {
    const shouldRun = ready && active;
    const prevRun = prevRunRef.current;
    prevRunRef.current = shouldRun;
    const nextMode = modeToCode(mode);

    if (shouldRun && !prevRun) {
      scheduleOnUI(() => {
        'worklet';
        start.value = -1;
        t.value = 0;
        modeStart.value = 0;
        if (nextMode === MODE_SCATTER) {
          sweep0.value = progress && progress.value > 0 ? progress.value : -1;
          scatterStart.value = 0;
        }
        finished.value = false;
        modeSV.value = nextMode;
        frameActive.value = 1;
      });
      frame.setActive(true);
    } else if (shouldRun && prevRun) {
      scheduleOnUI(() => {
        'worklet';
        const curT = t.value;
        modeStart.value = curT;
        if (nextMode === MODE_SCATTER) {
          sweep0.value = progress && progress.value > 0 ? progress.value : -1;
          scatterStart.value = curT;
        }
        finished.value = false;
        modeSV.value = nextMode;
        frameActive.value = 1;
      });
      frame.setActive(true);
    } else {
      frame.setActive(false);
      scheduleOnUI(() => {
        'worklet';
        start.value = -1;
        t.value = 0;
        modeStart.value = 0;
        finished.value = false;
        modeSV.value = nextMode;
        frameActive.value = 0;
      });
    }
  }, [
    ready,
    active,
    mode,
    progress,
    frame,
    start,
    t,
    modeStart,
    scatterStart,
    sweep0,
    finished,
    modeSV,
    frameActive,
  ]);

  useEffect(() => () => frameRef.current?.setActive(false), []);

  const navigation = useNavigation();
  const [shown, setShown] = useState(!onReady);
  useEffect(
    () =>
      navigation.addListener('transitionEnd', e => {
        if (!e.data.closing) setShown(true);
      }),
    [navigation],
  );
  useEffect(() => {
    if (!ready || !(shown || mode)) return;
    solid.value = 1;
    let id = requestAnimationFrame(() => {
      id = requestAnimationFrame(() => onReady?.());
    });
    return () => cancelAnimationFrame(id);
  }, [ready, shown, mode, solid, onReady]);

  // Memoize the single <Picture> element so React re-renders (e.g. mode
  // switches at commit) never re-reconcile Skia's scene graph or restart its
  // Reanimated mapper.
  const canvasChild = useMemo(
    () => <Picture picture={pictureSV} />,
    [pictureSV],
  );

  if (!box?.width) return null;
  return (
    // The wrapper blocks touches: Skia's Android view manager drops
    // pointerEvents, and this canvas reaches over the top bar.
    <View
      pointerEvents="none"
      collapsable={false}
      style={{
        position: 'absolute',
        alignSelf: 'center',
        width: W,
        height: H,
        top: box.height / 2 - H / 2,
      }}
    >
      <Canvas style={{ width: W, height: H }}>{canvasChild}</Canvas>
    </View>
  );
}
