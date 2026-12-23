import type * as THREE from 'three/webgpu';
import { ComponentType, ECSSystemStage, getGeneratedAppData, spawnImportedAsset } from 'aekasha';
import type { ECSWorld } from 'aekasha';
import { setAnimationMount } from 'aekasha/animation';
import SpikeWorker from './animationBenchSpikeWorker?worker';
import {
  startEngineBrackets,
  type EngineCharacter,
  type EngineFrame,
} from './animationBenchEngine';
import {
  createSpikeBuffers,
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
  BENCH_MATERIAL_ID,
  TOOLKIT_GRAPH_ID,
  TOOLKIT_MODELS,
  timeSkeletons,
  type ToolkitSettings,
} from './animationBenchToolkit';
import { createToolkitScript, writeToolkitFactValues } from './animationBenchToolkitScript';

// The animation bench's WORKER_SPIKE path (p388 Phase 6, D14): the TOOLKIT path's characters with
// their evaluation in a module worker (`animationBenchSpikeWorker.ts`), the main thread's cost
// measured against evaluating there. Spike code: a bench path, never shipped.
//
// The main thread spawns the same characters (the import's skinned meshes, drawn and skinned as
// on TOOLKIT) but attaches no graph: to the engine they're idle clip player instances, each with a
// presentation at the root's origin (the graph's drift is copied into it). Each frame:
// - the driver (TOOLKIT's slot, timed: `driveMs`) writes the script's Facts as values into the
//   shared memory (`writeToolkitFactValues`) and the clock, counts the request up and notifies
//   the worker;
// - the read-back, right after it and before the engine's animation system, takes the triple
//   buffer's newest poses when the worker has published since (else nothing: the poses held), and
//   copies each character's `worldMatrices` and presentation into its instance, counting
//   `matricesVersion` up (the skeletons then write their skins at the draw, as after an
//   evaluation) and marking a changed presentation dirty (the engine's system writes it next).
//   Timed apart: `matricesMs`;
// - the engine's animation system, in TOOLKIT's brackets (`animMs`): its idle loop, now nothing
//   to evaluate.
// So the poses shown are the worker's answer to the frame before (its latency, a frame when it
// keeps up). `spikeFigures` gives the probe the worker's time for the poses read, the latency, and
// whether new poses came and the requests the worker skipped this frame.
//
// The worker evaluates every character every frame: no animation LOD (its significance would be
// the main thread's to measure and post).

/** `spikeFigures`' slots */
export const SPIKE_FIGURE = {
  /** The read-back's time this frame, ms */
  COPY_MS: 0,
  /** The worker's frame and its animation system for the poses read, ms */
  WORKER_MS: 1,
  WORKER_ANIM_MS: 2,
  /** This frame's request less the one the poses read answer */
  LATENCY: 3,
  /** 1 when the worker published since the last frame, else 0 (the poses held) */
  FRESH: 4,
  /** The requests the worker skipped since the last frame */
  SKIPPED: 5,
  LENGTH: 6,
} as const;

/** The read-back's order in `APP_RENDER_SYNC`: after the driver's (-0.3), before the engine's
 * brackets (-0.35) and its animation system (-0.4): a presentation copied is written there */
const COPY_ORDER = -0.32;
/** After the brackets' end (-0.45), which zeroes `matricesMs` */
const FIGURES_ORDER = -0.46;
const SYSTEM_ID = 'animationBench:spike';
/** How long the worker may take to load the GLBs and build its instances (ms) */
const READY_TIMEOUT_MS = 120_000;

/** What the read-back writes into an instance (`AnimationData`'s fields; `matricesVersion` and
 * `presentation` are the engine's internal ones) */
type SpikeInstance = {
  worldMatrices: Float32Array;
  matricesVersion: number;
  presentation?: { values: Float64Array; dirty: boolean } | null;
};

type GatheredTables = {
  animGraphs?: Record<string, unknown>;
  clipSets?: Record<string, unknown>;
  rigs?: Record<string, { importedAsset: string; roles?: unknown }>;
  importedAssets?: Record<string, { __url?: string } | undefined>;
};

/** The worker's start: the model's and its clip sets' imports' URLs, the gathered graph, sets and
 * roles (the scene's data lists them) */
