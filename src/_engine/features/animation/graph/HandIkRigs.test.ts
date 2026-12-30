import { readFileSync } from 'node:fs';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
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

// p404 Phase 2's measurement: the holds the toolkit's `humanoidLocomotion` graph's clips give on
// its three rigs (each GLB and its clip libraries read in Node and extracted as the import does,
// as `AimIk.test.ts`' sweep reads them; the reader stays in the test that uses it), no character,
// and what its `HAND_IK`s make of them. Ten ways: the pistol's draw and holster (the `stance`
// Fact), and the crate's and the lantern's pick-up and put-down (the actions, the Fact set at
// `grip` and back at `release`, as an app does), standing; then the draw and the holster at a walk
// (p404 Phase 3: the legs' Facts set, the legs walking in place); p404 Phase 5: the rifle's draw and
// holster from and onto the rig's `rifleBack` (the graph's `rifleSling`), standing. Each way's figure is its tip
// socket on the right hand (`weaponR`, `carrySideR`, `carryR`) against its target in the frame
// whose evaluation tells its notify (the frame an app moves the item: its jump), in cm and degrees
// between the two frames: the pistol's `holsterR`; an item stood upright on the floor (its half
// height, the showcase's: the crate 0.15 m, the lantern 0.1 m) facing the rig's forward, at the x
// and z its frame has in that frame without the `HAND_IK`s (what the showcase's
// `CARRY_FLOOR_PLACES` are, rounded), so its gap is the height and the tilt; the crate's target its
// right handle there (its side's centre: the tip `carrySideR` holds it). Each rig runs twice:
// before, the graph without its `HAND_IK`s; after, the graph with its targets set as an app sets
// them (`holster` once, `itemHandle` at an item way's start to the place the run before found).
// Every rig's sets have the curves (the UAL ones since Phase 3): the tip is on its target at the
// switch, at the full weight, and its path changes no faster than the clip's own (its largest
// second difference a frame, `MAX_JERK_RATIO`). Per frame over the clip too (`--silent=false`
// prints the tables), what the `ik` curves were chosen from. Reading the GLBs takes some seconds, so it
// runs on `AEK_HAND_IK_RIGS=1`: `AEK_HAND_IK_RIGS=1 npx vitest run
// src/_engine/features/animation/graph/HandIkRigs.test.ts --silent=false`.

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
/** Each rig and its sets' suffix */
const RIGS = [
  { id: 'aekashaMannequin', suffix: '' },
  { id: 'ualMannequin', suffix: '' },
  { id: 'mpfbHuman', suffix: 'Mpfb' },
] as const;
const isSwept = Boolean(process.env.AEK_HAND_IK_RIGS);
const FPS = 30;
const DEGREES = Math.PI / 180;

/** A way the hand takes or leaves an item: how it starts, the clip and its notify, the layer and
 * AnimStates it plays in, the tip socket and the target, and the Fact an app sets at the notify */
type Way = {
  name: string;
  start: (entityId: number) => void;
  clip: string;
  notify: 'grip' | 'release';
  layer: string;
  states: readonly string[];
  tip: string;
  /** The holster's socket (the pistol's `holsterR`, the rifle's `rifleBack`), or an item's half
   * height (stood on the floor) and the handle the tip takes in its frame (none: its frame) */
  target: { socket: string } | { halfHeight: number; handle?: THREE.Matrix4 };
  stanceAtNotify?: string;
};

/** The legs' Facts at a walk, 1.4 m/s ahead, or standing */
const walk = (entityId: number, isWalking: boolean) => {
  for (const fact of ['speed', 'targetSpeed', 'velocityForward']) {
    setAnimationFact(entityId, fact, isWalking ? 1.4 : 0);
  }
  setAnimationFact(entityId, 'intentForward', isWalking ? 1 : 0);
  setAnimationFact(entityId, 'intentAmount', isWalking ? 1 : 0);
};
/** The crate's right handle in its frame: its right side's centre (+x its left) */
const CRATE_HANDLE_R = new THREE.Matrix4().makeTranslation(-0.19, 0, 0);
/** The lantern's handle in its frame: 0.14 m over its centre, where the fist closes (p404 Phase 3:
 * the lantern hangs by it) */
const LANTERN_HANDLE = new THREE.Matrix4().makeTranslation(0, 0.14, 0);

