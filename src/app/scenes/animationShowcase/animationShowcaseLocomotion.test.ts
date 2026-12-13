import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import {
  DROP_HEIGHTS,
  LEDGE,
  LOCOMOTION_HEIGHT,
  LOCOMOTION_LEGS,
  LOCOMOTION_MAX_VELOCITY,
  LOCOMOTION_RADIUS,
  mirrorLegs,
  RAMP,
  RAMP_RUN,
  RING_VELOCITIES,
  START_ANGLES,
  type LocomotionLeg,
} from './animationShowcaseLocomotion';
import { getCopyX, isInRowView, SHOWCASE_ROWS } from './animationShowcaseRows';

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

/** Reads a JSON file of the scene's folder */
const readSceneFile = <T>(name: string) =>
  JSON.parse(readFileSync(new URL(`./${name}`, import.meta.url), 'utf8')) as T;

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

type SceneJson = {
  geometries: { id: string; params?: { width: number; height: number; depth: number } }[];
  meshes: {
    props: {
      appId: string;
      geo: string;
      position: { x: number; y: number; z: number };
      rotation?: { x: number; y: number; z: number };
      physics?: { colliders: { type: string }[] };
    };
  }[];
  physicsBodies: {
    id: string;
    position: { x: number; z: number };
    colliders: { hx: number; hz: number }[];
  }[];
};

test("the ledges and ramps are the scene JSON's blocks, at each copy's outer side, on its ground", () => {
  const scene = readSceneFile<SceneJson>('animationShowcase.scene.json');
  const row = SHOWCASE_ROWS.find(({ id }) => id === 'locomotion')!;
  const ground = scene.physicsBodies.find(({ id }) => id === 'animationShowcaseLocomotionGround')!;
  const block = (appId: string) => {
    const mesh = scene.meshes.find(({ props }) => props.appId === appId)!.props;
    expect(mesh.physics?.colliders, appId).toEqual([{ type: 'BOX' }]);
    const size = scene.geometries.find(({ id }) => id === mesh.geo)!.params!;
    return { ...mesh, size };
  };
  const close = (actual: number, expected: number, what: string) =>
    expect(Math.abs(actual - expected), what).toBeLessThan(1e-3);
  const angle = (RAMP.angle * Math.PI) / 180;
  const forwardMiddle = (RAMP.minForward + RAMP.maxForward) / 2;
  for (const [side, x0] of [
    ['Right', getCopyX(row, 1)],
    ['Left', getCopyX(row, 0)],
  ] as const) {
    // Outward: +x for the copy on the right, -x for the mirrored one
    const sign = Math.sign(x0);
    const ledge = block(`animationShowcaseLedge${side}`);
    close(ledge.position.x, x0 + (sign * (LEDGE.minLeft + LEDGE.maxLeft)) / 2, 'ledge x');
    close(ledge.position.y, LEDGE.height / 2, 'ledge y');
    close(ledge.position.z, row.z + (LEDGE.minForward + LEDGE.maxForward) / 2, 'ledge z');
    close(ledge.size.width, LEDGE.maxLeft - LEDGE.minLeft, 'ledge width');
    close(ledge.size.height, LEDGE.height, 'ledge height');
    close(ledge.size.depth, LEDGE.maxForward - LEDGE.minForward, 'ledge depth');
    // The ramp's box: its top face the slope, from its top edge down toward the copy
    const ramp = block(`animationShowcaseRamp${side}`);
    close(ramp.size.width, RAMP.height / Math.sin(angle), 'ramp length');
    close(ramp.size.depth, RAMP.maxForward - RAMP.minForward, 'ramp depth');
    close(ramp.rotation!.z, sign * angle, 'ramp angle');
    const faceLeft = RAMP.topLeft - RAMP_RUN / 2;
    const half = ramp.size.height / 2;
    close(ramp.position.x, x0 + sign * (faceLeft + half * Math.sin(angle)), 'ramp x');
    close(ramp.position.y, RAMP.height / 2 - half * Math.cos(angle), 'ramp y');
    close(ramp.position.z, row.z + forwardMiddle, 'ramp z');
    const top = block(`animationShowcaseRampTop${side}`);
    close(top.position.x, x0 + sign * (RAMP.topLeft + RAMP.topWidth / 2), 'ramp top x');
    close(top.size.width, RAMP.topWidth, 'ramp top width');
    close(top.size.height, RAMP.height, 'ramp top height');
    close(top.position.z, row.z + forwardMiddle, 'ramp top z');
    // On the row's ground body, and in its preset's view (the scene's camera: 50°, at the scene
    // runner's 16:9), the ramp's top and the ledge's outer corners
    const outer = Math.abs(x0) + RAMP.topLeft + RAMP.topWidth;
    expect(outer).toBeLessThanOrEqual(ground.position.x + ground.colliders[0].hx);
    expect(row.z + LEDGE.minForward).toBeGreaterThanOrEqual(
      ground.position.z - ground.colliders[0].hz
    );
    const rampOuter = RAMP.topLeft + RAMP.topWidth;
    const corners = [
      [rampOuter, RAMP.height, RAMP.minForward],
      [rampOuter, RAMP.height, RAMP.maxForward],
      [LEDGE.maxLeft, LEDGE.height, LEDGE.minForward],
      [LEDGE.maxLeft, LEDGE.height, LEDGE.maxForward],
    ].map(([left, y, forward]) => [x0 + sign * left, y, row.z + forward]);
    for (const [x, y, z] of corners) {
      expect(isInRowView(row, 50, 16 / 9, x, y, z), `${side} ${x}, ${y}, ${z}`).toBe(true);
    }
  }
});

