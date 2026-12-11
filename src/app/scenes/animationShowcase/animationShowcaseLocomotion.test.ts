import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import {
  LOCOMOTION_LEGS,
  LOCOMOTION_MAX_VELOCITY,
  RING_VELOCITIES,
  type LocomotionLeg,
} from './animationShowcaseLocomotion';
import { getCopyX, SHOWCASE_ROWS } from './animationShowcaseRows';

type MoveLeg = Extract<LocomotionLeg, { kind: 'MOVE' }>;
/** A star's eight legs: from the first leg labelled for its tier on */
const starLegs = (prefix: string) => {
  const first = LOCOMOTION_LEGS.findIndex(({ label }) => label.startsWith(prefix));
  return LOCOMOTION_LEGS.slice(first, first + 8).filter(
    (leg): leg is MoveLeg => leg.kind === 'MOVE' && leg.label.startsWith(prefix)
  );
};

test('each star runs the eight directions once, at 135° steps, and closes at its start', () => {
  for (const tier of ['walk,', 'jog,', 'sprint speed,']) {
    const legs = starLegs(tier);
    expect(legs, tier).toHaveLength(8);
    const directions = legs.map(({ velocity: [left, forward] }) =>
      Math.round((Math.atan2(left, forward) * 180) / Math.PI)
    );
    expect(new Set(directions.map((angle) => (angle + 360) % 360)).size, tier).toBe(8);
    for (let i = 1; i < directions.length; i++) {
      expect((directions[i] - directions[i - 1] + 720) % 360, tier).toBe(135);
    }
    const last = legs[legs.length - 1].to;
    expect(Math.abs(last[0]) + Math.abs(last[1]), tier).toBeLessThan(1e-9);
    // Each leg's line is its velocity's: its end is the one before's along it
    let from = [0, 0];
    for (const { to, velocity } of legs) {
      const cross = (to[0] - from[0]) * velocity[1] - (to[1] - from[1]) * velocity[0];
      expect(Math.abs(cross), tier).toBeLessThan(1e-9);
      from = to;
    }
  }
});

test("the rings' velocities are the toolkit graph's move points", () => {
  // Read as data: the app imports no toolkit file
  const graph = JSON.parse(
    readFileSync(
      new URL(
        '../../../toolkit/animations/humanoidLocomotion/humanoidLocomotion.animGraph.json',
        import.meta.url
      ),
      'utf8'
    )
  ) as {
    layers: {
      states: {
        name: string;
        motion: { phrase?: { loop: { blend2D?: { points: PointDef[] } } } };
      }[];
    }[];
  };
  type PointDef = { slot: string; at: [number, number] };
  // move is a Phrase: its loop the blend space
  const move = graph.layers[0].states.find(({ name }) => name === 'move')!;
  const points = move.motion.phrase!.loop.blend2D!.points;
  const slotOf = (tier: string, direction: string) =>
    tier +
    direction
      .split('-')
      .map((part) => ({ forward: 'Fwd', back: 'Bwd', left: 'Left', right: 'Right' })[part])
      .join('');
  for (const [tier, ring] of Object.entries(RING_VELOCITIES)) {
    for (const [direction, velocity] of Object.entries(ring)) {
      const point = points.find(({ slot }) => slot === slotOf(tier, direction));
      expect(point?.at, `${tier} ${direction}`).toEqual(velocity);
    }
  }
});

test('no leg is faster than the characters can go, and every leg stays in the row’s area', () => {
  const row = SHOWCASE_ROWS.find(({ id }) => id === 'locomotion')!;
  const area = row.area!;
  for (const leg of LOCOMOTION_LEGS) {
    if (leg.kind !== 'MOVE') continue;
    const speed = Math.sqrt(leg.velocity[0] ** 2 + leg.velocity[1] ** 2);
    expect(speed, leg.label).toBeLessThanOrEqual(LOCOMOTION_MAX_VELOCITY + 1e-9);
    for (let i = 0; i < row.copies.length; i++) {
      // The copy on the left runs it mirrored (the scene file's choice)
      const x0 = getCopyX(row, i);
      const x = x0 + (x0 < 0 ? -leg.to[0] : leg.to[0]);
      const z = row.z + leg.to[1];
      // A metre's room for the corners and the stops' slides inside the area
      expect(x, leg.label).toBeGreaterThanOrEqual(area.minX + 1);
      expect(x, leg.label).toBeLessThanOrEqual(area.maxX - 1);
      expect(z, leg.label).toBeGreaterThanOrEqual(area.minZ + 1);
      expect(z, leg.label).toBeLessThanOrEqual(area.maxZ - 1);
    }
  }
});