const WAYS: readonly Way[] = [
  {
    name: 'draw',
    start: (id) => setAnimationFact(id, 'stance', 'PISTOL'),
    clip: 'Pistol_Draw',
    notify: 'grip',
    layer: 'upper',
    states: ['pistolEquip'],
    tip: 'weaponR',
    target: { socket: 'holsterR' },
  },
  {
    name: 'holster',
    start: (id) => setAnimationFact(id, 'stance', 'UNARMED'),
    clip: 'Pistol_Holster',
    notify: 'grip',
    layer: 'upper',
    states: ['pistolUnequip'],
    tip: 'weaponR',
    target: { socket: 'holsterR' },
  },
  // p404 Phase 5: the rifle from the back and onto it (the rig's rifleBack, the graph's rifleSling)
  {
    name: 'rifle draw',
    start: (id) => setAnimationFact(id, 'stance', 'RIFLE'),
    clip: 'Rifle_Draw',
    notify: 'grip',
    layer: 'upper',
    states: ['rifleEquip'],
    tip: 'weaponR',
    target: { socket: 'rifleBack' },
  },
  {
    name: 'rifle holster',
    start: (id) => setAnimationFact(id, 'stance', 'UNARMED'),
    clip: 'Rifle_Holster',
    notify: 'grip',
    layer: 'upper',
    states: ['rifleUnequip'],
    tip: 'weaponR',
    target: { socket: 'rifleBack' },
  },
  {
    name: 'crate pick-up',
    start: (id) => requestAnimationAction(id, 'pickUpCarry', { wait: 2 }),
    clip: 'PickUp_Carry',
    notify: 'grip',
    layer: 'base',
    states: ['carryPickUp'],
    tip: 'carrySideR',
    target: { halfHeight: 0.15, handle: CRATE_HANDLE_R },
    stanceAtNotify: 'CARRY',
  },
  {
    name: 'crate put-down',
    start: (id) => requestAnimationAction(id, 'putDownCarry', { wait: 2 }),
    clip: 'PutDown_Carry',
    notify: 'release',
    layer: 'base',
    states: ['carryPutDown'],
    tip: 'carrySideR',
    target: { halfHeight: 0.15, handle: CRATE_HANDLE_R },
    stanceAtNotify: 'UNARMED',
  },
  {
    name: 'lantern pick-up',
    start: (id) => requestAnimationAction(id, 'pickUpCarryOneHand', { wait: 2 }),
    clip: 'PickUp_Lantern',
    notify: 'grip',
    layer: 'base',
    states: ['carryOneHandPickUp'],
    tip: 'carryR',
    target: { halfHeight: 0.1, handle: LANTERN_HANDLE },
    stanceAtNotify: 'CARRY_ONE_HAND',
  },
  {
    name: 'lantern put-down',
    start: (id) => requestAnimationAction(id, 'putDownCarryOneHand', { wait: 2 }),
    clip: 'PutDown_Lantern',
    notify: 'release',
    layer: 'base',
    states: ['carryOneHandPutDown'],
    tip: 'carryR',
    target: { halfHeight: 0.1, handle: LANTERN_HANDLE },
    stanceAtNotify: 'UNARMED',
  },
  {
    name: 'draw walking',
    start: (id) => {
      walk(id, true);
      setAnimationFact(id, 'stance', 'PISTOL');
    },
    clip: 'Pistol_Draw',
    notify: 'grip',
    layer: 'upper',
    states: ['pistolEquip'],
    tip: 'weaponR',
    target: { socket: 'holsterR' },
  },
  {
    name: 'holster walking',
    start: (id) => setAnimationFact(id, 'stance', 'UNARMED'),
    clip: 'Pistol_Holster',
    notify: 'grip',
    layer: 'upper',
    states: ['pistolUnequip'],
    tip: 'weaponR',
    target: { socket: 'holsterR' },
  },
];
/** How long each way runs, s: past its clip's end and into the idle after */
const WAY_SECONDS = 3;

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

/** One frame of a way: its clip's time, the tip's frame, (the holster's) the target's, and its
 * `HAND_IK`'s weight and share (0 without one) */
