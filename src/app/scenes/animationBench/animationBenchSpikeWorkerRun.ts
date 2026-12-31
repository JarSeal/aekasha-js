/* eslint-disable import/no-restricted-paths -- p388 D14's worker spike runs the engine's evaluator headless in a worker (its instances, extraction and system are internal); a debug scene's bench code, never in a build an app ships */
import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { DEFAULT_ECS_WORLD_ID, ECSWorld } from '../../../_engine/kernel/ecs/ECS';
import { ComponentType } from '../../../_engine/kernel/ecs/ECSCoreComponents';
import { extractPrimitives } from '../../../_engine/kernel/assets/import/GLTFExtract';
import { extractGLTFAnimationAsync } from '../../../_engine/features/animation/AnimationGLTF';
import { viewBoneMatrices } from '../../../_engine/features/animation/AnimationEvaluate';
import { createAnimationPlayer } from '../../../_engine/features/animation/AnimationPlayer';
import { animationRuntime } from '../../../_engine/features/animation/AnimationRuntime';
import {
  animationSystem,
  setAnimationRuntime,
  trackAnimationInstance,
} from '../../../_engine/features/animation/AnimationSystem';
import type { AnimationData } from '../../../_engine/features/animation/AnimationTypes';
import type { TransferableAnimation } from '../../../_engine/features/animation/AnimationGLTF';
import {
  requestAnimationAction,
  setAnimationClipSet,
  setAnimationFact,
  setAnimationGraphAsync,
} from '../../../_engine/features/animation/graph/AnimGraphApi';
import type {
  AnimGraphDef,
  BoneRoleMap,
  ClipSetDef,
} from '../../../_engine/features/animation/graph/AnimGraphTypes';
import {
  getSpikeSlotFloats,
  SPIKE_CONTROL,
  SPIKE_FACT,
  SPIKE_FRESH,
  SPIKE_PRESENTATION_FLOATS,
  SPIKE_SLOT,
  SPIKE_SLOT_MASK,
  type SpikeInit,
  type SpikeMessage,
} from './animationBenchSpikeLayout';
import {
  groupOf,
  speedOf,
  TOOLKIT_HIT_AREAS,
  writeToolkitStartFacts,
} from './animationBenchToolkitScript';

// The animation bench's WORKER_SPIKE path, its worker's work (p388 Phase 6, D14): the module worker
// `animationBenchSpikeWorker.ts` (which the main thread's side, `animationBenchWorkerSpike.ts`,
// starts) imports it with the first message. It builds the TOOLKIT path's characters
// headless from the same data: the model's and its clip libraries' GLBs (the dev data's URLs)
// through the engine's own extraction, one instance per character with no mesh (as p388's Node
// A/Bs make them), the toolkit graph attached with the same clip sets and roles, the pistol's set
// put on, the script's steady Facts. Then, at each of the main thread's requests: the frame's Facts
// read from the shared memory and set (the same calls the TOOLKIT path's driver makes), the engine's
// animation system run (the whole evaluation: the graph, sampling, the combine, the modifiers, the
// bones' matrices), and every instance's `worldMatrices` and presentation written into the triple
// buffer's back slot, published. A request found passed (the worker late) is skipped: the newest is
// evaluated, its advance the clock's difference. The wait is `Atomics.waitAsync`, so the worker's
// event loop turns between frames (a lazy chunk's load, a promise).

/** `Atomics.waitAsync` (Chrome 87+, not in the project's lib) */
type AtomicsWithWaitAsync = {
  waitAsync: (
    array: Int32Array,
    index: number,
    value: number
  ) => { async: false; value: string } | { async: true; value: Promise<string> };
};

/** An import's GLB through three's loader (its KTX2 textures stood in: nothing draws here) and the
 * engine's extraction */
