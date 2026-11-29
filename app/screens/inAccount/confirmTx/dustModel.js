// Pure dust-particle model for the send-confirmation amount. No React/RN imports.
// Mirrors the Dust object in audit/design/send-confirmation/prototype.html.
export const DUST = {
  SEED: 11,
  SAMPLE_STEP: 1.5,
  DELAY_SPREAD: 450,
  DELAY_JITTER: 120,
  SCATTER_MS: 750,
  CONDENSE_MS: 600,
  CONDENSE_DELAY_SCALE: 0.6,
  CLOUD_ALPHA: 0.35,
  FAR_SHARE: 0.18,
  FAR_MULT: 2.8,
  CANVAS_H: 360,
  HANDOFF_MAX_AGE_MS: 180000,
};

function clamp01(x) {
  'worklet';
  return Math.max(0, Math.min(1, x));
}

function outCubic(x) {
  'worklet';
  return 1 - Math.pow(1 - x, 3);
}

function inOutCubic(x) {
  'worklet';
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

function pointAt(p, k, wt) {
  'worklet';
  return {
    x: p.hx + (p.ox + Math.sin(wt * 0.0011 + p.ph) * 5) * k,
    y: p.hy + (p.oy + Math.cos(wt * 0.0013 + p.ph * 1.7) * 4) * k,
    a: 1 - (1 - DUST.CLOUD_ALPHA) * k,
  };
}

export function makeParticles(points, seed = DUST.SEED) {
  if (!points.length) return [];
  let minX = Infinity;
  let maxX = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
  }
  const span = maxX - minX;
  let s = seed;
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  return points.map(pt => {
    const far = rnd() < DUST.FAR_SHARE ? DUST.FAR_MULT : 1;
    const ox = (rnd() - 0.2) * 120 * far;
    const oy = (rnd() - 0.5) * 70 * far;
    const d =
      (span ? ((pt.x - minX) / span) * DUST.DELAY_SPREAD : 0) +
      rnd() * DUST.DELAY_JITTER;
    const ph = rnd() * 6.283;
    const size = 1.1 + rnd() * 0.7;
    return { hx: pt.x, hy: pt.y, ox, oy, d, ph, s: size };
  });
}

export function scatterAt(p, t) {
  'worklet';
  const k = outCubic(clamp01((t - p.d) / DUST.SCATTER_MS));
  return pointAt(p, k, t);
}

// Swipe-driven scatter: `sweep` (0-1, the slide progress) stands in for the
// scatter clock, so particles peel off left to right as the thumb moves.
// At sweep 1 every particle is fully out (max delay + SCATTER_MS).
export const SWEEP_MS = DUST.DELAY_SPREAD + DUST.DELAY_JITTER + DUST.SCATTER_MS;

export function sweepAt(p, sweep, wt) {
  'worklet';
  const k = outCubic(clamp01((sweep * SWEEP_MS - p.d) / DUST.SCATTER_MS));
  return pointAt(p, k, wt);
}

export function condenseAt(p, t, wanderBase) {
  'worklet';
  const k =
    1 -
    inOutCubic(
      clamp01((t - p.d * DUST.CONDENSE_DELAY_SCALE) / DUST.CONDENSE_MS),
    );
  return pointAt(p, k, wanderBase + t);
}

export function condenseEndMs(particles) {
  if (!particles.length) return 0;
  let max = 0;
  for (const p of particles) if (p.d > max) max = p.d;
  return max * DUST.CONDENSE_DELAY_SCALE + DUST.CONDENSE_MS;
}

// One-shot hand-off of the sent amount from the confirm screen to the Sent screen.
let handoff = null;

export function setDustHandoff(h) {
  handoff = h;
}

export function takeDustHandoff(now) {
  const h = handoff;
  handoff = null;
  if (!h || now - h.startedAt > DUST.HANDOFF_MAX_AGE_MS) return null;
  return h;
}

export function clearDustHandoff() {
  handoff = null;
}
