// p404 Phase 3's measurement: the holds the toolkit's `humanoidLocomotion` graph's stance clips
// give on its three rigs (each GLB and its clip libraries read in Node and extracted as the import
// does, as `HandIkRigs.test.ts` and `AimIk.test.ts` read them: the reader is a copy, since no
// engine module outside a test imports `node:`), standing and walking (the legs' Facts set, no
// character), without the graph's `HAND_IK`s: the clips' own holds. Per rig:
// - the hand sockets the holds' `HAND_IK`s take as their tips: `weaponL` (the mirror of `weaponR`
//   through the rest pose, which is symmetric on every rig) and `carrySideL` / `carrySideR` (where
//   a crate's side handle sits in each hand as the carry's idle holds the showcase's 0.38 m
//   crate), printed as the rig JSON's sockets;
// - the off hand on the pistol: the left hand's `weaponL` against the pistol's support grip (its
//   `weaponR` frame × `PISTOL_SUPPORT`, the UAL mannequin's hold in the idle) through the draw's
//   end, the idle, the aim's pitch at its poses' ends and a yaw, three shots and a reload;
// - the off hand on the rifle (p404 Phase 5, the gate): the left palm's `palmL` against the
//   rifle's handguard (its `weaponR` frame × `RIFLE_HANDGUARD`, the clips' hold, the UAL mannequin's
//   in the idle) through the draw, the idle, the aim's pitch at its poses' ends and a yaw, three
//   shots, a reload and the holster, standing and walking; and the barrel's pitch over `aimPitch`
//   (the blend's points against what the barrel does between them);
// - the holster at a walk: the right hand's `weaponR` against `holsterR` at the draw's and the
//   holster's `grip`, standing and walking;
// - the crate's hands: each hand's `carrySide` socket against the crate's handle on its side (the
//   crate at `carryFront` in the idle, at the right hand's `carryFrontR` from the pick-up's grip
//   and through the put-down, on the floor before and after), for the 0.38 m crate and a 0.5 m
//   one, in the idle standing and walking, and per frame through the pick-up and the put-down (the
//   `hold` curves' choice);
// - the step into the crate's pick-up: the right hand's move a frame over the switch from the idle
//   (p404 Phase 2 saw the Ækasha mannequin's 14.3 cm in the pick-up's second frame).
// Reading the GLBs takes some seconds, so it runs on `AEK_HAND_IK_RIGS=1`, as the other sweep:
// `AEK_HAND_IK_RIGS=1 npx vitest run src/_engine/features/animation/graph/HandIkHolds.test.ts
// --silent=false`.
import { readFileSync } from 'node:fs';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { beforeAll, describe, expect, test } from 'vitest';
import { DEFAULT_ECS_WORLD_ID, ECSWorld } from '../../../kernel/ecs/ECS';
import { extractPrimitives } from '../../../kernel/assets/import/GLTFExtract';
import { extractGLTFAnimationAsync } from '../AnimationGLTF';
import { onAnimationNotify } from '../AnimationNotifies';
import { PLAYBACK } from '../AnimationPlayer';
import { animationSystem, getAnimationInstances, setAnimationRuntime } from '../AnimationSystem';
import type { AnimationData, RigJointLimitDef, RigSocketDef } from '../AnimationTypes';
import {
  requestAnimationAction,
  setAnimationClipSet,
  setAnimationFact,
  setAnimationGraphAsync,
} from './AnimGraphApi';
import { MODIFIER_VALUE } from './AnimGraphSeam';
import type { AnimGraphDef, BoneRoleMap, ClipSetDef } from './AnimGraphTypes';
import {
  createGraphTestInstance,
  graphTestRuntime,
  registerGraphTestImport,
} from './AnimGraphTestRig';
import { setAnimationTarget } from './AnimTargetApi';
import { clearClipSetMetadata } from './ClipSets';
import { resetRandomStreams } from '../../../utils/RandomStreams';

const TOOLKIT = new URL('../../../../toolkit/', import.meta.url);
const readJson = <T>(file: string) => JSON.parse(readFileSync(new URL(file, TOOLKIT), 'utf8')) as T;
/** The GLB of each import the sweep reads, from the toolkit's folder */
const GLB_FILES: Record<string, string> = {
  ualMannequin: 'models/characters/ualMannequin/ualMannequin.glb',
  aekashaMannequin: 'models/characters/aekashaMannequin/aekashaMannequin.glb',
  mpfbHuman: 'models/characters/mpfbHuman/mpfbHuman.glb',
  ualHumanoid: 'animations/ualHumanoid/ualHumanoid.glb',
  // eslint-disable-next-line camelcase -- the import's id
  ualHumanoid_gapClips: 'animations/ualHumanoid/ualHumanoid_gapClips.glb',
  mpfbHumanClips: 'models/characters/mpfbHuman/mpfbHumanClips.glb',
  mpfbHumanGapClips: 'models/characters/mpfbHuman/mpfbHumanGapClips.glb',
  // eslint-disable-next-line camelcase -- the import's id
  ualHumanoid_rifleClips: 'animations/ualHumanoid/ualHumanoid_rifleClips.glb',
  mpfbHumanRifleClips: 'models/characters/mpfbHuman/mpfbHumanRifleClips.glb',
};
const SETS = 'animations/humanoidLocomotion/';
/** The stance sets, by the name the graph's instance takes them under */
const STANCE_SETS = {
  pistol: 'humanoidPistol',
  rifle: 'humanoidRifle',
  carry: 'humanoidCarry',
  carryOneHand: 'humanoidCarryOneHand',
};
/** Each rig and its sets' suffix: the UAL mannequin first, whose hold on the pistol is the
 * support grip the others are measured against */
