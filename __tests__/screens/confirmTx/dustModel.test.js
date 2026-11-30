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
  makeParticles,
  scatterAt,
  condenseAt,
  condenseEndMs,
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
