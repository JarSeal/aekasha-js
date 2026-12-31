import { expect, test } from 'vitest';
import scene from './animationShowcase.scene.json';
import {
  CARRY,
  getCarryX,
  getWindX,
  isReaching,
  REACH,
  STRIKES,
  WIND,
  writeReachOrb,
} from './animationShowcaseCreatures';
import {
  CREATURE_HORSE_CLIPS,
  CREATURE_TENTACLE_CASES,
  getCopyX,
  SHOWCASE_ROWS,
} from './animationShowcaseRows';

/** The scene runner's probe, s (120 steps at 60) */
const PROBE = 2;
/** The strike's lash at its widest after the request, s (`CreatureSprings.test.ts`' strike) */
const LASH = 0.83;

test('the row: five tentacles in front, five horses behind, the graphs and sets in the scene', () => {
  const row = SHOWCASE_ROWS.find(({ id }) => id === 'creatures')!;
  expect(row.lines?.columns).toBe(CREATURE_TENTACLE_CASES.length);
  expect(row.copies.map(({ label }) => label)).toEqual([
    ...CREATURE_TENTACLE_CASES,
    ...CREATURE_HORSE_CLIPS,
  ]);
  expect(row.copies.map(({ importId }) => importId)).toEqual([
    ...CREATURE_TENTACLE_CASES.map(() => 'tentacle'),
    ...CREATURE_HORSE_CLIPS.map(() => 'horse'),
  ]);
  for (const id of ['tentacle', 'horse']) {
    expect(scene.animGraphs).toContain(id);
    expect(scene.clipSets).toContain(id);
  }
  // The carried tentacle's sway stays short of the next column (the striking one)
  expect(CARRY.reach).toBeLessThan(getCopyX(row, 2) - getCopyX(row, 1) - 1);
});

test('the scripts at the probe: the lash at its widest, the reach on, a gust', () => {
  expect(Math.abs(STRIKES.first + LASH - PROBE)).toBeLessThan(0.1);
  expect(isReaching(PROBE)).toBe(true);
  // Eased in over the graph's 0.4 s
  expect(PROBE - REACH.start).toBeGreaterThan(0.4);
  expect(getWindX(PROBE)).toBeGreaterThan(WIND.base + WIND.gust / 2);
});

test('the carry from rest out and back, the wind within its gust, the reach on and off', () => {
  expect(getCarryX(0)).toBeCloseTo(0);
  expect(getCarryX(CARRY.period / 2)).toBeCloseTo(CARRY.reach);
  expect(getCarryX(CARRY.period)).toBeCloseTo(0);
  for (let t = 0; t < 12; t += 0.05) {
    expect(getWindX(t)).toBeGreaterThanOrEqual(WIND.base);
    expect(getWindX(t)).toBeLessThanOrEqual(WIND.base + WIND.gust + 1e-9);
  }
  expect(isReaching(REACH.start - 0.01)).toBe(false);
  expect(isReaching(REACH.start + REACH.on + 0.01)).toBe(false);
  expect(isReaching(REACH.start + REACH.on + REACH.off + 0.01)).toBe(true);
  const orb = writeReachOrb(2, 10, 0, { x: 0, y: 0, z: 0 });
  expect(orb).toEqual({
    x: 2 + REACH.centre.x + REACH.radius,
    y: REACH.centre.y,
    z: 10 + REACH.centre.z,
  });
});
