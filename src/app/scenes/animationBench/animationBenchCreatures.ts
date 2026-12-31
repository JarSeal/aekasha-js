import type * as THREE from 'three/webgpu';
import { ComponentType, spawnImportedAsset } from 'aekasha';
import type { ECSWorld } from 'aekasha';
import {
  type AnimGraphDef,
  getSceneAnimGraph,
  requestAnimationAction,
  setAnimationFact,
  setAnimationGraphAsync,
} from 'aekasha/animation';
import {
  startEngineBrackets,
  type EngineCharacter,
  type EngineFrame,
} from './animationBenchEngine';
import { BENCH_MATERIAL_ID, timeSkeletons } from './animationBenchToolkit';

// The animation bench's CREATURES path (p405 Phase 3): the toolkit's tentacle graph
// (`tentacle.animGraph.json`: its idle and strike, a SPRING_CHAIN over its twelve bones, a FABRIK
// reach over it at weight 0 while `reaching` is off) on N tentacles, no bodies: the spring's cost
// a chain. `?animBenchSprings=off` runs a copy of the graph without its SPRING_CHAIN, so the two
// cases' difference is the spring's. The driver: each tentacle strikes every 4 s, staggered by its
// index (a third of a second apart, so some are always mid-lash), and a third of them lean in a
// gusting wind (`windX`); the same on every run (the test bridge's fixed frames). Its skeletons'
// updates are timed as TOOLKIT's.

/** The tentacle's import and the toolkit's graph and set, by id (the scene JSON lists them) */
const IMPORT_ID = 'tentacle';
const GRAPH_ID = 'tentacle';
const SET_ID = 'tentacle';
/** Each tentacle's strikes: every `every` s, the first at `index × stagger` s (mod `every`) */
const STRIKES = { every: 4, stagger: 1 / 3 };
/** The wind on every `WIND_SHARE`th tentacle: `base` m/s² with a gust of up to `gust` more every
 * `period` s (the showcase's creature row's) */
const WIND = { base: 4, gust: 14, period: 3 };
const WIND_SHARE = 3;

/** The tentacle graph, or a copy of it without its SPRING_CHAIN (`springs` false). A new object a
 * load: one compile for every tentacle. */
const getCreatureGraph = (springs: boolean): string | AnimGraphDef => {
  if (springs) return GRAPH_ID;
  const graph = getSceneAnimGraph(GRAPH_ID);
  if (!graph) throw new Error(`Animation bench: the scene has no graph "${GRAPH_ID}".`);
  return { ...graph, modifiers: graph.modifiers?.filter((m) => m.type !== 'SPRING_CHAIN') };
};

/**
 * CREATURES: spawns the tentacles at `positions` on the tentacle graph (or its copy without the
 * spring) and wraps their skeletons' updates.
 * @returns the tentacles and their reach from the origin (m, at least 1), or null when the scene
 * was left meanwhile (`isCurrent`)
 */
export const spawnCreaturesAsync = async (
  world: ECSWorld,
  positions: THREE.Vector3[],
  opts: {
    springs: boolean;
    isCurrent: () => boolean;
    /** The skeleton updates' ms and count this frame, and a scratch start */
    skeletonMs: Float64Array;
  }
): Promise<{ characters: EngineCharacter[]; reach: number } | null> => {
  const graph = getCreatureGraph(opts.springs);
  const spawned = await Promise.all(
    positions.map((position, index) =>
      spawnImportedAsset(IMPORT_ID, {
        transform: { position: { x: position.x, y: position.y, z: position.z } },
        material: BENCH_MATERIAL_ID,
        entityOpts: { appId: `animationBenchCreature_${index}` },
      })
    )
  );
  if (!opts.isCurrent()) return null;
  const characters = spawned.map(({ animationEntityId }, index) => {
    if (animationEntityId === undefined) {
      throw new Error(`Animation bench: "${IMPORT_ID}" spawned no animated instance.`);
    }
    return { index, entityId: animationEntityId, position: positions[index] };
  });
  const attached = await Promise.all(
    characters.map(({ entityId }) =>
      setAnimationGraphAsync(entityId, graph, { clipSets: { tentacle: SET_ID }, world })
    )
  );
  if (!opts.isCurrent()) return null;
  if (!attached.every(Boolean)) throw new Error('Animation bench: a tentacle refused its graph.');
  const skeletons = new Set<THREE.Skeleton>();
  let reach = 1;
  for (const { entityId, position } of characters) {
    reach = Math.max(reach, Math.abs(position.x), Math.abs(position.z));
    world.getComponent(entityId, ComponentType.OBJECT3D)?.value.traverse((object) => {
      const mesh = object as THREE.SkinnedMesh;
      if (mesh.isSkinnedMesh) skeletons.add(mesh.skeleton);
    });
  }
  timeSkeletons(skeletons, opts.skeletonMs);
  return { characters, reach };
};

/**
 * Starts the driver (the strikes and the wind) in the brackets (`startEngineBrackets`).
 * @returns the remover of its systems
 */
export const startCreaturesAnimating = (
  world: ECSWorld,
  characters: EngineCharacter[],
  frame: EngineFrame
) => {
  // Each tentacle's next strike (s), its first by its index
  const nextStrike = new Float64Array(characters.length);
  for (let i = 0; i < characters.length; i++) {
    nextStrike[i] = (characters[i].index * STRIKES.stagger) % STRIKES.every;
  }
  // Made once: an options object a request would allocate in the driver
  const actionOpts = { world };
  return startEngineBrackets(world, frame, (clock) => {
    const time = clock[0];
    const s = Math.sin((Math.PI * time) / WIND.period);
    const wind = WIND.base + WIND.gust * s * s * s * s;
    for (let i = 0; i < characters.length; i++) {
      const { entityId, index } = characters[i];
      if (time >= nextStrike[i]) {
        nextStrike[i] += STRIKES.every;
        requestAnimationAction(entityId, 'strike', actionOpts);
      }
      if (index % WIND_SHARE === 0) setAnimationFact(entityId, 'windX', wind, world);
    }
  });
};
