import type * as THREE from 'three/webgpu';
import { getGroupByAppId, spawnImportedAsset } from 'aekasha';
import type { ECSWorld } from 'aekasha';
import { type AnimGraphDef, getSceneAnimGraph, setAnimationGraphAsync } from 'aekasha/animation';
import { createDynamicCharacter } from 'aekasha/character';
import { createPhysicsEntity } from 'aekasha/physics';
import type { EngineCharacter } from './animationBenchEngine';
import { BODY_MAX_VELOCITY, createBodyRunner } from './animationBenchBodiesScript';
import {
  BENCH_MATERIAL_ID,
  finishToolkitCharacters,
  TOOLKIT_GRAPH_ID,
  TOOLKIT_MODELS,
  type ToolkitSettings,
} from './animationBenchToolkit';

// The animation bench's CHARACTERS path (p388 Phase 1): TOOLKIT's characters on bodies, as a game
// runs them. Each is a dynamic character on a ground body (the visual the model's spawned group,
// as the gym's player), the toolkit graph attached with `character`, so its fact source (the
// controller's state and motion facts) writes the locomotion Facts and the visual is mounted on
// the body; the bodies move by `animationBenchBodiesScript.ts`' intents on the step clock, and the
// toolkit script writes only the app's Facts (stance, exertion, aim, hits). The worker target is
// the page's (`AEK_debugPhysicsApiBoot`'s override, which the bench sets before the boot).

/** The characters' size and controller config: `animationShowcase`'s MPFB character's (a radius
 * under 0.375 needs the floor sensor's offset lowered, i045), its top speed the script's */
const BODY_CONFIG = {
  height: 1.8,
  radius: 0.3,
  groundDetectorOffset: 0.18,
  maxVelocity: BODY_MAX_VELOCITY,
  runningMultiplier: 1,
  jumpAmount: 2.3,
  turnToMoveDirection: true,
};

/** The characters' spacing (m): their circles (5 m across) apart */
export const BODY_SPACING = 6;

/** The feet's floor a case runs (`animationBench.ts`' `feet`) */
type BodySettings = ToolkitSettings & { feet: 'CASTS' | 'RAY' };

/**
 * The graph the characters get: the toolkit graph's id, or with `RAY` a copy whose `FOOT_IK` and
 * `LIMB_CLAMP` stand on the floor ray's plane (p402 Phase 5: the casts' cost against it). A new
 * object a load: one compile for every character.
 */
const getBodyGraph = (feet: BodySettings['feet']): string | AnimGraphDef => {
  if (feet === 'CASTS') return TOOLKIT_GRAPH_ID;
  const graph = getSceneAnimGraph(TOOLKIT_GRAPH_ID);
  if (!graph) throw new Error(`Animation bench: the scene has no graph "${TOOLKIT_GRAPH_ID}".`);
  return {
    ...graph,
    modifiers: graph.modifiers?.map((m) =>
      m.type === 'FOOT_IK' || m.type === 'LIMB_CLAMP' ? { ...m, floor: 'RAY' as const } : m
    ),
  };
};

/**
 * Makes the ground body and the characters at `positions` (their feet), attaches the toolkit graph
 * (or its `RAY` copy, `settings.feet`) to each with its character, and finishes them as TOOLKIT's (`finishToolkitCharacters`).
 * @returns the characters, the script's runners and their reach, or null when the scene was left
 * meanwhile (`isCurrent`)
 */
export const spawnBodyCharactersAsync = async (
  world: ECSWorld,
  positions: THREE.Vector3[],
  settings: BodySettings,
  opts: { isCurrent: () => boolean; skeletonMs: Float64Array }
) => {
  const model = TOOLKIT_MODELS[settings.model];
  const graph = getBodyGraph(settings.feet);
  const ground = createPhysicsEntity({
    colliders: { type: 'BOX', hx: 120, hy: 0.1, hz: 120 },
    body: { rigidType: 'FIXED', translation: { x: 0, y: -0.1, z: 0 } },
  });
  const ids = positions.map((_, index) => `animationBenchBody_${index}`);
  await Promise.all(
    positions.map((position, index) =>
      spawnImportedAsset(model.importId, {
        group: true,
        transform: { position: { x: position.x, y: BODY_CONFIG.height / 2, z: position.z } },
        material: BENCH_MATERIAL_ID,
        entityOpts: { appId: ids[index] },
      })
    )
  );
  await ground;
  if (!opts.isCurrent()) return null;
  // Called in order, so the bodies are made in this order (a create sends its body before its
  // first await)
  const created = await Promise.all(
    ids.map((id) => {
      const visual = getGroupByAppId(id);
      if (!visual) throw new Error(`Animation bench: no visual "${id}".`);
      return createDynamicCharacter({ id, visual, config: BODY_CONFIG });
    })
  );
  if (!opts.isCurrent()) return null;
  const attached = await Promise.all(
    created.map(({ character }) =>
      setAnimationGraphAsync(character.entityId, graph, {
        clipSets: { locomotion: model.locomotion },
        character,
        world,
      })
    )
  );
  if (!opts.isCurrent()) return null;
  if (!attached.every(Boolean)) throw new Error('Animation bench: a character refused the graph.');
  const characters: EngineCharacter[] = created.map(({ character }, index) => ({
    index,
    entityId: character.entityId,
    position: positions[index],
  }));
  const reach = finishToolkitCharacters(world, characters, settings, {
    hasBodies: true,
    skeletonMs: opts.skeletonMs,
  });
  const runners = ids.map((id, index) =>
    createBodyRunner(id, index, positions[index].x, positions[index].z)
  );
  return { characters, runners, reach };
};