type WayFrame = {
  time: number;
  tip: THREE.Matrix4;
  target: THREE.Matrix4 | null;
  weight: number;
  share: number;
  /** The solve's miss, cm (NaN where it didn't run): the arm at its reach */
  miss: number;
};
/** A way's run: its frames while its clip played, the one that told the notify, and an item's
 * place (the run's own from its notify frame, or the one it was given) */
type WayRun = { way: Way; frames: WayFrame[]; notifyFrame: number; place: THREE.Matrix4 | null };

/** The angle between two frames' rotations, degrees */
const angleBetween = (a: THREE.Matrix4, b: THREE.Matrix4) => {
  const qa = new THREE.Quaternion().setFromRotationMatrix(a.clone().extractRotation(a));
  const qb = new THREE.Quaternion().setFromRotationMatrix(b.clone().extractRotation(b));
  return qa.angleTo(qb) / DEGREES;
};

/** An item stood upright on the floor facing the rig's forward (+z), at the x and z of the item's
 * frame the tip holds (the tip × the handle's inverse), and the handle there */
const floorPlace = (tip: THREE.Matrix4, halfHeight: number, handle?: THREE.Matrix4) => {
  const item = handle ? tip.clone().multiply(handle.clone().invert()) : tip;
  const at = new THREE.Vector3().setFromMatrixPosition(item);
  const place = new THREE.Matrix4().makeTranslation(at.x, halfHeight, at.z);
  return handle ? place.multiply(handle) : place;
};

/** A way's target in a frame: the holster as the frame has it, or the item's place */
const targetOf = (run: WayRun, frame: WayFrame) =>
  'socket' in run.way.target ? frame.target! : run.place!;

/** The tip's gap to the target in a frame: cm and degrees */
const gapOf = (run: WayRun, frame: WayFrame) => {
  const target = targetOf(run, frame);
  const tip = new THREE.Vector3().setFromMatrixPosition(frame.tip);
  const goal = new THREE.Vector3().setFromMatrixPosition(target);
  return { cm: tip.distanceTo(goal) * 100, degrees: angleBetween(frame.tip, target) };
};

/** How far the tip moved from the frame before, cm (0 for the first) */
const movedOf = ({ frames }: WayRun, f: number) =>
  f > 0
    ? new THREE.Vector3()
        .setFromMatrixPosition(frames[f].tip)
        .distanceTo(new THREE.Vector3().setFromMatrixPosition(frames[f - 1].tip)) * 100
    : 0;

type ToolkitRig = Awaited<ReturnType<typeof readRigAsync>>;

/**
 * Runs the ways in turn on a fresh instance of the rig on `graph`, recording each. Its targets
 * as an app sets them: `holster` and `rifleSling` once, the rig's `holsterR` and `rifleBack`; `itemHandle` at a pick-up's or a
 * put-down's start, the way's place in `places` (none given: unset, and each item way's place is
 * its own, by its notify frame's tip).
 */