const loadAnimationAsync = async (importId: string, url: string) => {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`"${importId}": ${response.status} for ${url}`);
  const bytes = await response.arrayBuffer();
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const ktx2 = {
    load: (_url: string, onLoad: (t: THREE.Texture) => void) => onLoad(new THREE.Texture()),
  };
  loader.setKTX2Loader(ktx2 as never);
  const gltf = await loader.parseAsync(bytes, '');
  const extracted = extractPrimitives(gltf, { importId });
  if ('error' in extracted && extracted.error) throw new Error(`"${importId}": ${extracted.error}`);
  const animation = await extractGLTFAnimationAsync(
    gltf,
    extracted as Parameters<typeof extractGLTFAnimationAsync>[1]
  );
  if (!animation) throw new Error(`"${importId}" has no rig or clips.`);
  return animation;
};

/** An instance with no mesh: its bones, pose, matrices and player, tracked as the hooks would */
const createInstance = (world: ECSWorld, importId: string, animation: TransferableAnimation) => {
  const id = world.createEntity();
  const root = new THREE.Group();
  const { rig } = animation;
  const bones = rig.names.map(() => new THREE.Bone());
  const data = {
    importId,
    root,
    rig,
    bones,
    skeletons: [new THREE.Skeleton(bones)],
    meshEntityIds: [],
    skinFrame: root,
    pose: rig.restTRS.slice(),
    worldMatrices: new Float32Array(rig.parents.length * 16),
    matricesVersion: 0,
    frameAdvance: new Float64Array(1),
    morphWeights: new Float32Array(rig.restWeights.length),
    morphMeshes: [],
    pieces: [],
    hasWorldPieces: false,
    rootMatrix: new Float32Array(16),
    isSimulated: false,
    stepHistory: null,
    rootStepPose: new Float64Array(7),
    restHeight: 0,
    player: createAnimationPlayer(),
  } as unknown as AnimationData;
  viewBoneMatrices(bones, data.worldMatrices);
  world.addComponent(id, ComponentType.OBJECT3D, { value: root, _lastVersion: 0 });
  world.addComponent(id, ComponentType.ANIMATION, data);
  trackAnimationInstance(id, world);
  return { id, data };
};

/**
 * Builds the characters from `init` and answers the main thread's requests, until the worker is
 * terminated (it never resolves; it rejects when the build fails).
 */
