import { useEffect, useMemo, useRef } from 'react';
import { useWindowDimensions } from 'react-native';
import { MODES } from '../../../constants/themes';
import {
  DUST,
  condenseAt,
  condenseEndMs,
  makeParticles,
  scatterAt,
} from './dustModel';

const BASE = 60;
const LS = -BASE * 0.035;
const FONT = family => `500 ${family}px Poppins`;

// Web twin of AmountDust.js: plain 2D canvas, no Skia/CanvasKit.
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
  const ref = useRef(null);
  const dpr = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1;

  const particles = useMemo(() => {
    if (!box.width) return [];
    const o = document.createElement('canvas');
    o.width = W * dpr;
    o.height = H * dpr;
    const c = o.getContext('2d', { willReadFrequently: true });
    c.scale(dpr, dpr);
    c.font = FONT(BASE);
    c.letterSpacing = `${LS}px`;
    const fontSize = BASE * Math.min(1, box.width / c.measureText(text).width);
    c.font = FONT(fontSize);
    c.textAlign = 'center';
    c.textBaseline = 'alphabetic';
    const m = c.measureText('Hg');
    const asc = m.fontBoundingBoxAscent;
    c.fillText(text, W / 2, H / 2 - (asc + m.fontBoundingBoxDescent) / 2 + asc);
    const d = c.getImageData(0, 0, W * dpr, H * dpr).data;
    const step = Math.max(1, Math.round(DUST.SAMPLE_STEP * dpr));
    const pts = [];
    for (let y = 0; y < H * dpr; y += step)
      for (let x = 0; x < W * dpr; x += step)
        if (d[(y * W * dpr + x) * 4 + 3] > 120)
          pts.push({ x: x / dpr, y: y / dpr });
    return makeParticles(pts, DUST.SEED);
  }, [text, box.width, W, H, dpr]);

  useEffect(() => {
    const ctx = ref.current.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = debugOverlay ? MODES.light.danger : color;
    const end = condenseEndMs(particles);
    let raf = 0;
    let t0 = 0;
    const draw = now => {
      t0 = t0 || now;
      const t = now - t0;
      ctx.clearRect(0, 0, W, H);
      for (const p of particles) {
        const o = debugOverlay
          ? { x: p.hx, y: p.hy, a: 0.5 }
          : mode === 'scatter'
          ? scatterAt(p, t)
          : condenseAt(p, t, wanderBase);
        ctx.globalAlpha = o.a;
        ctx.fillRect(o.x - p.s / 2, o.y - p.s / 2, p.s, p.s);
      }
      if (debugOverlay) return;
      if (mode === 'condense' && t >= end) return onDone?.();
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    if (particles.length) onReady?.();
    return () => cancelAnimationFrame(raf);
  }, [particles, mode, color, wanderBase, debugOverlay, W, H, dpr]);

  return (
    <canvas
      ref={ref}
      width={W * dpr}
      height={H * dpr}
      style={{
        position: 'absolute',
        alignSelf: 'center',
        top: box.height / 2 - H / 2,
        width: W,
        height: H,
        pointerEvents: 'none',
      }}
    />
  );
}