test("the places are on the blocks' tops and faces, at the characters' size", () => {
  type CharacterJson = {
    controller: { params: { config: { height: number; radius: number } } };
  };
  for (const name of ['animationShowcaseLocomotion', 'animationShowcaseLocomotionMpfb']) {
    const { config } = readSceneFile<CharacterJson>(`${name}.character.json`).controller.params;
    expect([config.height, config.radius], name).toEqual([LOCOMOTION_HEIGHT, LOCOMOTION_RADIUS]);
  }
  const places = LOCOMOTION_LEGS.flatMap(({ place }) => (place ? [place] : []));
  expect(places).toHaveLength(2);
  const [onLedge, onRamp] = places;
  expect(onLedge[0]).toBeGreaterThan(LEDGE.minLeft);
  expect(onLedge[0]).toBeLessThan(LEDGE.maxLeft);
  expect(onLedge[2] - LOCOMOTION_HEIGHT / 2 - LEDGE.height).toBeCloseTo(0.02, 9);
  // The bottom sphere's centre is the radius (and the clearance) off the face along its normal
  const angle = (RAMP.angle * Math.PI) / 180;
  const sphereLeft = onRamp[0];
  const sphereY = onRamp[2] - (LOCOMOTION_HEIGHT / 2 - LOCOMOTION_RADIUS);
  // The face's plane: through its top edge, rising toward +left
  const distance =
    (sphereY - RAMP.height) * Math.cos(angle) - (sphereLeft - RAMP.topLeft) * Math.sin(angle);
  expect(distance).toBeCloseTo(LOCOMOTION_RADIUS + 0.02, 9);
  expect(sphereLeft).toBeLessThan(RAMP.topLeft);
  expect(sphereLeft).toBeGreaterThan(RAMP.topLeft - RAMP_RUN);
});

/** The toolkit graph's hard landing line (`landSpeed`, m/s): under it the dip, past it a hard
 * landing or a roll */
const HARD_LANDING = 6.5;

test("the drops land on their side of the graph's hard line and the characters' tumble", () => {
  type CharacterJson = {
    controller: { params: { config: { tumblingGroundSpeedThreshold: number } } };
  };
  const thresholds = ['animationShowcaseLocomotion', 'animationShowcaseLocomotionMpfb'].map(
    (name) =>
      readSceneFile<CharacterJson>(`${name}.character.json`).controller.params.config
        .tumblingGroundSpeedThreshold
  );
  expect(new Set(thresholds).size).toBe(1);
  const [tumble] = thresholds;
  const landSpeeds = DROP_HEIGHTS.map((height) => Math.sqrt(2 * 9.81 * height));
  // A dip (its weight 0 under 3.5 m/s), a hard landing, a tumble, with a margin each
  expect(landSpeeds[0]).toBeGreaterThan(3.5 + 0.5);
  expect(landSpeeds[0]).toBeLessThan(HARD_LANDING - 0.5);
  expect(landSpeeds[1]).toBeGreaterThan(HARD_LANDING + 0.5);
  expect(landSpeeds[1]).toBeLessThan(tumble - 0.5);
  // At a jog too: the ground tumble reads the whole speed
  expect(Math.sqrt(landSpeeds[1] ** 2 + 4 ** 2)).toBeLessThan(tumble);
  expect(landSpeeds[2]).toBeGreaterThan(tumble);
});

