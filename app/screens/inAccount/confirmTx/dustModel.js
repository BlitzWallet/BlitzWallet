// Pure dust-particle model for the send-confirmation amount. No React/RN imports.
// Matched to the reference recording (2026-11-27): the amount is released left
// to right as the slide moves; each released grain bursts into a cloud around
// the amount and then spreads over the whole screen, leaving the middle hollow.
// Everything runs on a virtual clock `vt`: the slide drives it (so dragging
// back reverses it), and after commit it runs on at COMMIT_RATE. On success
// the Sent screen condenses the spread cloud back into the amount.
export const DUST = {
  SEED: 11,
  SAMPLE_STEP: 1.15,
  DELAY_SPREAD: 800, // left → right release
  DELAY_JITTER: 250, // each glyph erodes as a speckled band about a glyph wide
  SCATTER_MS: 450, // glyph → local cloud, per grain (virtual ms)
  EXPAND_DELAY: 450, // grain hangs in the local cloud before spreading
  EXPAND_MS: 1500, // local cloud → whole screen
  EXPAND_JITTER: 120,
  CONDENSE_MS: 600,
  CONDENSE_DELAY_SCALE: 0.35,
  COMMIT_RATE: 2, // virtual ms per real ms after commit (~0.8 s spread, as in the reference)
  BURST_R: [8, 190], // local cloud radius (pt), skewed small: dense near the glyphs
  SPREAD_R: [90, 330], // whole-screen radius range (pt); the min is the hollow
  BURST_LIFT: 40, // the local cloud rides up a little
  BURST_ALPHA: 0.95,
  CLOUD_ALPHA: 0.5,
  CANVAS_H: 360, // glyph sampling band
  RELEASE_MS: 40, // virtual ms for a grain's spot in the glyph to empty
  HOLE_K: 2.9, // × sample step: the patch of solid glyph a released grain takes
  GRAINS: 2000, // every amount, short or long, is sampled to about this many grains
  // Success: the cloud spreads at least this long after commit; with the
  // review's 600 ms hold it is fully spread (≤ 1.79 s with no slide) before the
  // Sent screen condenses it from there.
  MIN_SCATTER_MS: 1200,
  HANDOFF_MAX_AGE_MS: 180000,
};

// Virtual time a full slide covers: the release front tracks the thumb and
// reaches the last glyph at 95% of the slide (as in the reference).
export const SWEEP_MS = (DUST.DELAY_SPREAD + DUST.DELAY_JITTER) / 0.95;

function clamp01(x) {
  'worklet';
  return Math.max(0, Math.min(1, x));
}

function outCubic(x) {
  'worklet';
  const u = 1 - x;
  return 1 - u * u * u;
}

function inOutCubic(x) {
  'worklet';
  if (x < 0.5) return 4 * x * x * x;
  const u = -2 * x + 2;
  return 1 - (u * u * u) / 2;
}

// kb: burst progress (home → local cloud), ke: spread progress (→ whole screen).
function pointAt(p, kb, ke, wt) {
  'worklet';
  const r = p.r1 * kb + (p.r2 - p.r1) * ke;
  const ys = 1.2 + 0.4 * ke; // the screen is tall, so the cloud is too
  return {
    x: p.hx + p.ux * r + Math.sin(wt * 0.0011 + p.ph) * 5 * kb,
    y:
      p.hy +
      p.uy * r * ys -
      DUST.BURST_LIFT * kb * (1 - ke) +
      Math.cos(wt * 0.0013 + p.ph * 1.7) * 4 * kb,
    a:
      1 -
      (1 - DUST.BURST_ALPHA) * kb -
      (DUST.BURST_ALPHA - DUST.CLOUD_ALPHA) * ke,
  };
}

// vt: virtual ms since the first grain could release.
function atTime(p, vt, wt) {
  'worklet';
  const tau = vt - p.d; // ms since this grain released
  const kb = outCubic(clamp01(tau / DUST.SCATTER_MS));
  const ke = outCubic(
    clamp01((tau - DUST.SCATTER_MS - DUST.EXPAND_DELAY - p.e) / DUST.EXPAND_MS),
  );
  return pointAt(p, kb, ke, wt);
}

export function makeParticles(points, seed = DUST.SEED) {
  if (!points.length) return [];
  let minX = Infinity;
  let maxX = -Infinity;
  let sy = 0;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    sy += p.y;
  }
  const span = maxX - minX;
  const cx = (minX + maxX) / 2;
  const cy = sy / points.length;
  const lerp = ([a, b], k) => a + (b - a) * k;
  let s = seed;
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  return points.map(pt => {
    // Random heading pulled outward from the amount's centre, so the left
    // glyphs fly left and the right ones right.
    const th = rnd() * 6.283;
    const ux0 = Math.cos(th) + (span ? ((pt.x - cx) / span) * 1.8 : 0);
    const uy0 = Math.sin(th) + (pt.y - cy) / 40;
    const n = Math.hypot(ux0, uy0) || 1;
    const d =
      (span ? ((pt.x - minX) / span) * DUST.DELAY_SPREAD : 0) +
      rnd() * DUST.DELAY_JITTER;
    return {
      hx: pt.x,
      hy: pt.y,
      ux: ux0 / n,
      uy: uy0 / n,
      r1: lerp(DUST.BURST_R, Math.pow(rnd(), 1.4)),
      r2: lerp(DUST.SPREAD_R, Math.pow(rnd(), 0.6)),
      d,
      e: rnd() * DUST.EXPAND_JITTER,
      ph: rnd() * 6.283,
      s: 0.8 + rnd() * rnd() * 1.7, // mostly fine, a few coarse grains
    };
  });
}