const RIGS = [
  { id: 'ualMannequin', suffix: '' },
  { id: 'aekashaMannequin', suffix: '' },
  { id: 'mpfbHuman', suffix: 'Mpfb' },
] as const;
const isSwept = Boolean(process.env.AEK_HAND_IK_RIGS);
const FPS = 30;
const DEGREES = Math.PI / 180;

/** A GLB extracted as the import does, its textures and meshopt left out (Node has no images) */
const readImportAsync = async (importId: string) => {
  await MeshoptDecoder.ready;
  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
  const doc = await io.read(new URL(GLB_FILES[importId], TOOLKIT).pathname);
  for (const texture of doc.getRoot().listTextures()) texture.dispose();
  for (const used of doc.getRoot().listExtensionsUsed()) {
    if (used.extensionName === 'EXT_meshopt_compression') used.dispose();
  }
  const glb = await io.writeBinary(doc);
  const gltf = await new GLTFLoader().parseAsync(glb.slice().buffer, '');
  const extracted = extractPrimitives(gltf, { importId });
  if (extracted.error !== undefined) throw new Error(extracted.error);
  const animation = await extractGLTFAnimationAsync(gltf, extracted);
  if (!animation) throw new Error(`${importId} has no animation`);
  registerGraphTestImport(importId, animation);
};

type RigJson = {
  roles: BoneRoleMap;
  limits?: Record<string, RigJointLimitDef>;
  sockets: Record<string, RigSocketDef>;
};

/** A rig's sets (the locomotion's first, then the stances' by name), its rig JSON, its imports
 * read */
const readRigAsync = async (id: string, suffix: string) => {
  const base = readJson<ClipSetDef>(`${SETS}humanoidLocomotion${suffix}.clipSet.json`);
  const stances = Object.fromEntries(
    Object.entries(STANCE_SETS).map(([name, file]) => [
      name,
      readJson<ClipSetDef>(`${SETS}${file}${suffix}.clipSet.json`),
    ])
  );
  const sources = new Set<string>([id]);
  for (const set of [base, ...Object.values(stances)]) {
    for (const [match] of JSON.stringify(set).matchAll(/"importId":"([^"]+)"/g)) {
      sources.add(match.slice(12, -1));
    }
  }
  for (const importId of sources) await readImportAsync(importId);
  const rig = readJson<RigJson>(`models/characters/${id}/${id}.rig.json`);
  return { base, stances, rig };
};

/** A socket's offset as a matrix in its bone's space */
const socketMatrix = (socket: RigSocketDef) => {
  const at = socket.position ?? { x: 0, y: 0, z: 0 };
  const angles = socket.rotation ?? { x: 0, y: 0, z: 0 };
  return new THREE.Matrix4().compose(
    new THREE.Vector3(at.x, at.y, at.z),
    new THREE.Quaternion().setFromEuler(
      new THREE.Euler(angles.x * DEGREES, angles.y * DEGREES, angles.z * DEGREES)
    ),
    new THREE.Vector3().setScalar(socket.scale ?? 1)
  );
};

/** The crate's widths measured: the showcase's (the clips' hold) and a wider one */
const CRATE_WIDTHS = [0.38, 0.5] as const;
/** The crate's half height: it stands on the floor */
const CRATE_HALF_HEIGHT = 0.15;
/** The aim's pitch at its poses' ends (the graph's `pistolAim` points) and a yaw, radians */
const AIM_PITCH_DOWN = -1.445;
const AIM_PITCH_UP = 1.549;
const AIM_YAW = 0.8;
/** The legs' Facts at a walk (m/s), as a character's source gives them */
const WALK_SPEED = 1.4;

const position = (m: THREE.Matrix4) => new THREE.Vector3().setFromMatrixPosition(m);
const rotation = (m: THREE.Matrix4) =>
  new THREE.Quaternion().setFromRotationMatrix(m.clone().extractRotation(m));

/** Two frames apart: cm and degrees */
const gapOf = (a: THREE.Matrix4, b: THREE.Matrix4) => ({
  cm: position(a).distanceTo(position(b)) * 100,
  degrees: rotation(a).angleTo(rotation(b)) / DEGREES,
});

/** A crate's handle on a side in its frame: its side's centre (+x the rig's left), its rotation
 * the crate's */
const handleOf = (side: 'L' | 'R', width: number) =>
  new THREE.Matrix4().makeTranslation(side === 'L' ? width / 2 : -width / 2, 0, 0);

/** An item stood upright on the floor facing the rig's forward (+z), at a frame's x and z */
const floorPlace = (at: THREE.Matrix4, halfHeight: number) => {
  const { x, z } = position(at);
  return new THREE.Matrix4().makeTranslation(x, halfHeight, z);
};

type ToolkitRig = Awaited<ReturnType<typeof readRigAsync>>;