export const runSpikeWorkerAsync = async (init: SpikeInit) => {
  const loaded = new Map<string, TransferableAnimation>();
  for (const [importId, url] of Object.entries(init.importUrls)) {
    loaded.set(importId, await loadAnimationAsync(importId, url));
  }
  setAnimationRuntime({
    ...animationRuntime,
    findClip: (importId, name) => {
      const animation = loaded.get(importId);
      const clip = animation?.clips.find((c) => c.name === name);
      return animation && clip ? { animation, clip } : null;
    },
  });
  const animation = loaded.get(init.importId)!;
  const { count } = init;
  const world = new ECSWorld({ id: DEFAULT_ECS_WORLD_ID, maxEntities: count * 2 + 8 });
  const instances = Array.from({ length: count }, () =>
    createInstance(world, init.importId, animation)
  );
  const graph = init.graph as AnimGraphDef;
  const locomotion = init.locomotion as ClipSetDef;
  const pistol = init.pistol as ClipSetDef;
  const roles = init.roles as BoneRoleMap;
  for (let i = 0; i < count; i++) {
    const { id } = instances[i];
    const isAttached = await setAnimationGraphAsync(id, graph, {
      clipSets: { locomotion },
      roles,
      world,
    });
    if (!isAttached) throw new Error('a character refused the graph');
    if (!setAnimationClipSet(id, 'pistol', pistol, { world })) {
      throw new Error('a character refused the pistol set');
    }
    writeToolkitStartFacts(id, i, world, false);
  }

  const control = new Int32Array(init.buffers.control);
  const clock = new Float64Array(init.buffers.clock);
  const facts = new Float64Array(init.buffers.facts);
  const slots = new Float64Array(init.buffers.slots);
  const poses = new Float32Array(init.buffers.poses);
  const matrixFloats = animation.rig.parents.length * 16;
  const slotFloats = getSpikeSlotFloats(count);
  const lastHits = new Float64Array(count);
  const actionOptions = { world };
  /** The triple buffer's back slot (the middle one is 1, the main thread's front 2) */
  let back = 0;
  let lastTime = 0;

  const evaluateFrame = (request: number) => {
    const start = performance.now();
    const time = clock[0];
    const dt = time - lastTime;
    lastTime = time;
    for (let i = 0; i < count; i++) {
      const { id } = instances[i];
      const base = i * SPIKE_FACT.LENGTH;
      const group = groupOf(i);
      if (speedOf(group) > 0) {
        setAnimationFact(id, 'velocityForward', facts[base + SPIKE_FACT.VELOCITY_FORWARD], world);
        setAnimationFact(id, 'velocityLeft', facts[base + SPIKE_FACT.VELOCITY_LEFT], world);
        setAnimationFact(id, 'intentForward', facts[base + SPIKE_FACT.INTENT_FORWARD], world);
        setAnimationFact(id, 'intentLeft', facts[base + SPIKE_FACT.INTENT_LEFT], world);
      }
      if (group === 'AIM' || group === 'AIM_WALK') {
        setAnimationFact(id, 'aimYaw', facts[base + SPIKE_FACT.AIM_YAW], world);
        setAnimationFact(id, 'aimPitch', facts[base + SPIKE_FACT.AIM_PITCH], world);
      }
      const hits = facts[base + SPIKE_FACT.HIT_COUNT];
      if (hits !== lastHits[i]) {
        lastHits[i] = hits;
        setAnimationFact(id, 'hitYaw', facts[base + SPIKE_FACT.HIT_YAW], world);
        setAnimationFact(
          id,
          'hitArea',
          TOOLKIT_HIT_AREAS[facts[base + SPIKE_FACT.HIT_AREA]],
          world
        );
        requestAnimationAction(id, 'hit', actionOptions);
      }
    }
    const animStart = performance.now();
    animationSystem(world, dt);
    const animMs = performance.now() - animStart;
    const slotBase = back * slotFloats;
    for (let i = 0; i < count; i++) {
      const { data } = instances[i];
      poses.set(data.worldMatrices, (back * count + i) * matrixFloats);
      const values = data.presentation?.values;
      if (values) {
        slots.set(values, slotBase + SPIKE_SLOT.LENGTH + i * SPIKE_PRESENTATION_FLOATS);
      }
    }
    slots[slotBase + SPIKE_SLOT.REQUEST] = request;
    slots[slotBase + SPIKE_SLOT.WORKER_ANIM_MS] = animMs;
    slots[slotBase + SPIKE_SLOT.WORKER_MS] = performance.now() - start;
    back = Atomics.exchange(control, SPIKE_CONTROL.STATE, back | SPIKE_FRESH) & SPIKE_SLOT_MASK;
  };

  for (let s = 0; s < 3; s++) slots[s * slotFloats + SPIKE_SLOT.REQUEST] = -1;
  Atomics.store(control, SPIKE_CONTROL.STATE, 1);
  let seen = Atomics.load(control, SPIKE_CONTROL.REQUEST);
  Atomics.store(control, SPIKE_CONTROL.READY, 1);
  const ready: SpikeMessage = { status: 'READY', boneCount: animation.rig.parents.length };
  self.postMessage(ready);
  for (;;) {
    const wait = (Atomics as unknown as AtomicsWithWaitAsync).waitAsync(
      control,
      SPIKE_CONTROL.REQUEST,
      seen
    );
    if (wait.async) await wait.value;
    const request = Atomics.load(control, SPIKE_CONTROL.REQUEST);
    if (request - seen > 1) Atomics.add(control, SPIKE_CONTROL.SKIPPED, request - seen - 1);
    seen = request;
    evaluateFrame(request);
  }
};
