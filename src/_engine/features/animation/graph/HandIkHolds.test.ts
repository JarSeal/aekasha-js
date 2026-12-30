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
import type { AnimGraphDef, BoneRoleMap, ClipSetDef } from './AnimGraphTypes';
import {
  createGraphTestInstance,
  graphTestRuntime,
  registerGraphTestImport,
} from './AnimGraphTestRig';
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
};
const SETS = 'animations/humanoidLocomotion/';
/** The stance sets, by the name the graph's instance takes them under */
const STANCE_SETS = {
  pistol: 'humanoidPistol',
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

/** A frame as a rig JSON's socket on its bone's role (metres to 0.1 mm, degrees to 0.1°) */
const asSocket = (role: string, m: THREE.Matrix4) => {
  const at = position(m);
  const angles = new THREE.Euler().setFromQuaternion(rotation(m));
  const mm = (x: number) => Math.round(x * 1e4) / 1e4 + 0;
  const tenth = (x: number) => Math.round((x / DEGREES) * 10) / 10 + 0;
  return {
    role,
    position: { x: mm(at.x), y: mm(at.y), z: mm(at.z) },
    rotation: { x: tenth(angles.x), y: tenth(angles.y), z: tenth(angles.z) },
  };
};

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

/** Per label, a gap's frames: their count, mean and largest (cm) and largest angle (°) */
const summarizeGaps = (gaps: { label: string; cm: number; degrees: number }[]) => {
  const rows: Record<
    string,
    { frames: number; 'mean cm': string; 'max cm': string; 'max °': string }
  > = {};
  const sums: Record<string, number> = {};
  for (const { label, cm, degrees } of gaps) {
    const row = (rows[label] ??= { frames: 0, 'mean cm': '0', 'max cm': '0', 'max °': '0' });
    row.frames++;
    sums[label] = (sums[label] ?? 0) + cm;
    row['mean cm'] = (sums[label] / row.frames).toFixed(2);
    row['max cm'] = Math.max(Number(row['max cm']), cm).toFixed(2);
    row['max °'] = Math.max(Number(row['max °']), degrees).toFixed(1);
  }
  return rows;
};

/** The pistol's support grip in its frame (`weaponR`'s): the UAL mannequin's left hand's
 * `weaponL` in the idle at the aim's neutral, its first rig's run, the others measured against */
let pistolSupport: THREE.Matrix4 | null = null;

/** The pistol's ways, standing or walking: the draw, the idle and the aim, shots, a reload, the
 * holster; the off hand's gap to the support grip each frame and the holster's at the grips */
const measurePistol = (run: Run, weaponL: THREE.Matrix4, isWalking: boolean) => {
  const { entityId, step } = run;
  const pistol = run.socketAt('weaponR');
  const holster = run.socketAt('holsterR');
  const offHand = () => run.boneAt(run.left).multiply(weaponL);
  const grips: Record<string, string> = {};
  const off = onAnimationNotify((event) => {
    if (event.entityId !== entityId || event.notify !== 'grip') return;
    const { cm, degrees } = gapOf(pistol(), holster());
    grips[event.clip] = `${cm.toFixed(1)} cm ${degrees.toFixed(1)}°`;
  });
  const gaps: { label: string; cm: number; degrees: number }[] = [];
  const supports: THREE.Matrix4[] = [];
  const record = (label: string, frames: number) => {
    for (let f = 0; f < frames; f++) {
      step();
      const { state } = run.currentOf('upper');
      if (label === 'idle' && state === 'pistolIdle') {
        supports.push(pistol().invert().multiply(offHand()));
      }
      if (!pistolSupport) continue;
      gaps.push({
        label: `${label}: ${state}`,
        ...gapOf(offHand(), pistol().multiply(pistolSupport)),
      });
    }
  };
  try {
    run.setWalking(isWalking);
    step(FPS);
    setAnimationFact(entityId, 'stance', 'PISTOL');
    record('draw', FPS * 1.5);
    record('idle', FPS * 2);
    if (!pistolSupport) {
      // The mean of the idle's frames (their spread is 0.2 cm): the support grip
      const at = new THREE.Vector3();
      for (const m of supports) at.add(position(m));
      at.divideScalar(supports.length);
      pistolSupport = new THREE.Matrix4().compose(
        at,
        rotation(supports[0]),
        new THREE.Vector3(1, 1, 1)
      );
      record('idle', FPS);
    }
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
  return { gaps, grips };
};

/** One frame of a carry's way: its clip's time and the frames the crate's place is worked out of */
type CarryFrame = {
  time: number;
  left: THREE.Matrix4;
  right: THREE.Matrix4;
  /** The crate on the right hand (`carryFrontR`) and on the chest (`carryFront`) */
  onHand: THREE.Matrix4;
  onChest: THREE.Matrix4;
};

/** The crate's ways, standing: the pick-up (the step into it), the idle standing and walking, the
 * put-down; each frame's hands and the crate's sockets */
const measureCrate = (run: Run) => {
  const { entityId, step } = run;
  const onHand = run.socketAt('carryFrontR');
  const onChest = run.socketAt('carryFront');
  let notifyFrame = -1;
  const frames = { pickUp: [] as CarryFrame[], putDown: [] as CarryFrame[] };
  const notifies = { pickUp: -1, putDown: -1 };
  const off = onAnimationNotify((event) => {
    if (event.entityId !== entityId || notifyFrame >= 0) return;
    if (event.notify === 'grip' && event.clip === 'PickUp_Carry') {
      setAnimationFact(entityId, 'stance', 'CARRY');
    } else if (event.notify === 'release' && event.clip === 'PutDown_Carry') {
      setAnimationFact(entityId, 'stance', 'UNARMED');
    } else return;
    notifyFrame = 0;
  });
  const frameNow = (time: number): CarryFrame => ({
    time,
    left: run.boneAt(run.left),
    right: run.boneAt(run.right),
    onHand: onHand(),
    onChest: onChest(),
  });
  const recordWay = (way: 'pickUp' | 'putDown', state: string, clip: string) => {
    notifyFrame = -1;
    for (let f = 0; f < FPS * 3; f++) {
      step();
      const time = run.clipTime('base', state, clip);
      if (time < 0) {
        if (frames[way].length > 0) break;
        continue;
      }
      if (notifyFrame === 0) {
        notifies[way] = frames[way].length;
        notifyFrame = 1;
      }
      frames[way].push(frameNow(time));
    }
  };
  const idle: CarryFrame[] = [];
  const idleWalking: CarryFrame[] = [];
  /** The right hand's move a frame round the step into the pick-up (cm), and the idle's clip */
  const step0: number[] = [];
  let idleClip = '';
  try {
    step(FPS);
    idleClip = run.currentOf('base').clip;
    let last = position(onHand());
    for (let f = 0; f < 3; f++) {
      step();
      step0.push(position(onHand()).distanceTo(last) * 100);
      last = position(onHand());
    }
    requestAnimationAction(entityId, 'pickUpCarry', { wait: 2 });
    for (let f = 0; f < 6; f++) {
      step();
      step0.push(position(onHand()).distanceTo(last) * 100);
      last = position(onHand());
    }
    recordWay('pickUp', 'carryPickUp', 'PickUp_Carry');
    step(FPS);
    for (let f = 0; f < FPS * 2; f++) {
      step();
      idle.push(frameNow(0));
    }
    run.setWalking(true);
    step(FPS);
    for (let f = 0; f < FPS * 2; f++) {
      step();
      idleWalking.push(frameNow(0));
    }
    run.setWalking(false);
    step(FPS * 1.5);
    requestAnimationAction(entityId, 'putDownCarry', { wait: 2 });
    recordWay('putDown', 'carryPutDown', 'PutDown_Carry');
  } finally {
    off();
  }
  return { frames, notifies, idle, idleWalking, step0, idleClip };
};

describe.runIf(isSwept)("the toolkit's stance holds on its three rigs", () => {
  const world = new ECSWorld({ id: DEFAULT_ECS_WORLD_ID, maxEntities: 32 });
  const graph = readJson<AnimGraphDef>(`${SETS}humanoidLocomotion.animGraph.json`);
  /** The graph without its HAND_IKs: the clips' own holds */
  const without: AnimGraphDef = {
    ...graph,
    modifiers: graph.modifiers!.filter(({ type }) => type !== 'HAND_IK'),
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
      const log = (...lines: unknown[]) => {
        // eslint-disable-next-line no-console -- the measurement's tables, run only by hand
        for (const line of lines) (typeof line === 'string' ? console.log : console.table)(line);
      };

      // The sockets: weaponL mirrored, the carry's sides from the idle
      const standing = await createRunAsync(world, id, toolkitRig, without);
      const instanceData = getAnimationInstances(world).data[0] as AnimationData;
      const { weaponL, symmetry } = mirrorWeaponR(
        instanceData,
        toolkitRig.rig,
        standing.left,
        standing.right
      );
      // The rest pose is symmetric: the mirror is a left hand's grip
      expect(symmetry.cm).toBeLessThan(0.01);
      const pistolStanding = measurePistol(standing, weaponL, false);
      standing.dispose();
      const walking = await createRunAsync(world, id, toolkitRig, without);
      const pistolWalking = measurePistol(walking, weaponL, true);
      walking.dispose();
      const carry = await createRunAsync(world, id, toolkitRig, without);
      const crate = measureCrate(carry);
      carry.dispose();
      expect(crate.notifies.pickUp, "the pick-up's grip").toBeGreaterThanOrEqual(0);
      expect(crate.notifies.putDown, "the put-down's release").toBeGreaterThanOrEqual(0);

      // The carry's sides: where each side's handle of the 0.38 m crate sits in its hand in the
      // idle (its first frame; the hands don't move against the chest there)
      const [first] = crate.idle;
      const carrySideL = first.left
        .clone()
        .invert()
        .multiply(first.onChest)
        .multiply(handleOf('L', 0.38));
      const carrySideR = first.right
        .clone()
        .invert()
        .multiply(first.onChest)
        .multiply(handleOf('R', 0.38));
      const support = pistolSupport!;
      log(
        `\n${id}: the hand sockets (rest symmetry ${symmetry.cm.toFixed(3)} cm ${symmetry.degrees.toFixed(3)}°)`,
        JSON.stringify({
          weaponL: asSocket('LEFT_HAND', weaponL),
          carrySideL: asSocket('LEFT_HAND', carrySideL),
          carrySideR: asSocket('RIGHT_HAND', carrySideR),
        }),
        `pistol support grip (the UAL mannequin's): ${JSON.stringify(asSocket('', support))}`
      );

      // The off hand on the pistol
      for (const [name, { gaps, grips }] of [
        ['standing', pistolStanding],
        ['walking', pistolWalking],
      ] as const) {
        log(
          `\n${id} ${name}: the left hand's weaponL from the pistol's support grip`,
          summarizeGaps(gaps),
          `${id} ${name}: weaponR from holsterR at the grips: ${JSON.stringify(grips)}`
        );
      }

      // The crate's hands in the idle, standing and walking, at both widths
      const idleGaps = [];
      for (const [name, frames] of [
        ['standing', crate.idle],
        ['walking', crate.idleWalking],
      ] as const) {
        for (const width of CRATE_WIDTHS) {
          for (const frame of frames) {
            idleGaps.push({
              label: `${name}, ${width} m: left`,
              ...gapOf(
                frame.left.clone().multiply(carrySideL),
                frame.onChest.clone().multiply(handleOf('L', width))
              ),
            });
            idleGaps.push({
              label: `${name}, ${width} m: right`,
              ...gapOf(
                frame.right.clone().multiply(carrySideR),
                frame.onChest.clone().multiply(handleOf('R', width))
              ),
            });
          }
        }
      }
      log(
        `\n${id}: the crate's hands in the idle (carrySide to the handle)`,
        summarizeGaps(idleGaps)
      );

      // The step into the pick-up
      log(
        `\n${id}: the right hand's move a frame round the step from the idle (${crate.idleClip}) into the pick-up (cm; the request after the third)`,
        crate.step0.map((cm) => cm.toFixed(1)).join(' ')
      );

      // The left hand per frame through the pick-up and the put-down: the crate on the floor
      // before the grip and after the release (where the right hand's crate was at the notify),
      // on the right hand between
      for (const way of ['pickUp', 'putDown'] as const) {
        const frames = crate.frames[way];
        const notify = crate.notifies[way];
        const floor = floorPlace(frames[notify].onHand, CRATE_HALF_HEIGHT);
        const crateAt = (f: number) =>
          (way === 'pickUp' ? f < notify : f >= notify) ? floor : frames[f].onHand;
        const rows = frames.map((frame, f) => {
          const tip = frame.left.clone().multiply(carrySideL);
          const at = (width: number) =>
            gapOf(tip, crateAt(f).clone().multiply(handleOf('L', width)));
          const moved =
            f > 0
              ? position(tip).distanceTo(
                  position(frames[f - 1].left.clone().multiply(carrySideL))
                ) * 100
              : 0;
          const narrow = at(0.38);
          const wide = at(0.5);
          return {
            frame: f - notify,
            time: frame.time.toFixed(3),
            '0.38 m cm': narrow.cm.toFixed(1),
            '0.38 m °': narrow.degrees.toFixed(1),
            '0.5 m cm': wide.cm.toFixed(1),
            'left cm/frame': moved.toFixed(1),
          };
        });
        log(
          `\n${id}, the crate's ${way}: the left hand's carrySideL from the crate's left handle (frame 0 tells the notify)`,
          rows
        );
      }
    },
    120_000
  );
});