/** A run's instance on `graph` with the rig's sets, and what the measurement reads of it */
const createRunAsync = async (
  world: ECSWorld,
  id: string,
  { base, stances, rig }: ToolkitRig,
  graph: AnimGraphDef
) => {
  // The idle's variants are drawn from a seeded stream: restarted, as a scene load does
  resetRandomStreams();
  const { id: entityId, instance: data } = createGraphTestInstance(world, undefined, id);
  expect(
    await setAnimationGraphAsync(entityId, graph, {
      clipSets: { locomotion: base },
      roles: rig.roles,
      ...(rig.limits && { limits: rig.limits }),
      sockets: rig.sockets,
    })
  ).toBe(true);
  for (const [name, set] of Object.entries(stances)) {
    expect(setAnimationClipSet(entityId, name, set)).toBe(true);
  }
  const instance = (data as AnimationData).graph!;
  const boneOf = (role: keyof BoneRoleMap) => data.rig.names.indexOf(rig.roles[role]!);
  const boneAt = (bone: number) => new THREE.Matrix4().fromArray(data.worldMatrices, bone * 16);
  const socketAt = (name: string) => {
    const socket = rig.sockets[name];
    const offset = socketMatrix(socket);
    const bone = data.rig.names.indexOf(socket.bone ?? rig.roles[socket.role!]!);
    return () => boneAt(bone).multiply(offset);
  };
  const layerOf = (name: string) => instance.graph.layers.findIndex((layer) => layer.name === name);
  /** A layer's current AnimState (its top of the stack) and its first clip */
  const currentOf = (name: string) => {
    const l = layerOf(name);
    const layer = instance.layers[l];
    const state = layer.activeStates[layer.activeCount - 1];
    return {
      state: instance.graph.layers[l].states[state].name,
      clip: layer.playbacks[state][0]?.clip.name ?? '',
    };
  };
  /** A clip's time in an AnimState of a layer, -1 while it isn't playing there */
  const clipTime = (layerName: string, stateName: string, clip: string) => {
    const l = layerOf(layerName);
    const layer = instance.layers[l];
    for (let a = 0; a < layer.activeCount; a++) {
      const state = layer.activeStates[a];
      if (instance.graph.layers[l].states[state].name !== stateName) continue;
      for (const playback of layer.playbacks[state]) {
        if (playback.clip.name === clip) return playback.values[PLAYBACK.TIME];
      }
    }
    return -1;
  };
  const setWalking = (isWalking: boolean) => {
    const speed = isWalking ? WALK_SPEED : 0;
    for (const fact of ['speed', 'targetSpeed', 'velocityForward']) {
      setAnimationFact(entityId, fact, speed);
    }
    setAnimationFact(entityId, 'intentForward', isWalking ? 1 : 0);
    setAnimationFact(entityId, 'intentAmount', isWalking ? 1 : 0);
  };
  const step = (frames = 1) => {
    for (let f = 0; f < frames; f++) animationSystem(world, 1 / FPS);
  };
  const dispose = () => {
    world.deleteEntity(entityId);
    getAnimationInstances(world).entityIds.length = 0;
    getAnimationInstances(world).data.length = 0;
  };
  return {
    entityId,
    data: data as AnimationData,
    instance,
    rig,
    left: boneOf('LEFT_HAND'),
    right: boneOf('RIGHT_HAND'),
    boneAt,
    socketAt,
    currentOf,
    clipTime,
    setWalking,
    step,
    dispose,
  };
};
type Run = Awaited<ReturnType<typeof createRunAsync>>;

/** The left hand's `weaponL` socket: `weaponR` mirrored through the rest pose (the rig's x) */
const mirrorWeaponR = (
  data: AnimationData,
  rig: ToolkitRig['rig'],
  left: number,
  right: number
) => {
  const { restTRS, parents } = data.rig;
  const rest: THREE.Matrix4[] = [];
  for (let b = 0; b < parents.length; b++) {
    const o = b * 10;
    const local = new THREE.Matrix4().compose(
      new THREE.Vector3(restTRS[o], restTRS[o + 1], restTRS[o + 2]),
      new THREE.Quaternion(restTRS[o + 3], restTRS[o + 4], restTRS[o + 5], restTRS[o + 6]),
      new THREE.Vector3(restTRS[o + 7], restTRS[o + 8], restTRS[o + 9])
    );
    rest.push(parents[b] >= 0 ? rest[parents[b]].clone().multiply(local) : local);
  }
  const mirror = new THREE.Matrix4().makeScale(-1, 1, 1);
  // The mirrored frame conjugated by the mirror, so it stays right-handed (its x flipped)
  const weaponL = rest[left]
    .clone()
    .invert()
    .multiply(mirror)
    .multiply(rest[right])
    .multiply(socketMatrix(rig.sockets.weaponR))
    .multiply(mirror);
  // How far the rest pose's hands are from each other's mirror
  const symmetry = gapOf(rest[left], mirror.clone().multiply(rest[right]).multiply(mirror));
  return { weaponL, symmetry };
};

/** The pistol's support grip in its frame (`weaponR`'s): the UAL mannequin's left hand's `weaponL`
 * in the idle at the aim's neutral (the sweep measures it again on its first rig: within
 * `SOCKET_TOLERANCE`), what an app's `supportGrip` target gives as its offset on the pistol */
const PISTOL_SUPPORT = {
  position: { x: 0.0174, y: -0.0519, z: -0.0444 },
  rotation: { x: -3.4, y: -32.1, z: -50.2 },
} as const;
const pistolSupport = socketMatrix(PISTOL_SUPPORT);
/** The left palm's hold on the rifle's handguard in its frame (`weaponR`'s: the prop's, its grip at
 * the origin, the barrel +z), the rifle clips' (`rifleClips.py`' `handguard_hold`; the sweep
 * measures it again on the UAL mannequin's idle): what an app's `handguard` target gives as its
 * offset on the rifle */
const RIFLE_HANDGUARD = {
  position: { x: 0.0172, y: 0.0514, z: 0.25 },
  rotation: { x: -90, y: -35, z: 90 },
} as const;
const rifleHandguard = socketMatrix(RIFLE_HANDGUARD);
/** The rifle aim's poses' pitch (the graph's `rifleAim` points), radians */
const RIFLE_PITCH = 1.396;
/** The gate: the left palm within this of the handguard where its `HAND_IK` holds it fully, cm */
const RIFLE_GATE_CM = 2;
/** How near a socket the sweep works out must be to the rig JSON's (its rounding): cm, degrees */
const SOCKET_TOLERANCE = { cm: 0.01, degrees: 0.1 };
/** How much faster than the clip's own the tip's path may change with the IK (HandIkRigs.test.ts'
 * bound) */