const createInit = (settings: ToolkitSettings, count: number, boneCount: number): SpikeInit => {
  const model = TOOLKIT_MODELS[settings.model];
  const tables = getGeneratedAppData() as GatheredTables;
  const locomotion = tables.clipSets?.[model.locomotion];
  const pistol = tables.clipSets?.[model.pistol];
  const graph = tables.animGraphs?.[TOOLKIT_GRAPH_ID];
  const rig = Object.values(tables.rigs ?? {}).find((r) => r.importedAsset === model.importId);
  if (!locomotion || !pistol || !graph || !rig?.roles) {
    throw new Error("Animation bench: the spike's graph, clip sets or rig aren't in the data.");
  }
  const importIds = new Set([model.importId]);
  JSON.stringify([locomotion, pistol], (key, value: unknown) => {
    if (key === 'importId' && typeof value === 'string') importIds.add(value);
    return value;
  });
  const importUrls: Record<string, string> = {};
  for (const id of importIds) {
    const url = tables.importedAssets?.[id]?.__url;
    if (!url) throw new Error(`Animation bench: no output URL for the import "${id}".`);
    importUrls[id] = new URL(url, window.location.href).href;
  }
  return {
    buffers: createSpikeBuffers(count, boneCount),
    count,
    importUrls,
    importId: model.importId,
    graph,
    locomotion,
    pistol,
    roles: rig.roles,
  };
};

/** Starts the worker and waits for its instances (rejects with its failure) */
const startWorkerAsync = (init: SpikeInit) =>
  new Promise<Worker>((resolve, reject) => {
    const worker = new SpikeWorker({ name: 'animationBenchSpike' });
    const timeout = window.setTimeout(() => {
      worker.terminate();
      reject(
        new Error(`Animation bench: the spike's worker wasn't ready in ${READY_TIMEOUT_MS} ms.`)
      );
    }, READY_TIMEOUT_MS);
    worker.onerror = (event) => {
      window.clearTimeout(timeout);
      worker.terminate();
      reject(new Error(`Animation bench: the spike's worker failed: ${event.message}`));
    };
    worker.onmessage = (event: MessageEvent<SpikeMessage>) => {
      window.clearTimeout(timeout);
      if (event.data.status === 'READY') resolve(worker);
      else {
        worker.terminate();
        reject(new Error(`Animation bench: the spike's worker failed: ${event.data.error}`));
      }
    };
    worker.postMessage(init);
  });

/**
 * Spawns the characters at `positions` (TOOLKIT's, no graph), starts the worker on the same
 * characters, and with `shadow` makes the meshes cast; times their skeletons' updates into
 * `skeletonMs`.
 * @returns the characters, their reach from the origin (m, at least 1) and the worker with its
 * buffers, or null when the scene was left meanwhile (`isCurrent`; the worker then stopped)
 */
export const spawnSpikeCharactersAsync = async (
  world: ECSWorld,
  positions: THREE.Vector3[],
  settings: ToolkitSettings,
  opts: { isCurrent: () => boolean; skeletonMs: Float64Array }
) => {
  const model = TOOLKIT_MODELS[settings.model];
  const spawned = await Promise.all(
    positions.map((position, index) =>
      spawnImportedAsset(model.importId, {
        transform: { position: { x: position.x, y: position.y, z: position.z } },
        material: BENCH_MATERIAL_ID,
        entityOpts: { appId: `animationBenchSpike_${index}` },
      })
    )
  );
  if (!opts.isCurrent()) return null;
  const skeletons = new Set<THREE.Skeleton>();
  let reach = 1;
  const characters: EngineCharacter[] = spawned.map(({ animationEntityId }, index) => {
    if (animationEntityId === undefined) {
      throw new Error(`Animation bench: "${model.importId}" spawned no animated instance.`);
    }
    // A presentation at the root's origin, for the worker's drift
    setAnimationMount(animationEntityId, null, world);
    const position = positions[index];
    reach = Math.max(reach, Math.abs(position.x), Math.abs(position.z));
    const root = world.getComponent(animationEntityId, ComponentType.OBJECT3D)?.value;
    root?.traverse((object) => {
      const mesh = object as THREE.SkinnedMesh;
      if (!mesh.isSkinnedMesh) return;
      skeletons.add(mesh.skeleton);
      mesh.castShadow = settings.shadow;
    });
    return { index, entityId: animationEntityId, position };
  });
  timeSkeletons(skeletons, opts.skeletonMs);
  const instances = characters.map(
    ({ entityId }) => world.getComponent(entityId, ComponentType.ANIMATION) as SpikeInstance
  );
  const boneCount = instances[0].worldMatrices.length / 16;
  const init = createInit(settings, characters.length, boneCount);
  const worker = await startWorkerAsync(init);
  if (!opts.isCurrent()) {
    worker.terminate();
    return null;
  }
  return { characters, reach, worker, init, instances };
};