// Slide progress → virtual time, linear: the dissolve front follows the thumb.
export function slideTime(sweep) {
  'worklet';
  return sweep * SWEEP_MS;
}

// Committed: the clock runs on from where the slide left it (`sweep0`, 0 when
// there was no slide). tm = real ms since commit.
export function commitTime(sweep0, tm) {
  'worklet';
  return slideTime(sweep0) + tm * DUST.COMMIT_RATE;
}

// Scrub: the slide progress (0-1) drives the clock.
export function sweepAt(p, sweep, wt) {
  'worklet';
  return atTime(p, slideTime(sweep), wt);
}

export function scatterAt(p, sweep0, tm, wt) {
  'worklet';
  return atTime(p, commitTime(sweep0, tm), wt);
}

// How far a grain has left the solid glyph at virtual time vt: 0 = the glyph
// is still whole there, 1 = its spot is empty. Until a grain releases, the
// amount is drawn as solid text, not as grains.
export function releasedAt(p, vt) {
  'worklet';
  return clamp01((vt - p.d) / DUST.RELEASE_MS);
}

// Condense progress of one grain: 1 = still out, 0 = landed.
export function condenseOut(p, t) {
  'worklet';
  return (
    1 -
    inOutCubic(
      clamp01((t - p.d * DUST.CONDENSE_DELAY_SCALE) / DUST.CONDENSE_MS),
    )
  );
}

// Landing: the grain's spot in the solid glyph fills in as it arrives.
export function condenseReleased(p, t) {
  'worklet';
  return clamp01(condenseOut(p, t) * 8);
}

// Back into the amount from the spread cloud (the Sent screen, or a failed
// send on the review screen). wt: wander clock, as in the other modes.
export function condenseAt(p, t, wt) {
  'worklet';
  const k = condenseOut(p, t);
  return pointAt(p, k, k, wt);
}

export function condenseEndMs(particles) {
  if (!particles.length) return 0;
  let max = 0;
  for (const p of particles) if (p.d > max) max = p.d;
  return max * DUST.CONDENSE_DELAY_SCALE + DUST.CONDENSE_MS;
}

// Flat Float32Array layout per grain for the UI-thread render loop: avoids
// copying thousands of JS objects across worklet runtimes and eliminates
// per-grain trig calls via angle-addition identities.
//  0: hx, 1: hy, 2: ux, 3: uy, 4: r1, 5: dr (r2 - r1),
//  6: d, 7: tExpand (d + SCATTER_MS + EXPAND_DELAY + e),
//  8: dCondense (d * CONDENSE_DELAY_SCALE), 9: sHalf (s * 0.5),
// 10: cosPh, 11: sinPh, 12: cosPh17, 13: sinPh17
export const PARTICLE_STRIDE = 14;

export function packParticles(particles) {
  const count = particles.length;
  const buf = new Float32Array(count * PARTICLE_STRIDE);
  if (!count) {
    return { buf, count: 0, minD: 0, maxD: 0, minDCondense: 0, endMs: 0 };
  }
  let minD = Infinity;
  let maxD = -Infinity;
  const baseExpand = DUST.SCATTER_MS + DUST.EXPAND_DELAY;
  for (let i = 0; i < count; i++) {
    const p = particles[i];
    const o = i * PARTICLE_STRIDE;
    const d = p.d;
    if (d < minD) minD = d;
    if (d > maxD) maxD = d;
    buf[o] = p.hx;
    buf[o + 1] = p.hy;
    buf[o + 2] = p.ux;
    buf[o + 3] = p.uy;
    buf[o + 4] = p.r1;
    buf[o + 5] = p.r2 - p.r1;
    buf[o + 6] = d;
    buf[o + 7] = d + baseExpand + p.e;
    buf[o + 8] = d * DUST.CONDENSE_DELAY_SCALE;
    buf[o + 9] = p.s * 0.5;
    buf[o + 10] = Math.cos(p.ph);
    buf[o + 11] = Math.sin(p.ph);
    const ph17 = p.ph * 1.7;
    buf[o + 12] = Math.cos(ph17);
    buf[o + 13] = Math.sin(ph17);
  }
  return {
    buf,
    count,
    minD,
    maxD,
    minDCondense: minD * DUST.CONDENSE_DELAY_SCALE,
    endMs: maxD * DUST.CONDENSE_DELAY_SCALE + DUST.CONDENSE_MS,
  };
}

// One-shot hand-off of the sent amount from the confirm screen to the Sent
// screen: { text, startedAt, box }. box is the review's measured amount box;
// the Sent screen sizes its dust from it, so it reuses the review's sampling
// and draws on its first frame (no layout round trip) right over the review's
// cloud.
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

// Success on a review screen: let the cloud spread for at least
// MIN_SCATTER_MS since commit before the Sent screen opens. No dust (reduced
// motion): no wait.
export async function waitForDustSpread(reduced) {
  if (reduced || !handoff) return;
  const wait = DUST.MIN_SCATTER_MS - (Date.now() - handoff.startedAt);
  if (wait > 0) await new Promise(res => setTimeout(res, wait));
}

export function clearDustHandoff() {
  handoff = null;
}