const MAX_JERK_RATIO = 1.3;
/** A hold's gap at its full weight, cm and degrees: the solve's, or the arm's reach (its miss);
 * the MPFB human's off hand walking at the aim's down pose turns 0.14° off with its place exact,
 * not explained yet (no joint limit in the two-bone solve, its bones' scales 1) */
const HELD = { cm: 0.1, degrees: 0.2 };

/** A matrix as a bone socket's offset, unrounded */
const offsetOf = (m: THREE.Matrix4) => {
  const at = position(m);
  const angles = new THREE.Euler().setFromQuaternion(rotation(m));
  return {
    position: { x: at.x, y: at.y, z: at.z },
    rotation: { x: angles.x / DEGREES, y: angles.y / DEGREES, z: angles.z / DEGREES },
  };
};

/** A gap's frame: its label, the gap, the `HAND_IK`'s weight and miss (cm), the tip's place */
type Gap = { label: string; cm: number; degrees: number; weight: number; miss: number };

/** Per label, a gap's frames: their count, mean and largest (cm) and largest angle (°); with
 * `afters`, the same frames after, `before → after` */
const summarizeGaps = (befores: readonly Gap[], afters?: readonly Gap[]) => {
  const rows: Record<string, Record<string, string | number>> = {};
  const sum = (gaps: readonly Gap[], label: string) => {
    const of = gaps.filter((gap) => gap.label === label);
    const mean = of.reduce((total, { cm }) => total + cm, 0) / of.length;
    const max = Math.max(...of.map(({ cm }) => cm));
    const degrees = Math.max(...of.map(({ degrees: d }) => d));
    return {
      frames: of.length,
      mean: mean.toFixed(2),
      max: max.toFixed(2),
      degrees: degrees.toFixed(1),
    };
  };
  for (const label of new Set(befores.map((gap) => gap.label))) {
    const was = sum(befores, label);
    const is = afters && sum(afters, label);
    rows[label] = {
      frames: was.frames,
      'mean cm': is ? `${was.mean} → ${is.mean}` : was.mean,
      'max cm': is ? `${was.max} → ${is.max}` : was.max,
      'max °': is ? `${was.degrees} → ${is.degrees}` : was.degrees,
    };
  }
  return rows;
};

/** Asserts a hold's frames at its full weight are on the target (or at the arm's reach) */
const expectHeld = (gaps: readonly Gap[], what: string) => {
  let held = 0;
  for (const gap of gaps) {
    if (!(gap.weight >= 0.999) || gap.label.endsWith('(switch)')) continue;
    held++;
    expect.soft(gap.degrees, `${what} ${gap.label}`).toBeLessThan(HELD.degrees);
    if (gap.cm >= HELD.cm) {
      expect
        .soft(Math.abs(gap.cm - gap.miss), `${what} ${gap.label}: at the reach`)
        .toBeLessThan(0.05);
    }
  }
  return held;
};

/** A `HAND_IK` of the run's graph by its tip and layer, or null (none: the graph without them) */
const findHand = (run: Run, tip: string, layer: string) =>
  run.instance.modifiers.find(
    ({ modifier }) =>
      modifier.tipSocket === tip && run.instance.graph.layers[modifier.layer].name === layer
  ) ?? null;
const weightOf = (hand: ReturnType<typeof findHand>) => hand?.values[MODIFIER_VALUE.WEIGHT] ?? 0;
const missOf = (hand: ReturnType<typeof findHand>) =>
  (hand?.values[MODIFIER_VALUE.IK_MISS] ?? NaN) * 100;

/** The pistol's ways, standing or walking: the draw, the idle and the aim, shots, a reload, the
 * holster; the off hand's `weaponL` from the support grip each frame, `weaponR` from `holsterR` at
 * the grips, and (`measured`) the left hand's `weaponL` in the pistol's frame in the idle; with
 * the graph's `HAND_IK`s, `supportGrip` set as an app sets it on the pistol */
const measurePistol = (run: Run, isWalking: boolean) => {
  const { entityId, step } = run;
  const pistol = run.socketAt('weaponR');
  const holster = run.socketAt('holsterR');
  const offHand = run.socketAt('weaponL');
  const hand = findHand(run, 'weaponL', 'upper');
  if (hand) {
    const weaponR = run.rig.sockets.weaponR;
    expect(
      setAnimationTarget(entityId, 'supportGrip', {
        bone: run.rig.roles.RIGHT_HAND!,
        offset: offsetOf(socketMatrix(weaponR).multiply(pistolSupport)),
      })
    ).toBe(true);
  }
  const grips: Record<string, string> = {};
  const off = onAnimationNotify((event) => {
    if (event.entityId !== entityId || event.notify !== 'grip') return;
    const { cm, degrees } = gapOf(pistol(), holster());
    grips[event.clip] = `${cm.toFixed(2)} cm ${degrees.toFixed(2)}°`;
  });
  const gaps: Gap[] = [];
  const measured: THREE.Matrix4[] = [];
  const record = (label: string, frames: number) => {
    for (let f = 0; f < frames; f++) {
      step();
      const { state } = run.currentOf('upper');
      if (label === 'idle' && state === 'pistolIdle') {
        measured.push(pistol().invert().multiply(offHand()));
      }
      gaps.push({
        label: `${label}: ${state}`,
        ...gapOf(offHand(), pistol().multiply(pistolSupport)),
        weight: weightOf(hand),
        miss: missOf(hand),
      });
    }
  };
  try {
    run.setWalking(isWalking);
    step(FPS);
    setAnimationFact(entityId, 'stance', 'PISTOL');
    record('draw', FPS * 1.5);
    record('idle', FPS * 2);
    setAnimationFact(entityId, 'aimPitch', AIM_PITCH_DOWN);
    record('pitch down', FPS);
    setAnimationFact(entityId, 'aimPitch', AIM_PITCH_UP);
    record('pitch up', FPS);
    setAnimationFact(entityId, 'aimPitch', 0);
    setAnimationFact(entityId, 'aimYaw', AIM_YAW);
    record('yaw', FPS);
    setAnimationFact(entityId, 'aimYaw', 0);
    for (let shot = 0; shot < 3; shot++) {
      requestAnimationAction(entityId, 'fire', { wait: 0.5 });
      record('shots', FPS * 0.4);
    }
    requestAnimationAction(entityId, 'reload', { wait: 0.5 });
    record('reload', FPS * 3);
    setAnimationFact(entityId, 'stance', 'UNARMED');
    record('holster', FPS * 2);
  } finally {
    off();
  }
  return { gaps, grips, measured };
};