/**
 * Starts the spike's frame: the driver posting the Facts (in TOOLKIT's brackets,
 * `startEngineBrackets`), the read-back into the instances, and the figures (`figures`,
 * `SPIKE_FIGURE`) and `frame.matricesMs` (the read-back).
 * @returns the remover of its systems, which also stops the worker
 */
export const startSpikeAnimating = (
  world: ECSWorld,
  spike: NonNullable<Awaited<ReturnType<typeof spawnSpikeCharactersAsync>>>,
  frame: EngineFrame,
  figures: Float64Array
) => {
  const { characters, worker, init, instances } = spike;
  const { count } = init;
  const control = new Int32Array(init.buffers.control);
  const clock = new Float64Array(init.buffers.clock);
  const facts = new Float64Array(init.buffers.facts);
  const slots = new Float64Array(init.buffers.slots);
  const poses = new Float32Array(init.buffers.poses);
  const matrixFloats = instances[0].worldMatrices.length;
  const slotFloats = getSpikeSlotFloats(count);
  const script = createToolkitScript(count, world, false);
  /** Each slot's view of each character's matrices, made once (a view a frame allocates) */
  const poseViews = Array.from({ length: 3 }, (_, slot) =>
    Array.from({ length: count }, (__, i) => {
      const from = (slot * count + i) * matrixFloats;
      return poses.subarray(from, from + matrixFloats);
    })
  );
  /** The triple buffer's front slot: the main thread's (the worker starts on 0, the middle on 1) */
  let front = 2;
  let skipped = 0;

  const removeBrackets = startEngineBrackets(world, frame, (time) => {
    script.time[0] = time[0];
    for (let i = 0; i < count; i++) {
      writeToolkitFactValues(script, characters[i].index, facts, i * SPIKE_FACT.LENGTH);
    }
    clock[0] = time[0];
    Atomics.add(control, SPIKE_CONTROL.REQUEST, 1);
    Atomics.notify(control, SPIKE_CONTROL.REQUEST);
  });

  const readBack = () => {
    const start = performance.now();
    const isFresh = (Atomics.load(control, SPIKE_CONTROL.STATE) & SPIKE_FRESH) !== 0;
    if (isFresh) {
      front = Atomics.exchange(control, SPIKE_CONTROL.STATE, front) & SPIKE_SLOT_MASK;
      const slotBase = front * slotFloats;
      for (let i = 0; i < count; i++) {
        const instance = instances[i];
        instance.worldMatrices.set(poseViews[front][i]);
        instance.matricesVersion++;
        const presentation = instance.presentation;
        if (!presentation) continue;
        const values = presentation.values;
        const at = slotBase + SPIKE_SLOT.LENGTH + i * SPIKE_PRESENTATION_FLOATS;
        for (let v = 0; v < SPIKE_PRESENTATION_FLOATS; v++) {
          if (values[v] === slots[at + v]) continue;
          values[v] = slots[at + v];
          presentation.dirty = true;
        }
      }
    }
    const slotBase = front * slotFloats;
    const answered = slots[slotBase + SPIKE_SLOT.REQUEST];
    figures[SPIKE_FIGURE.WORKER_MS] = slots[slotBase + SPIKE_SLOT.WORKER_MS];
    figures[SPIKE_FIGURE.WORKER_ANIM_MS] = slots[slotBase + SPIKE_SLOT.WORKER_ANIM_MS];
    figures[SPIKE_FIGURE.LATENCY] =
      answered < 0 ? 0 : Atomics.load(control, SPIKE_CONTROL.REQUEST) - answered;
    figures[SPIKE_FIGURE.FRESH] = isFresh ? 1 : 0;
    const allSkipped = Atomics.load(control, SPIKE_CONTROL.SKIPPED);
    figures[SPIKE_FIGURE.SKIPPED] = allSkipped - skipped;
    skipped = allSkipped;
    figures[SPIKE_FIGURE.COPY_MS] = performance.now() - start;
  };
  world.addSystem(ECSSystemStage.APP_RENDER_SYNC, `${SYSTEM_ID}:readBack`, readBack, COPY_ORDER);
  world.addSystem(
    ECSSystemStage.APP_RENDER_SYNC,
    `${SYSTEM_ID}:figures`,
    () => (frame.matricesMs = figures[SPIKE_FIGURE.COPY_MS]),
    FIGURES_ORDER
  );
  return () => {
    removeBrackets();
    world.removeSystem(`${SYSTEM_ID}:readBack`);
    world.removeSystem(`${SYSTEM_ID}:figures`);
    worker.terminate();
    figures.fill(0);
  };
};