const runWaysAsync = async (
  world: ECSWorld,
  id: string,
  { base, stances, rig }: ToolkitRig,
  graph: AnimGraphDef,
  places?: ReadonlyMap<string, THREE.Matrix4>
) => {
  // The idle's variants are drawn from a seeded stream (`anim:<import>`): restarted, as a scene
  // load does, so every run plays the same idle under the hand (its hips carry the holster)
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
  // The rig's `holsterR` and `rifleBack`, by their bones and offsets: a socket by name is found
  // through the scene's data (its listed rigs), which a test has none of
  if (places) {
    for (const [target, name] of [
      ['holster', 'holsterR'],
      ['rifleSling', 'rifleBack'],
    ]) {
      const { bone, role, position, rotation, scale } = rig.sockets[name];
      expect(
        setAnimationTarget(entityId, target, {
          bone: bone ?? rig.roles[role!]!,
          offset: { position, rotation, scale },
        })
      ).toBe(true);
    }
  }
  const instance = (data as AnimationData).graph!;
  const boneOf = (socket: RigSocketDef) =>
    data.rig.names.indexOf(socket.bone ?? rig.roles[socket.role!]!);
  const socketAt = (name: string) => {
    const socket = rig.sockets[name];
    const offset = socketMatrix(socket);
    const bone = boneOf(socket);
    return () => new THREE.Matrix4().fromArray(data.worldMatrices, bone * 16).multiply(offset);
  };
  const runs: WayRun[] = [];
  let current: WayRun | null = null;
  const off = onAnimationNotify((event) => {
    if (!current || event.entityId !== entityId) return;
    if (event.clip !== current.way.clip || event.notify !== current.way.notify) return;
    // Told by both layers playing a carry's clip: the first
    if (current.notifyFrame >= 0) return;
    current.notifyFrame = current.frames.length;
    if (current.way.stanceAtNotify) {
      setAnimationFact(entityId, 'stance', current.way.stanceAtNotify);
    }
  });
  /** The way's clip's time this frame, -1 while it isn't playing */
  const clipTime = (way: Way) => {
    const layerIndex = instance.graph.layers.findIndex(({ name }) => name === way.layer);
    const layer = instance.layers[layerIndex];
    const states = instance.graph.layers[layerIndex].states;
    for (let a = 0; a < layer.activeCount; a++) {
      const state = layer.activeStates[a];
      if (!way.states.includes(states[state].name)) continue;
      for (const playback of layer.playbacks[state]) {
        if (playback.clip.name === way.clip) return playback.values[PLAYBACK.TIME];
      }
    }
    return -1;
  };
  try {
    const step = () => animationSystem(world, 1 / FPS);
    for (let f = 0; f < FPS; f++) step();
    for (const way of WAYS) {
      const tip = socketAt(way.tip);
      const holster = 'socket' in way.target ? socketAt(way.target.socket) : null;
      // The way's HAND_IK: the one whose tip is the way's in the way's AnimState (the pistol's
      // holster and the rifle's sling are both weaponR's)
      const layerIndex = instance.graph.layers.findIndex(({ name }) => name === way.layer);
      const stateIndex = instance.graph.layers[layerIndex].states.findIndex(
        ({ name }) => name === way.states[0]
      );
      const hand = instance.modifiers.find(
        ({ modifier }) =>
          modifier.tipSocket === way.tip &&
          modifier.layer === layerIndex &&
          (modifier.stateMask?.[stateIndex] ?? true)
      );
      const place = places?.get(way.name) ?? null;
      const run: WayRun = { way, frames: [], notifyFrame: -1, place };
      current = run;
      if (place) {
        const position = new THREE.Vector3().setFromMatrixPosition(place);
        const rotation = new THREE.Quaternion().setFromRotationMatrix(place);
        expect(setAnimationTarget(entityId, 'itemHandle', { position, rotation })).toBe(true);
      }
      way.start(entityId);
      for (let f = 0; f < WAY_SECONDS * FPS; f++) {
        // The listener runs in the step, marking the frame about to be recorded
        step();
        const time = clipTime(way);
        // Waiting for the clip (a request's wait), or past it
        if (time < 0) {
          if (run.frames.length > 0) break;
          continue;
        }
        run.frames.push({
          time,
          tip: tip(),
          target: holster?.() ?? null,
          weight: hand?.values[MODIFIER_VALUE.WEIGHT] ?? 0,
          share: hand?.values[MODIFIER_VALUE.HAND_SHARE] ?? 0,
          miss: (hand?.values[MODIFIER_VALUE.IK_MISS] ?? NaN) * 100,
        });
      }
      current = null;
      expect(run.notifyFrame, `${id} ${way.name}: its ${way.notify}`).toBeGreaterThanOrEqual(0);
      if (!('socket' in way.target) && !run.place) {
        run.place = floorPlace(
          run.frames[run.notifyFrame].tip,
          way.target.halfHeight,
          way.target.handle
        );
      }
      runs.push(run);
    }
  } finally {
    off();
    world.deleteEntity(entityId);
    getAnimationInstances(world).entityIds.length = 0;
    getAnimationInstances(world).data.length = 0;
  }
  return runs;
};

/** The frames printed around the notify, s either side */
const TABLE_SPAN = 0.9;
/** A way's figure: the tip from its target at the notify, and the tip's largest move and change
 * of move a frame over the clip (cm) */
type Figure = { cm: number; degrees: number; step: number; jerk: number };

/** How much faster than the clip's own the tip's path may change with the IK: the crate's fall
 * takes the hand from the floor while its clip lifts it (3.2 cm a frame² against its 2.8), the
 * walking draw's rise meets its hand's turn at 0.17 s while the holster sways with the hips (MPFB's
 * 5.2 against 4.1) */