/** The left palm's two `HAND_IK`s on the handguard (the idle's and shots', the ways' by `support`):
 * the larger weight, and its miss */
const handguardHold = (run: Run) => {
  const hands = run.instance.modifiers.filter(
    ({ modifier }) =>
      modifier.tipSocket === 'palmL' &&
      modifier.target >= 0 &&
      run.instance.graph.targets[modifier.target].name === 'handguard'
  );
  return () => {
    let heaviest: (typeof hands)[number] | null = null;
    for (const hand of hands) if (weightOf(hand) > weightOf(heaviest)) heaviest = hand;
    return { weight: weightOf(heaviest), miss: missOf(heaviest) };
  };
};

/** The rifle's ways, standing or walking, as `measurePistol`'s: the left palm's `palmL` from the
 * handguard each frame, `weaponR` from `rifleBack` at the grips, (`measured`) the palm in the
 * rifle's frame in the idle, and the barrel's pitch at each `aimPitch` of `pitches` (degrees, the
 * idle held at each for a second); with the graph's `HAND_IK`s, `handguard` and `rifleSling` set as
 * an app sets them (the rifle in the hand: the right hand's bone and `weaponR`) */
const measureRifle = (run: Run, isWalking: boolean, pitches: readonly number[] = []) => {
  const { entityId, step } = run;
  const rifle = run.socketAt('weaponR');
  const sling = run.socketAt('rifleBack');
  const palm = run.socketAt('palmL');
  const hold = handguardHold(run);
  const weaponR = run.rig.sockets.weaponR;
  expect(
    setAnimationTarget(entityId, 'handguard', {
      bone: run.rig.roles.RIGHT_HAND!,
      offset: offsetOf(socketMatrix(weaponR).multiply(rifleHandguard)),
    })
  ).toBe(true);
  const back = run.rig.sockets.rifleBack;
  const { position: at, rotation: turn } = back;
  expect(
    setAnimationTarget(entityId, 'rifleSling', {
      bone: back.bone ?? run.rig.roles[back.role!]!,
      offset: { position: at, rotation: turn },
    })
  ).toBe(true);
  const grips: Record<string, string> = {};
  const off = onAnimationNotify((event) => {
    if (event.entityId !== entityId || event.notify !== 'grip') return;
    const { cm, degrees } = gapOf(rifle(), sling());
    grips[event.clip] = `${cm.toFixed(2)} cm ${degrees.toFixed(2)}°`;
  });
  const gaps: Gap[] = [];
  const measured: THREE.Matrix4[] = [];
  const barrel: Record<string, string> = {};
  const record = (label: string, frames: number) => {
    for (let f = 0; f < frames; f++) {
      step();
      const { state } = run.currentOf('upper');
      if (label === 'idle' && state === 'rifleIdle') {
        measured.push(rifle().invert().multiply(palm()));
      }
      gaps.push({
        label: `${label}: ${state}`,
        ...gapOf(palm(), rifle().multiply(rifleHandguard)),
        ...hold(),
      });
    }
  };
  /** The barrel's pitch, degrees up: the rifle's +z in the rig's space (y up) */
  const pitchOf = () => {
    const z = new THREE.Vector3().setFromMatrixColumn(rifle(), 2).normalize();
    return Math.asin(z.y) / DEGREES;
  };
  try {
    run.setWalking(isWalking);
    step(FPS);
    setAnimationFact(entityId, 'stance', 'RIFLE');
    record('draw', FPS * 1.8);
    record('idle', FPS * 2);
    setAnimationFact(entityId, 'aimPitch', -RIFLE_PITCH);
    record('pitch down', FPS);
    setAnimationFact(entityId, 'aimPitch', RIFLE_PITCH);
    record('pitch up', FPS);
    setAnimationFact(entityId, 'aimPitch', 0);
    setAnimationFact(entityId, 'aimYaw', AIM_YAW);
    record('yaw', FPS);
    setAnimationFact(entityId, 'aimYaw', 0);
    for (const degrees of pitches) {
      setAnimationFact(entityId, 'aimPitch', degrees * DEGREES);
      step(FPS);
      barrel[degrees] = pitchOf().toFixed(1);
    }
    setAnimationFact(entityId, 'aimPitch', 0);
    record('idle', FPS * 0.5);
    for (let shot = 0; shot < 3; shot++) {
      requestAnimationAction(entityId, 'fire', { wait: 0.5 });
      record('shots', FPS * 0.6);
    }
    requestAnimationAction(entityId, 'reload', { wait: 0.5 });
    record('reload', FPS * 2.2);
    setAnimationFact(entityId, 'stance', 'UNARMED');
    record('holster', FPS * 2);
  } finally {
    off();
  }
  return { gaps, grips, measured, barrel };
};