/** The toolkit graph's lines (its rows' and the Phrase's conditions, p385 L21): a start's angle
 * bands (degrees from the visual's facing), and the speed between a walk and a jog start, and
 * under which no pivot plays */
const FORWARD_START_MAX = 45;
const SIDE_START_MAX = 135;
const JOG_SPEED = 2.5;

const speedOf = ([left, forward]: [number, number]) => Math.sqrt(left * left + forward * forward);
const degreesOf = ([left, forward]: [number, number]) =>
  (Math.atan2(left, forward) * 180) / Math.PI;
const wrapDegrees = (angle: number) => ((((angle + 180) % 360) + 360) % 360) - 180;

for (const [name, legs] of [
  ['unmirrored', LOCOMOTION_LEGS],
  ['mirrored', mirrorLegs(LOCOMOTION_LEGS)],
] as const) {
  test(`${name}: each start is from standing, at its angle's band and its gait's speed`, () => {
    // The body's facing (degrees left of the camera's) before each leg
    let facing = 0;
    const seen = new Set<string>();
    legs.forEach((leg, i) => {
      if (leg.kind === 'MOVE' && leg.turnsToMove && / start, /.test(leg.label)) {
        const [, tier, start] = /^(walk|jog) start, (.+): /.exec(leg.label)!;
        expect(legs[i - 1].kind, leg.label).toBe('WAIT');
        const angle = wrapDegrees(degreesOf(leg.velocity) - facing);
        const side = Math.abs(angle);
        if (start === 'forward') expect(side, leg.label).toBeLessThan(FORWARD_START_MAX);
        else {
          expect(Math.sign(angle), leg.label).toBe(start.endsWith('left') ? 1 : -1);
          if (start.startsWith('90°')) {
            expect(side, leg.label).toBeGreaterThan(FORWARD_START_MAX);
            expect(side, leg.label).toBeLessThan(SIDE_START_MAX);
          } else expect(side, leg.label).toBeGreaterThan(SIDE_START_MAX);
        }
        const speed = speedOf(leg.velocity);
        if (tier === 'walk') expect(speed, leg.label).toBeLessThan(JOG_SPEED);
        else expect(speed, leg.label).toBeGreaterThan(JOG_SPEED);
        seen.add(`${tier} ${start}`);
      }
      if (leg.kind === 'MOVE') facing = leg.turnsToMove ? degreesOf(leg.velocity) : 0;
      else if (!leg.turnsToMove) facing = leg.turn ? NaN : leg.face ?? 0;
    });
    expect(seen.size).toBe(START_ANGLES.length * 2);
  });

  test(`${name}: each pivot reverses a move over the jog's speed, on its side`, () => {
    const sides: string[] = [];
    legs.forEach((leg, i) => {
      if (leg.kind !== 'MOVE' || !leg.label.startsWith('pivot ')) return;
      const before = legs[i - 1];
      expect(before.kind, leg.label).toBe('MOVE');
      if (before.kind !== 'MOVE') return;
      expect(leg.turnsToMove && before.turnsToMove, leg.label).toBe(true);
      expect(speedOf(before.velocity), leg.label).toBeGreaterThan(JOG_SPEED);
      const [vLeft, vForward] = before.velocity;
      const [iLeft, iForward] = leg.velocity;
      const dot = (vLeft * iLeft + vForward * iForward) / speedOf(before.velocity);
      expect(dot / speedOf(leg.velocity), leg.label).toBeLessThan(-Math.SQRT1_2);
      // The graph's side: the cross product's sign, left at 0 or over
      const side = vForward * iLeft - vLeft * iForward >= 0 ? 'left' : 'right';
      expect(leg.label.startsWith(`pivot ${side}:`), leg.label).toBe(true);
      sides.push(side);
    });
    expect(sides.sort()).toEqual(['left', 'right']);
  });
}