const MAX_JERK_RATIO = 1.3;
/** `MAX_JERK_RATIO` for an item on the floor: the hand holds it there until its clip's hand is past
 * the handle's height (else the item would sink into the floor as the curve falls), by when the
 * clip lifts at 7-10 cm a frame, which the hand then catches up (MPFB's 4.8 cm a frame² against
 * the crate clip's 3.1, 5.6 against the lantern's 3.8) */
const MAX_FLOOR_JERK_RATIO = 1.6;
/** The most a hand may stop short of its target at its arm's reach, cm: the UAL rigs' arms are
 * straight at the crate's release (the clip's crate set down tilted 4°: its handle upright 1.6 cm
 * lower), the lantern's floor and the walking holster's hip */
const MAX_REACH_GAP = 2;

/** The tip's change of move at a frame (its second difference: an acceleration, cm a frame a
 * frame; 0 for the first two) */
const accelerationOf = ({ frames }: WayRun, f: number) => {
  if (f < 2) return 0;
  const at = (g: number) => new THREE.Vector3().setFromMatrixPosition(frames[g].tip);
  return (
    at(f)
      .sub(at(f - 1))
      .sub(at(f - 1).sub(at(f - 2)))
      .length() * 100
  );
};

describe.runIf(isSwept)("the toolkit's holds on its three rigs", () => {
  const world = new ECSWorld({ id: DEFAULT_ECS_WORLD_ID, maxEntities: 32 });
  const graph = readJson<AnimGraphDef>(`${SETS}humanoidLocomotion.animGraph.json`);
  /** The graph without its HAND_IKs: the clips' own holds */
  const without: AnimGraphDef = {
    ...graph,
    modifiers: graph.modifiers!.filter(({ type }) => type !== 'HAND_IK'),
  };
  /** Each rig's ways' figures, before (without the HAND_IKs) and after */
  const figures: Record<string, Record<string, { before: Figure; after: Figure }>> = {};

  beforeAll(() => {
    setAnimationRuntime(graphTestRuntime);
    clearClipSetMetadata();
  });
  afterAll(() => {
    const format = ({ cm, degrees }: Figure) => `${cm.toFixed(2)} cm ${degrees.toFixed(2)}°`;
    for (const side of ['before', 'after'] as const) {
      // eslint-disable-next-line no-console -- the measurement's table, run only by hand
      console.log(`\nThe tip from its target at the notify, ${side} (cm, degrees)`);
      // eslint-disable-next-line no-console -- the measurement's table, run only by hand
      console.table(
        Object.fromEntries(
          Object.entries(figures).map(([rig, ways]) => [
            rig,
            Object.fromEntries(
              Object.entries(ways).map(([way, figure]) => [way, format(figure[side])])
            ),
          ])
        )
      );
    }
    // eslint-disable-next-line no-console -- the measurement's table, run only by hand
    console.log(
      "\nThe tip's largest move a frame and change of move a frame over the clip, before → after (cm)"
    );
    // eslint-disable-next-line no-console -- the measurement's table, run only by hand
    console.table(
      Object.fromEntries(
        Object.entries(figures).map(([rig, ways]) => [
          rig,
          Object.fromEntries(
            Object.entries(ways).map(([way, { before, after }]) => [
              way,
              `${before.step.toFixed(1)} → ${after.step.toFixed(1)}, ${before.jerk.toFixed(1)} → ${after.jerk.toFixed(1)}`,
            ])
          ),
        ])
      )
    );
  });

  test.each(RIGS)(
    '$id',
    async ({ id, suffix }) => {
      // A clip's metadata is the first set's naming it: each rig's sets register their own
      clearClipSetMetadata();
      const toolkitRig = await readRigAsync(id, suffix);
      const befores = await runWaysAsync(world, id, toolkitRig, without);
      // The items' places as an app has them per rig: where the clips' hands take them
      const places = new Map(
        befores.flatMap(({ way, place }) => (place ? [[way.name, place]] : []))
      );
      // eslint-disable-next-line no-console -- the measurement's table, run only by hand
      console.log(
        `\n${id}: the items' centres where the clips' hands take them (m, x left, z ahead)`,
        befores.flatMap(({ way, place }) => {
          if (!place || !('halfHeight' in way.target)) return [];
          const { handle } = way.target;
          const centre = handle ? place.clone().multiply(handle.clone().invert()) : place;
          const at = new THREE.Vector3().setFromMatrixPosition(centre);
          return [`${way.name} ${at.x.toFixed(3)}, ${at.z.toFixed(3)}`];
        })
      );
      const afters = await runWaysAsync(world, id, toolkitRig, graph, places);
      figures[id] = {};
      for (const [r, before] of befores.entries()) {
        const after = afters[r];
        const { way, notifyFrame } = before;
        // The same clip times, frame for frame: only the hand moved
        expect(after.notifyFrame, way.name).toBe(notifyFrame);
        expect(after.frames.map(({ time }) => time)).toEqual(before.frames.map(({ time }) => time));
        const figureOf = (run: WayRun): Figure => ({
          ...gapOf(run, run.frames[notifyFrame]),
          step: Math.max(...run.frames.map((_, f) => movedOf(run, f))),
          jerk: Math.max(...run.frames.map((_, f) => accelerationOf(run, f))),
        });
        figures[id][way.name] = { before: figureOf(before), after: figureOf(after) };
        const { after: fit } = figures[id][way.name];
        // On its target at the switch, at its full weight: the item jumps by nothing, or by what the
        // arm can't reach (the solve's miss: the gap left)
        const switched = after.frames[notifyFrame];
        expect.soft(switched.weight, way.name).toBeCloseTo(1, 6);
        expect.soft(fit.degrees, way.name).toBeLessThan(0.1);
        if (fit.cm >= 0.1) {
          expect
            .soft(Math.abs(fit.cm - switched.miss), `${way.name}: at the arm's reach`)
            .toBeLessThan(0.05);
          expect.soft(fit.cm, way.name).toBeLessThan(MAX_REACH_GAP);
        }
        // A floor item held by its handle (the lantern's over its centre) never goes through the
        // floor while the hand holds it: the curve holds until the clip's hand is past the handle
        if ('halfHeight' in way.target) {
          const { halfHeight, handle } = way.target;
          const above = halfHeight + (handle ? handle.elements[13] : 0);
          const isTaking = way.notify === 'grip';
          const held = after.frames.filter((_, f) =>
            isTaking ? f >= notifyFrame : f <= notifyFrame
          );
          const lowest = Math.min(...held.map(({ tip }) => tip.elements[13]));
          expect
            .soft((lowest - above) * 100, `${way.name}: its bottom over the floor, cm`)
            .toBeGreaterThan(-0.5);
        }
        // Eased in and out: the hand's path changes no faster than the clip's own does
        expect
          .soft(fit.jerk, way.name)
          .toBeLessThan(
            figures[id][way.name].before.jerk *
              ('halfHeight' in way.target ? MAX_FLOOR_JERK_RATIO : MAX_JERK_RATIO)
          );
        const rows = before.frames
          .map((frame, f) => {
            const was = gapOf(before, frame);
            const is = gapOf(after, after.frames[f]);
            return {
              frame: f - notifyFrame,
              time: frame.time.toFixed(3),
              share: after.frames[f].share.toFixed(2),
              'gap cm': `${was.cm.toFixed(1)} → ${is.cm.toFixed(1)}`,
              'gap °': `${was.degrees.toFixed(1)} → ${is.degrees.toFixed(1)}`,
              'tip cm/frame': `${movedOf(before, f).toFixed(1)} → ${movedOf(after, f).toFixed(1)}`,
              'tip cm/frame²': `${accelerationOf(before, f).toFixed(1)} → ${accelerationOf(after, f).toFixed(1)}`,
              'tip y cm': `${(frame.tip.elements[13] * 100).toFixed(1)} → ${(after.frames[f].tip.elements[13] * 100).toFixed(1)}`,
            };
          })
          .filter(
            (_, f) =>
              Math.abs(before.frames[f].time - before.frames[notifyFrame].time) <= TABLE_SPAN
          );
        // eslint-disable-next-line no-console -- the measurement's table, run only by hand
        console.log(`\n${id}, ${way.name}: ${way.clip}'s ${way.notify} at frame 0`);
        // eslint-disable-next-line no-console -- the measurement's table, run only by hand
        console.table(rows);
      }
    },
    120_000
  );
});