/** Where the crate is, which the hands' gaps are against: on the floor before the pick-up's grip
 * and after the put-down's release, on the right hand between (by its right handle), on the chest
 * (`carryFront`) in the idle */
type CratePhase = 'FLOOR' | 'HAND' | 'CHEST';

/** The crate's floor places (its centre, upright, facing the rig's forward) for the pick-up and
 * the put-down: where the right hand's `carryFrontR` is at their notifies without the HAND_IKs */
type CratePlaces = { pickUp: THREE.Matrix4; putDown: THREE.Matrix4 };

/**
 * The crate's ways, standing, for a crate `width` wide: the step into the pick-up, the pick-up,
 * the idle standing and walking, the put-down. Each frame the hands' `carrySide` tips from the
 * crate's handles where it is, and the left and right `HAND_IK`s' weights. With the graph's
 * `HAND_IK`s, its targets set as an app sets them: `itemHandle` the right handle on the floor at
 * each way's start (`places`, the run before's), `carryHandleL` the left one where the crate is,
 * `carryHandleR` the right one in the idle.
 */
const measureCrate = (run: Run, width: number, places?: CratePlaces) => {
  const { entityId, step } = run;
  const left = run.socketAt('carrySideL');
  const right = run.socketAt('carrySideR');
  const onChest = run.socketAt('carryFront');
  const handleL = handleOf('L', width);
  const handleR = handleOf('R', width);
  /** The crate on the right hand by its right handle */
  const onHand = () => right().multiply(handleR.clone().invert());
  const holdL = findHand(run, 'carrySideL', 'base');
  const idleL = findHand(run, 'carrySideL', 'upper');
  const idleR = findHand(run, 'carrySideR', 'upper');
  const rightBone = run.rig.roles.RIGHT_HAND!;
  const chest = run.rig.sockets.carryFront;
  const chestBone = chest.bone ?? run.rig.roles[chest.role!]!;
  let phase: CratePhase = 'FLOOR';
  let floor = places?.pickUp ?? null;
  /** The targets an app sets for where the crate is now */
  const setTargets = () => {
    if (!holdL || !floor) return;
    if (phase === 'FLOOR') {
      const at = floor.clone().multiply(handleL);
      setAnimationTarget(entityId, 'carryHandleL', {
        position: position(at),
        rotation: rotation(at),
      });
    } else if (phase === 'HAND') {
      const inHand = socketMatrix(run.rig.sockets.carrySideR).multiply(handleR.clone().invert());
      setAnimationTarget(entityId, 'carryHandleL', {
        bone: rightBone,
        offset: offsetOf(inHand.multiply(handleL)),
      });
    } else {
      for (const [target, handle] of [
        ['carryHandleL', handleL],
        ['carryHandleR', handleR],
      ] as const) {
        setAnimationTarget(entityId, target, {
          bone: chestBone,
          offset: offsetOf(socketMatrix(chest).multiply(handle)),
        });
      }
    }
  };
  const setItemHandle = (place: THREE.Matrix4 | undefined) => {
    if (!holdL || !place) return;
    const at = place.clone().multiply(handleR);
    setAnimationTarget(entityId, 'itemHandle', { position: position(at), rotation: rotation(at) });
  };
  /** The notifies' frames (the first of a carry's two layers) and the crate's centre then */
  const notified: Record<string, THREE.Matrix4> = {};
  const off = onAnimationNotify((event) => {
    if (event.entityId !== entityId || notified[event.clip]) return;
    if (event.notify === 'grip' && event.clip === 'PickUp_Carry') {
      notified[event.clip] = onHand();
      setAnimationFact(entityId, 'stance', 'CARRY');
      phase = 'HAND';
    } else if (event.notify === 'release' && event.clip === 'PutDown_Carry') {
      notified[event.clip] = onHand();
      setAnimationFact(entityId, 'stance', 'UNARMED');
      phase = 'FLOOR';
      floor = places?.putDown ?? null;
    } else return;
    setTargets();
  });
  const crateNow = () =>
    phase === 'HAND' ? onHand() : phase === 'CHEST' ? onChest() : floor ?? onHand();
  const gaps: { left: Gap[]; right: Gap[] } = { left: [], right: [] };
  /** The left tip's places in the pick-up and the put-down (their change of move) */
  const paths: Record<string, THREE.Vector3[]> = { pickUp: [], putDown: [] };
  let recordedPhase: CratePhase | null = null;
  const record = (label: string, path?: string) => {
    // The frame that tells a notify: the app moves the crate after it, its target the next frame's
    const isSwitch = path !== undefined && recordedPhase !== null && phase !== recordedPhase;
    recordedPhase = phase;
    if (isSwitch) label = `${label} (switch)`;
    const crate = crateNow();
    const tipL = left();
    const isIdle = phase === 'CHEST';
    gaps.left.push({
      label,
      ...gapOf(tipL, crate.clone().multiply(handleL)),
      weight: Math.max(weightOf(holdL), weightOf(idleL)),
      miss: isIdle ? missOf(idleL) : missOf(holdL),
    });
    gaps.right.push({
      label,
      ...gapOf(right(), crate.clone().multiply(handleR)),
      weight: isIdle ? weightOf(idleR) : 0,
      miss: missOf(idleR),
    });
    if (path) paths[path].push(position(tipL));
  };
  const recordWay = (way: 'pickUp' | 'putDown', state: string, clip: string) => {
    recordedPhase = null;
    for (let f = 0; f < FPS * 3; f++) {
      step();
      if (run.clipTime('base', state, clip) < 0) {
        if (paths[way].length > 0) break;
        continue;
      }
      record(`${way}: ${phase.toLowerCase()}`, way);
    }
  };
  const step0: number[] = [];
  let idleClip = '';
  try {
    step(FPS);
    idleClip = run.currentOf('base').clip;
    let last = position(right());
    const stepOnce = () => {
      step();
      step0.push(position(right()).distanceTo(last) * 100);
      last = position(right());
    };
    for (let f = 0; f < 3; f++) stepOnce();
    setItemHandle(places?.pickUp);
    setTargets();
    requestAnimationAction(entityId, 'pickUpCarry', { wait: 2 });
    for (let f = 0; f < 6; f++) stepOnce();
    recordWay('pickUp', 'carryPickUp', 'PickUp_Carry');
    // Its end: the crate on the chest
    phase = 'CHEST';
    setTargets();
    step(FPS);
    for (let f = 0; f < FPS * 2; f++) {
      step();
      record('idle standing');
    }
    run.setWalking(true);
    step(FPS);
    for (let f = 0; f < FPS * 2; f++) {
      step();
      record('idle walking');
    }
    run.setWalking(false);
    step(FPS * 1.5);
    // The put-down's start: the crate on the right hand
    phase = 'HAND';
    setTargets();
    setItemHandle(places?.putDown);
    requestAnimationAction(entityId, 'putDownCarry', { wait: 2 });
    recordWay('putDown', 'carryPutDown', 'PutDown_Carry');
  } finally {
    off();
  }
  expect(notified.PickUp_Carry, "the pick-up's grip").toBeDefined();
  expect(notified.PutDown_Carry, "the put-down's release").toBeDefined();
  const placeOf = (clip: string) => floorPlace(notified[clip], CRATE_HALF_HEIGHT);
  return {
    gaps,
    paths,
    step0,
    idleClip,
    places: { pickUp: placeOf('PickUp_Carry'), putDown: placeOf('PutDown_Carry') } as CratePlaces,
  };
};

