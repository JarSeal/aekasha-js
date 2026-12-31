import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import {
  DROP_HEIGHTS,
  HILL,
  HILL_ENDS,
  HILL_SLOPE_RUN,
  HILL_STEP_COUNT,
  HILL_STEPS_LEFT,
  HILL_TOP_LEFT,
  LEDGE,
  LOCOMOTION_CROUCH_MULTIPLIER,
  LOCOMOTION_HEIGHT,
  LOCOMOTION_HILL_LEG,
  LOCOMOTION_LEAN_LEG,
  LOCOMOTION_WALL_LEG,
  LOCOMOTION_LEGS,
  LOCOMOTION_MAX_VELOCITY,
  LOCOMOTION_RADIUS,
  mirrorLegs,
  RAMP,
  RAMP_RUN,
  RING_VELOCITIES,
  SHELTER,
  START_ANGLES,
  type LocomotionLeg,
  BRACE_SPOT,
  WALL_SPOT,
  WALL_STOP_SLIDE,
  LEAN_CIRCLE,
  LEAN_LAP_LEGS,
  LEAN_START,
} from './animationShowcaseLocomotionLegs';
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
  for (const tier of ['walk,', 'jog,', 'sprint speed,', 'crouch,']) {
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
        motion: {
          blend2D?: { points: PointDef[] };
          phrase?: { loop: { blend2D?: { points: PointDef[] } } };
        };
      }[];
    }[];
  };
  type PointDef = { slot: string; at: [number, number] };
  const stateOf = (name: string) => graph.layers[0].states.find((state) => state.name === name)!;
  // move is a Phrase (its loop the blend space), crouchMove the blend space
  const points = [
    ...stateOf('move').motion.phrase!.loop.blend2D!.points,
    ...stateOf('crouchMove').motion.blend2D!.points,
  ];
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

/** How far the run over the hill slides past its leg's end, m: a stop from the jog loop's speed
 * on the characters' capsule (measured 2026-12-13: 3.06 m) */
const RUN_SLIDE = 3.1;

test('no leg is faster than the characters can go, and every leg stays in the row’s area or on its far side', () => {
  const row = SHOWCASE_ROWS.find(({ id }) => id === 'locomotion')!;
  const area = row.area!;
  const ground = readSceneFile<SceneJson>('animationShowcase.scene.json').physicsBodies.find(
    ({ id }) => id === 'animationShowcaseLocomotionGround'
  )!;
  const groundMinZ = ground.position.z - ground.colliders[0].hz;
  const groundMaxX = ground.position.x + ground.colliders[0].hx;
  for (const leg of LOCOMOTION_LEGS) {
    if (leg.kind !== 'MOVE') continue;
    const speed = Math.sqrt(leg.velocity[0] ** 2 + leg.velocity[1] ** 2);
    const maxSpeed = LOCOMOTION_MAX_VELOCITY * (leg.crouch ? LOCOMOTION_CROUCH_MULTIPLIER : 1);
    expect(speed, leg.label).toBeLessThanOrEqual(maxSpeed + 1e-9);
    for (let i = 0; i < row.copies.length; i++) {
      // The copy on the left runs it mirrored (the scene file's choice)
      const x0 = getCopyX(row, i);
      const x = x0 + (x0 < 0 ? -leg.to[0] : leg.to[0]);
      const z = row.z + leg.to[1];
      expect(z, leg.label).toBeLessThanOrEqual(area.maxZ - 1);
      if (z >= area.minZ + 1) {
        // A metre's room for the corners and the stops' slides inside the area
        expect(x, leg.label).toBeGreaterThanOrEqual(area.minX + 1);
        expect(x, leg.label).toBeLessThanOrEqual(area.maxX - 1);
        continue;
      }
      // Behind it, the hill's and the roof's lanes: on the ground and in the preset's view
      expect(Math.abs(x), leg.label).toBeLessThanOrEqual(groundMaxX - 1);
      expect(z, leg.label).toBeGreaterThanOrEqual(groundMinZ + 1);
      expect(isInRowView(row, 50, 16 / 9, x, LOCOMOTION_HEIGHT, z), leg.label).toBe(true);
    }
  }
  // The run over the hill stops at its outer end with a slide that stays on the ground
  const outer = getCopyX(row, 1) + HILL_ENDS[1] + RUN_SLIDE + LOCOMOTION_RADIUS;
  expect(outer).toBeLessThanOrEqual(groundMaxX);
});

