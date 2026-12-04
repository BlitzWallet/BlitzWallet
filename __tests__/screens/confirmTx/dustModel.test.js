/*
 * Failure list (written before the implementation):
 *  - Not deterministic across calls.
 *  - A particle is off home at t = 0.
 *  - The cloud never reaches alpha 0.5.
 *  - Condense never lands exactly home.
 *  - Right-hand particles move before left-hand ones.
 *  - NaN when every point shares one x.
 *  - The hand-off leaks across sends.
 *  - A stale hand-off is honoured.
 *  - The empty input throws.
 */
import {
  DUST,
  PARTICLE_STRIDE,
  SWEEP_MS,
  makeParticles,
  packParticles,
  scatterAt,
  condenseAt,
  condenseEndMs,
  condenseReleased,
  releasedAt,
  setDustHandoff,
  takeDustHandoff,
} from '../../../app/screens/inAccount/confirmTx/dustModel';

const pts = [
  { x: 0, y: 0 },
  { x: 50, y: 10 },
  { x: 100, y: 20 },
];

test('same seed → identical particles', () =>
  expect(makeParticles(pts)).toEqual(makeParticles(pts)));

test('scatter t=0 is home, opaque', () => {
  const p = makeParticles(pts)[0];
  expect(scatterAt(p, 0, 0, 0)).toEqual({ x: p.hx, y: p.hy, a: 1 });
});

test('scatter ends at cloud alpha', () => {
  const p = makeParticles(pts)[2];
  expect(scatterAt(p, 0, 5000, 0).a).toBeCloseTo(0.5, 5);
});

test('condense ends home, opaque', () => {
  const P = makeParticles(pts);
  const e = condenseEndMs(P);
  for (const p of P)
    expect(condenseAt(p, e, 2000)).toEqual({ x: p.hx, y: p.hy, a: 1 });
});

test('left starts before right', () => {
  const P = makeParticles(pts);
  expect(P[0].d - 120).toBeLessThan(P[2].d); // jitter-safe: d0 ≤ 120, d2 ≥ 450
});

test('single column → finite delays', () =>
  makeParticles([
    { x: 5, y: 0 },
    { x: 5, y: 9 },
  ]).forEach(p => expect(Number.isFinite(p.d)).toBe(true)));

test('empty → [] and end 0', () => {
  expect(makeParticles([])).toEqual([]);
  expect(condenseEndMs([])).toBe(0);
});

test('handoff is taken once', () => {
  setDustHandoff({ text: '$1', startedAt: 1000 });
  expect(takeDustHandoff(2000)).toMatchObject({ text: '$1' });
  expect(takeDustHandoff(2000)).toBeNull();
});

test('stale handoff ignored', () => {
  setDustHandoff({ text: '$1', startedAt: 0 });
  expect(takeDustHandoff(180001)).toBeNull();
});

test('packParticles matches particle model across scatter and condense', () => {
  const P = makeParticles(pts);
  const packed = packParticles(P);
  expect(packed.count).toBe(P.length);
  expect(packed.buf).toBeInstanceOf(Float32Array);
  expect(packed.buf.length).toBe(P.length * PARTICLE_STRIDE);
  expect(packed.endMs).toBeCloseTo(condenseEndMs(P), 5);
  expect(packed.minD).toBe(Math.min(...P.map(p => p.d)));
  expect(packed.maxD).toBe(Math.max(...P.map(p => p.d)));

  // Verify angle-addition + packed layout matches scatterAt and condenseAt.
  const wt = 1796000123456;
  const s1 = Math.sin(wt * 0.0011);
  const c1 = Math.cos(wt * 0.0011);
  const s2 = Math.sin(wt * 0.0013);
  const c2 = Math.cos(wt * 0.0013);

  for (const tm of [0, 150, 500, 1200, 3000]) {
    const vt = 0.4 * SWEEP_MS + tm * DUST.COMMIT_RATE;
    for (let i = 0; i < P.length; i++) {
      const o = i * PARTICLE_STRIDE;
      const b = packed.buf;
      const tau = vt - b[o + 6];
      const r =
        tau <= 0 ? 0 : tau >= DUST.RELEASE_MS ? 1 : tau / DUST.RELEASE_MS;
      expect(r).toBeCloseTo(releasedAt(P[i], vt), 4);
      const kb =
        tau <= 0
          ? 0
          : tau >= DUST.SCATTER_MS
          ? 1
          : 1 - Math.pow(1 - tau / DUST.SCATTER_MS, 3);
      const tExp = vt - b[o + 7];
      const ke =
        tExp <= 0
          ? 0
          : tExp >= DUST.EXPAND_MS
          ? 1
          : 1 - Math.pow(1 - tExp / DUST.EXPAND_MS, 3);
      const rad = b[o + 4] * kb + b[o + 5] * ke;
      const ys = 1.2 + 0.4 * ke;
      const px =
        b[o] + b[o + 2] * rad + (s1 * b[o + 10] + c1 * b[o + 11]) * 5 * kb;
      const py =
        b[o + 1] +
        b[o + 3] * rad * ys -
        DUST.BURST_LIFT * kb * (1 - ke) +
        (c2 * b[o + 12] - s2 * b[o + 13]) * 4 * kb;
      const alpha =
        1 -
        (1 - DUST.BURST_ALPHA) * kb -
        (DUST.BURST_ALPHA - DUST.CLOUD_ALPHA) * ke;
      const ref = scatterAt(P[i], 0.4, tm, wt);
      expect(px).toBeCloseTo(ref.x, 3);
      expect(py).toBeCloseTo(ref.y, 3);
      expect(alpha).toBeCloseTo(ref.a, 4);
    }
  }

  // Condense all-released threshold: every grain has condenseReleased === 1.
  const thresholdTm = packed.minDCondense + DUST.CONDENSE_MS * 0.685;
  for (const p of P) {
    expect(condenseReleased(p, thresholdTm)).toBe(1);
  }
  for (const tm of [0, 200, 450, 700, packed.endMs]) {
    for (let i = 0; i < P.length; i++) {
      const o = i * PARTICLE_STRIDE;
      const b = packed.buf;
      const dtc = tm - b[o + 8];
      let k;
      if (dtc <= 0) k = 1;
      else if (dtc >= DUST.CONDENSE_MS) k = 0;
      else {
        const u = dtc / DUST.CONDENSE_MS;
        k = u < 0.5 ? 1 - 4 * u * u * u : Math.pow(-2 * u + 2, 3) * 0.5;
      }
      const rad = (b[o + 4] + b[o + 5]) * k;
      const ys = 1.2 + 0.4 * k;
      const px =
        b[o] + b[o + 2] * rad + (s1 * b[o + 10] + c1 * b[o + 11]) * 5 * k;
      const py =
        b[o + 1] +
        b[o + 3] * rad * ys -
        DUST.BURST_LIFT * k * (1 - k) +
        (c2 * b[o + 12] - s2 * b[o + 13]) * 4 * k;
      const alpha = 1 - (1 - DUST.CLOUD_ALPHA) * k;
      const ref = condenseAt(P[i], tm, wt);
      expect(px).toBeCloseTo(ref.x, 3);
      expect(py).toBeCloseTo(ref.y, 3);
      expect(alpha).toBeCloseTo(ref.a, 4);
    }
  }
});

test('packParticles handles empty input', () => {
  const packed = packParticles([]);
  expect(packed.count).toBe(0);
  expect(packed.buf.length).toBe(0);
  expect(packed.endMs).toBe(0);
});