/** A path's largest change of move a frame (its second difference), cm */
const jerkOf = (path: readonly THREE.Vector3[]) => {
  let jerk = 0;
  for (let f = 2; f < path.length; f++) {
    const a = path[f].clone().sub(path[f - 1]);
    const b = path[f - 1].clone().sub(path[f - 2]);
    jerk = Math.max(jerk, a.sub(b).length() * 100);
  }
  return jerk;
};

describe.runIf(isSwept)("the toolkit's stance holds on its three rigs", () => {
  const world = new ECSWorld({ id: DEFAULT_ECS_WORLD_ID, maxEntities: 32 });
  const graph = readJson<AnimGraphDef>(`${SETS}humanoidLocomotion.animGraph.json`);
  /** The graph without its HAND_IKs: the clips' own holds */
  const without: AnimGraphDef = {
    ...graph,
    modifiers: graph.modifiers!.filter(({ type }) => type !== 'HAND_IK'),
  };
  const log = (...lines: unknown[]) => {
    // eslint-disable-next-line no-console -- the measurement's tables, run only by hand
    for (const line of lines) (typeof line === 'string' ? console.log : console.table)(line);
  };

  beforeAll(() => {
    setAnimationRuntime(graphTestRuntime);
    clearClipSetMetadata();
  });

  test.each(RIGS)(
    '$id',
    async ({ id, suffix }) => {
      // A clip's metadata is the first set's naming it: each rig's sets register their own
      clearClipSetMetadata();
      const toolkitRig = await readRigAsync(id, suffix);
      const { sockets } = toolkitRig.rig;
      const runAsync = async <T>(def: AnimGraphDef, measure: (run: Run) => T) => {
        const run = await createRunAsync(world, id, toolkitRig, def);
        try {
          return measure(run);
        } finally {
          run.dispose();
        }
      };

      // The sockets as the rig JSON has them: weaponL mirrored, the carry's sides from the idle
      await runAsync(without, (run) => {
        const { weaponL, symmetry } = mirrorWeaponR(run.data, toolkitRig.rig, run.left, run.right);
        // The rest pose is symmetric: the mirror is a left hand's grip
        expect(symmetry.cm).toBeLessThan(0.01);
        return weaponL;
      }).then((weaponL) => {
        const gap = gapOf(weaponL, socketMatrix(sockets.weaponL));
        expect(gap.cm, 'weaponL').toBeLessThan(SOCKET_TOLERANCE.cm);
        expect(gap.degrees, 'weaponL').toBeLessThan(SOCKET_TOLERANCE.degrees);
      });

      // The off hand on the pistol, before and after
      for (const isWalking of [false, true]) {
        const name = isWalking ? 'walking' : 'standing';
        const before = await runAsync(without, (run) => measurePistol(run, isWalking));
        const after = await runAsync(graph, (run) => measurePistol(run, isWalking));
        if (id === 'ualMannequin' && !isWalking) {
          // The support grip is the UAL mannequin's hold: the idle's mean
          const at = new THREE.Vector3();
          for (const m of before.measured) at.add(position(m));
          at.divideScalar(before.measured.length);
          const measured = new THREE.Matrix4().compose(
            at,
            rotation(before.measured[0]),
            new THREE.Vector3(1, 1, 1)
          );
          const gap = gapOf(measured, pistolSupport);
          expect(gap.cm, 'the support grip').toBeLessThan(SOCKET_TOLERANCE.cm);
          expect(gap.degrees, 'the support grip').toBeLessThan(SOCKET_TOLERANCE.degrees);
        }
        log(
          `\n${id} ${name}: the left hand's weaponL from the pistol's support grip, before → after`,
          summarizeGaps(before.gaps, after.gaps),
          `${id} ${name}: weaponR from holsterR at the grips: before ${JSON.stringify(before.grips)}, after ${JSON.stringify(after.grips)}`
        );
        // On the grip at its full weight in the idle, the aim and the shots; off the pistol in the
        // draw, the reload and the holster (their switches eased)
        expect(expectHeld(after.gaps, `${name} pistol`)).toBeGreaterThan(FPS * 5);
        for (const gap of after.gaps) {
          if (/pistolEquip|pistolReload|pistolUnequip|holstered/.test(gap.label)) {
            if (gap.weight > 0) expect.soft(gap.weight, gap.label).toBeLessThan(1);
          } else if (/pistolIdle|pistolFire/.test(gap.label) && gap.weight < 0.999) {
            // Easing in (the draw's end, a reload's): 0.15 s
            expect.soft(gap.label).not.toMatch(/pitch|yaw/);
          }
        }
      }

      // The off hand on the rifle, before and after (the gate), and the barrel's pitch over aimPitch
      const pitches = [-80, -60, -40, -20, 0, 20, 40, 60, 80];
      for (const isWalking of [false, true]) {
        const name = isWalking ? 'walking' : 'standing';
        const before = await runAsync(without, (run) => measureRifle(run, isWalking, pitches));
        const after = await runAsync(graph, (run) => measureRifle(run, isWalking));
        if (id === 'ualMannequin' && !isWalking) {
          // The handguard's hold is the clips': the UAL mannequin's palm in the idle
          const at = new THREE.Vector3();
          for (const m of before.measured) at.add(position(m));
          at.divideScalar(before.measured.length);
          const measured = new THREE.Matrix4().compose(
            at,
            rotation(before.measured[0]),
            new THREE.Vector3(1, 1, 1)
          );
          log(`${id}: the left palm in the rifle's frame in the idle`, offsetOf(measured));
          const gap = gapOf(measured, rifleHandguard);
          expect(gap.cm, 'the handguard hold').toBeLessThan(SOCKET_TOLERANCE.cm * 5);
          expect(gap.degrees, 'the handguard hold').toBeLessThan(SOCKET_TOLERANCE.degrees * 5);
        }
        log(
          `\n${id} ${name}: the left palm's palmL from the rifle's handguard, before → after`,
          summarizeGaps(before.gaps, after.gaps),
          `${id} ${name}: weaponR from rifleBack at the grips: before ${JSON.stringify(before.grips)}, after ${JSON.stringify(after.grips)}`,
          `${id} ${name}: the barrel's pitch at aimPitch (degrees, the clips' own): ${JSON.stringify(before.barrel)}`
        );
        // The gate: on the handguard at its full weight in the idle, the aim, the shots and the
        // reload's and the ways' held frames
        expect(expectHeld(after.gaps, `${name} rifle`)).toBeGreaterThan(FPS * 5);
        for (const gap of after.gaps) {
          if (gap.weight >= 0.999) {
            expect.soft(gap.cm, `${name} rifle ${gap.label}: the gate`).toBeLessThan(RIFLE_GATE_CM);
          } else if (/rifleIdle|rifleFire/.test(gap.label)) {
            expect.soft(gap.label).not.toMatch(/pitch|yaw/);
          }
        }
      }

      // The crate's hands, before and after, at both widths
      const places = await runAsync(without, (run) => measureCrate(run, 0.38)).then(
        ({ places: found }) => found
      );
      for (const width of CRATE_WIDTHS) {
        const before = await runAsync(without, (run) => measureCrate(run, width, places));
        const after = await runAsync(graph, (run) => measureCrate(run, width, places));
        if (width === 0.38) {
          log(
            `\n${id}: the right hand's move a frame round the step from the idle (${before.idleClip}) into the pick-up (cm; the request after the third): ${before.step0.map((cm) => cm.toFixed(1)).join(' ')}`
          );
        }
        for (const side of ['left', 'right'] as const) {
          // The rig JSON's carrySide sockets are the idle's hold of the 0.38 m crate
          if (width === 0.38) {
            for (const gap of before.gaps[side]) {
              if (gap.label.startsWith('idle'))
                expect.soft(gap.cm, `${side} carrySide`).toBeLessThan(SOCKET_TOLERANCE.cm * 5);
            }
          }
          log(
            `\n${id}, the ${width} m crate: the ${side} hand's carrySide from its handle, before → after`,
            summarizeGaps(before.gaps[side], after.gaps[side])
          );
          expectHeld(after.gaps[side], `${width} m ${side}`);
        }
        // The left hand held on the crate in the idle and over each way's hold
        expect(after.gaps.left.filter(({ weight }) => weight >= 0.999).length).toBeGreaterThan(
          FPS * 4
        );
        expect(after.gaps.right.filter(({ weight }) => weight >= 0.999).length).toBeGreaterThan(
          FPS * 3
        );
        for (const way of ['pickUp', 'putDown'] as const) {
          const was = jerkOf(before.paths[way]);
          const is = jerkOf(after.paths[way]);
          log(
            `${id}, the ${width} m crate's ${way}: the left tip's largest change of move ${was.toFixed(1)} → ${is.toFixed(1)} cm a frame²`
          );
          expect.soft(is, `${width} m ${way}`).toBeLessThan(Math.max(was, 1) * MAX_JERK_RATIO);
        }
      }
    },
    120_000
  );
});