type Vec3 = { x: number; y: number; z: number };
type SceneJson = {
  lights: { lightProps: { type: string; position?: Vec3; targetPos?: Vec3 } }[];
  geometries: { id: string; params?: { width: number; height: number; depth: number } }[];
  meshes: {
    props: {
      appId: string;
      geo: string;
      position: { x: number; y: number; z: number };
      rotation?: { x: number; y: number; z: number };
      physics?: { body?: { userData?: object }; colliders: { type: string }[] };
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

/** The dynamic controller's default `crouchHeight`, m, which the characters' config leaves: the
 * crouched capsule's top */
const CROUCH_HEIGHT = 1.2;
/** The steps a block is sampled in along each axis */
const SAMPLES = 6;

test("the hill and the low roof are the scene JSON's blocks behind each copy, out of the graph row's view", () => {
  const scene = readSceneFile<SceneJson>('animationShowcase.scene.json');
  const row = SHOWCASE_ROWS.find(({ id }) => id === 'locomotion')!;
  const graphRow = SHOWCASE_ROWS.find(({ id }) => id === 'graph')!;
  const ground = scene.physicsBodies.find(({ id }) => id === 'animationShowcaseLocomotionGround')!;
  const block = (appId: string, isStairs = false) => {
    const mesh = scene.meshes.find(({ props }) => props.appId === appId)!.props;
    expect(mesh.physics?.colliders, appId).toEqual([{ type: 'BOX' }]);
    expect(mesh.physics?.body?.userData, appId).toEqual(isStairs ? { isStairs: true } : undefined);
    const size = scene.geometries.find(({ id }) => id === mesh.geo)!.params!;
    return { ...mesh, size };
  };
  const close = (actual: number, expected: number, what: string) =>
    expect(Math.abs(actual - expected), what).toBeLessThan(1e-3);
  const angle = (HILL.angle * Math.PI) / 180;
  // The sun's direction, from its place toward its target
  const { position: from, targetPos: to } = scene.lights.find(
    ({ lightProps }) => lightProps.type === 'DIRECTIONAL'
  )!.lightProps;
  const sun = { x: to!.x - from!.x, y: to!.y - from!.y, z: to!.z - from!.z };
  for (const [side, x0] of [
    ['Right', getCopyX(row, 1)],
    ['Left', getCopyX(row, 0)],
  ] as const) {
    const sign = Math.sign(x0);
    const hillZ = row.z + HILL.forward;
    // The slope's box: its top face from the ground at `slopeLeft` up to the top's edge
    const slope = block(`animationShowcaseHillSlope${side}`);
    close(slope.size.width, HILL.height / Math.sin(angle), 'slope length');
    close(slope.size.depth, HILL.depth, 'slope depth');
    close(slope.rotation!.z, sign * angle, 'slope angle');
    const half = slope.size.height / 2;
    const faceLeft = HILL.slopeLeft + HILL_SLOPE_RUN / 2;
    close(slope.position.x, x0 + sign * (faceLeft + half * Math.sin(angle)), 'slope x');
    close(slope.position.y, HILL.height / 2 - half * Math.cos(angle), 'slope y');
    close(slope.position.z, hillZ, 'slope z');
    const top = block(`animationShowcaseHillTop${side}`, true);
    close(top.position.x, x0 + sign * (HILL_TOP_LEFT + HILL.topWidth / 2), 'top x');
    close(top.size.width, HILL.topWidth, 'top width');
    close(top.size.height, HILL.height, 'top height');
    close(top.position.z, hillZ, 'top z');
    // Each step a box from the ground to its tread, down outward
    expect(HILL_STEP_COUNT).toBe(3);
    for (let k = 1; k <= HILL_STEP_COUNT; k++) {
      const step = block(`animationShowcaseHillStep${k}${side}`, true);
      const tread = HILL.height - k * HILL.stepRise;
      close(step.position.x, x0 + sign * (HILL_STEPS_LEFT + (k - 0.5) * HILL.stepRun), 'step x');
      close(step.position.y, tread / 2, 'step y');
      close(step.size.height, tread, 'step height');
      close(step.size.width, HILL.stepRun, 'step width');
      close(step.position.z, hillZ, 'step z');
    }
    // The roof on its wall, over the crouched capsule and under the standing one
    expect(SHELTER.height).toBeGreaterThan(CROUCH_HEIGHT + 0.1);
    expect(SHELTER.height).toBeLessThan(LOCOMOTION_HEIGHT - 0.1);
    const roofX = x0 + (sign * (SHELTER.minLeft + SHELTER.maxLeft)) / 2;
    const roof = block(`animationShowcaseRoof${side}`);
    close(roof.position.x, roofX, 'roof x');
    close(roof.position.y, SHELTER.height + SHELTER.thickness / 2, 'roof y');
    close(roof.position.z, row.z + (SHELTER.minForward + SHELTER.maxForward) / 2, 'roof z');
    close(roof.size.width, SHELTER.maxLeft - SHELTER.minLeft, 'roof width');
    close(roof.size.height, SHELTER.thickness, 'roof thickness');
    close(roof.size.depth, SHELTER.maxForward - SHELTER.minForward, 'roof depth');
    const wall = block(`animationShowcaseRoofWall${side}`);
    close(wall.position.x, roofX, 'wall x');
    close(wall.position.y, (SHELTER.height + SHELTER.thickness) / 2, 'wall y');
    close(wall.position.z, row.z + SHELTER.minForward - SHELTER.wallDepth / 2, 'wall z');
    close(wall.size.height, SHELTER.height + SHELTER.thickness, 'wall height');
    // The crouched capsule (moved 0.26 m back by its lean) clears the wall in the roof's lane
    expect(SHELTER.forward - 0.26 - LOCOMOTION_RADIUS).toBeGreaterThan(SHELTER.minForward);
    // Each block (left, height, forward ranges) on the ground behind the copies' area, its top in
    // the preset's view; it and its shadow (the sun's, onto the ground) out of the whole frame of
    // the graph row's camera, which looks away from it, sampled through it (its edges cross the
    // frame's corners between its corners)
    const blocks = [
      [HILL.slopeLeft, HILL_STEPS_LEFT + HILL_STEP_COUNT * HILL.stepRun, HILL.height, HILL],
      [SHELTER.minLeft, SHELTER.maxLeft, SHELTER.height + SHELTER.thickness, SHELTER],
    ] as const;
    for (const [minLeft, maxLeft, height, block] of blocks) {
      const [minForward, maxForward] =
        block === SHELTER
          ? [SHELTER.minForward - SHELTER.wallDepth, SHELTER.maxForward]
          : [HILL.forward - HILL.depth / 2, HILL.forward + HILL.depth / 2];
      for (let i = 0; i <= SAMPLES; i++) {
        for (let j = 0; j <= SAMPLES; j++) {
          for (let k = 0; k <= SAMPLES; k++) {
            const left = minLeft + ((maxLeft - minLeft) * i) / SAMPLES;
            const y = (height * j) / SAMPLES;
            const forward = minForward + ((maxForward - minForward) * k) / SAMPLES;
            const [x, z] = [x0 + sign * left, row.z + forward];
            const at = `${side} ${x.toFixed(2)}, ${y.toFixed(2)}, ${z.toFixed(2)}`;
            const isTopCorner = j === SAMPLES && i % SAMPLES === 0 && k % SAMPLES === 0;
            if (isTopCorner) {
              expect(Math.abs(x), at).toBeLessThanOrEqual(
                ground.position.x + ground.colliders[0].hx
              );
              expect(z, at).toBeGreaterThanOrEqual(ground.position.z - ground.colliders[0].hz);
              expect(z, at).toBeLessThan(row.area!.minZ);
              expect(isInRowView(row, 50, 16 / 9, x, y, z), at).toBe(true);
            }
            expect(isInRowView(graphRow, 50, 16 / 9, x, y, z, 1), at).toBe(false);
            const [sx, sz] = [x + (sun.x * y) / -sun.y, z + (sun.z * y) / -sun.y];
            expect(isInRowView(graphRow, 50, 16 / 9, sx, 0, sz, 1), `shadow ${at}`).toBe(false);
          }
        }
      }
    }
  }
});

test("the places are on the blocks' tops and faces, at the characters' size", () => {
  type CharacterJson = {
    controller: {
      params: {
        config: {
          height: number;
          radius: number;
          crouchHeight?: number;
          crouchingMultiplier?: number;
        };
      };
    };
  };
  for (const name of ['animationShowcaseLocomotion', 'animationShowcaseLocomotionMpfb']) {
    const { config } = readSceneFile<CharacterJson>(`${name}.character.json`).controller.params;
    expect([config.height, config.radius], name).toEqual([LOCOMOTION_HEIGHT, LOCOMOTION_RADIUS]);
    // The crouch's defaults: the script's crouched speeds and the roof's height count on them
    expect([config.crouchHeight, config.crouchingMultiplier], name).toEqual([undefined, undefined]);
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

test("`?animationShowcaseLegs=hill`'s legs: a wait, the way to the hill, then the walk over it", () => {
  const [wait, back, standing, walk] = LOCOMOTION_LEGS.slice(
    LOCOMOTION_HILL_LEG,
    LOCOMOTION_HILL_LEG + 4
  );
  // A wait first, as the script's own start (a move first would end at once)
  expect(wait?.kind).toBe('WAIT');
  // From the copy's place, where the script starts: straight back to the hill's lane
  const { to, velocity } = back as MoveLeg;
  expect(back?.label).toBe('back to the hill');
  expect(to).toEqual([HILL_ENDS[0], HILL.forward]);
  expect(velocity[0]).toBeCloseTo(0);
  expect(velocity[1]).toBeLessThan(0);
  expect(standing?.kind).toBe('WAIT');
  expect(walk?.label).toMatch(/^walk up the slope, down the steps/);
});

// p404 Phase 4
test("`?animationShowcaseLegs=wall`'s legs: the ledge's side face beside, then ahead, in the hands' reach", () => {
  const [wait, to, beside, step, turned] = LOCOMOTION_LEGS.slice(
    LOCOMOTION_WALL_LEG,
    LOCOMOTION_WALL_LEG + 5
  );
  expect(wait?.kind).toBe('WAIT');
  expect((to as MoveLeg).to).toEqual(WALL_SPOT);
  expect(beside?.kind).toBe('WAIT');
  expect(step).toMatchObject({ kind: 'MOVE', to: BRACE_SPOT, turnsToMove: true });
  // Slow enough for the hands (the wall stop's speed < 0.8), turned to the face (+left)
  expect(Math.abs((step as MoveLeg).velocity[0])).toBeLessThan(0.8);
  expect((step as MoveLeg).velocity[0]).toBeGreaterThan(0);
  expect(turned).toMatchObject({ kind: 'WAIT', face: 90 });
  // On the face (its forward span), the capsule clear of it after the stop's slide: about 0.22 m
  // from the walk, a few cm from the slow step
  for (const [[left, forward], slide] of [
    [WALL_SPOT, WALL_STOP_SLIDE],
    [BRACE_SPOT, 0.03],
  ] as const) {
    expect(forward).toBeGreaterThan(LEDGE.minForward + 0.5);
    expect(forward).toBeLessThan(LEDGE.maxForward - 0.5);
    expect(LEDGE.minLeft - left - slide).toBeGreaterThan(LOCOMOTION_RADIUS - 0.05);
  }
  // The face over the shoulders (about 1.44 m up on the 1.8 m capsule)
  expect(LEDGE.height).toBeGreaterThan(1.45);
  // Beside: the toolkit graph's wall (0.1 m along and down, at least 0.35 of the arm) from the
  // outer shoulder the rigs' sweep measured (HandWallRigs.test.ts: 19 cm out, the arm 52-55 cm),
  // after the stop's slide
  const distance = LEDGE.minLeft - WALL_SPOT[0] - WALL_STOP_SLIDE - 0.19;
  for (const arm of [0.518, 0.547]) {
    const reach = Math.sqrt(distance ** 2 + 0.1 ** 2 + 0.1 ** 2) / arm;
    expect(reach).toBeGreaterThan(0.4);
    expect(reach).toBeLessThan(0.9);
  }
});

// p405 Phase 4
test("`?animationShowcaseLegs=lean`'s legs: a wait, then laps round circles, each corner on its circle and turning its way", () => {
  const [wait, to] = LOCOMOTION_LEGS.slice(LOCOMOTION_LEAN_LEG, LOCOMOTION_LEAN_LEG + 2);
  expect(wait?.kind).toBe('WAIT');
  expect(to).toMatchObject({ kind: 'MOVE', to: LEAN_START, label: 'to the circles' });
  // The laps: the moves labelled "… round a circle, …", grouped by label
  const laps = new Map<string, MoveLeg[]>();
  for (const leg of LOCOMOTION_LEGS.slice(LOCOMOTION_LEAN_LEG)) {
    if (leg.kind !== 'MOVE' || !leg.label.includes('round a circle')) continue;
    laps.set(leg.label, [...(laps.get(leg.label) ?? []), leg]);
  }
  const jogSpeed = RING_VELOCITIES.jog.forward[1].toFixed(2);
  expect([...laps.keys()]).toEqual([
    `jog round a circle, left: ${jogSpeed} m/s`,
    'sprint speed round a circle, left: 8.25 m/s',
    `jog round a circle, right: ${jogSpeed} m/s`,
    'walk round a circle, right: 1.40 m/s',
  ]);
  for (const [label, legs] of laps) {
    const radius = label.startsWith('walk') ? LEAN_CIRCLE.walkRadius : LEAN_CIRCLE.radius;
    // The circle's centre: `radius` to the start's left
    const centre = [LEAN_START[0] + radius, LEAN_START[1]];
    const turn = label.includes('left') ? 1 : -1;
    // Its corners (the right jog's first leg the way back to the start: one more)
    const corners = legs.slice(legs.length - LEAN_LAP_LEGS);
    expect(corners.at(-1)!.to, label).toEqual(LEAN_START);
    let heading: number | undefined;
    for (const { to, velocity, turnsToMove } of corners) {
      expect(turnsToMove, label).toBe(true);
      expect(Math.sqrt((to[0] - centre[0]) ** 2 + (to[1] - centre[1]) ** 2), label).toBeCloseTo(
        radius
      );
      // Each leg's heading (positive left) a 24th of a turn on from the last, its way
      const next = Math.atan2(velocity[0], velocity[1]);
      if (heading !== undefined) {
        const step = Math.atan2(Math.sin(next - heading), Math.cos(next - heading));
        expect(step * turn, label).toBeCloseTo((2 * Math.PI) / LEAN_LAP_LEGS);
      }
      heading = next;
    }
  }
  // Mirrored, a left lap turns right and its label says so
  const mirrored = mirrorLegs(laps.get('walk round a circle, right: 1.40 m/s')!);
  expect(mirrored[0].label).toBe('walk round a circle, left: 1.40 m/s');
  // The two copies' circles 1.2 m apart at least where they come closest (their inner points)
  const row = SHOWCASE_ROWS.find(({ id }) => id === 'locomotion')!;
  const innerX = getCopyX(row, 1) + LEAN_START[0];
  expect(Math.abs(getCopyX(row, 0)) - Math.abs(getCopyX(row, 1))).toBe(0);
  expect(2 * innerX - 2 * LOCOMOTION_RADIUS).toBeCloseTo(1.2);
});
