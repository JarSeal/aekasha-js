import * as THREE from 'three/webgpu';
import { ComponentType, createSeededRandom, spawnImportedAsset } from 'aekasha';
import type { ECSWorld } from 'aekasha';
import { setAnimationClipSet, setAnimationGraphAsync } from 'aekasha/animation';
import {
  startEngineBrackets,
  type EngineCharacter,
  type EngineFrame,
} from './animationBenchEngine';
import {
  createToolkitScript,
  writeToolkitFacts,
  writeToolkitStartFacts,
} from './animationBenchToolkitScript';

// The animation bench's TOOLKIT path (p388 Phase 1): the toolkit's `humanoidLocomotion` graph, the
// one a game runs, on one of the three test characters (`?animBenchModel=aekasha|ual|mpfb`) with
// its library's clip sets (the locomotion set by the attach, the pistol's put on as `pistol`, as
// `animationShowcase` does), no bodies: the graph's own cost without physics. The Facts come from
// `animationBenchToolkitScript.ts` (a mix of standing, walking, jogging, aiming, breathing hard and
// hits, the same on every run), timed as the driver; the brackets are the ENGINE path's. Three's
// `skeleton.update` (in the render, once a frame per skeleton drawn) is timed per call by a wrapper
// on each instance's skeletons (`skeletonMs`: two `performance.now()` a call, about 0.1 µs, in it).
// `?animBenchShadow=true` makes the sun cast (each shadow pass skins the meshes again);
// `?animBenchSpread=crowd` places them as a third-person crowd (`getCrowdPositions`).

/** A test character: its import, its locomotion clip set and its pistol stance's set */
export type ToolkitModel = 'AEKASHA' | 'UAL' | 'MPFB';

const MODELS: Record<ToolkitModel, { importId: string; locomotion: string; pistol: string }> = {
  AEKASHA: {
    importId: 'aekashaMannequin',
    locomotion: 'humanoidLocomotion',
    pistol: 'humanoidPistol',
  },
  UAL: { importId: 'ualMannequin', locomotion: 'humanoidLocomotion', pistol: 'humanoidPistol' },
  MPFB: {
    importId: 'mpfbHuman',
    locomotion: 'humanoidLocomotionMpfb',
    pistol: 'humanoidPistolMpfb',
  },
};

const GRAPH_ID = 'humanoidLocomotion';
/** The scene JSON's material: one plain material on every model (glTF materials aren't imported) */
const MATERIAL_ID = 'animationBenchMannequin';
/** The crowd's radius around the camera's ground point (m) and its near group in front of it */
const CROWD_RADIUS = 60;
const CROWD_NEAR = 10;
const SUN_APP_ID = 'animationBenchSun';

/**
 * A crowd around a third-person camera at the origin looking down -z (`placeCrowdCamera`): the
 * first ten 3-8 m in front of it, the rest anywhere within 60 m, behind it too (seeded: the same
 * places every run), none within 2 m of the camera.
 */
export const getCrowdPositions = (count: number) => {
  const random = createSeededRandom(388);
  return Array.from({ length: count }, (_, i) => {
    if (i < CROWD_NEAR) {
      return new THREE.Vector3(-3 + (6 * i) / (CROWD_NEAR - 1), 0, -3 - 5 * random());
    }
    const radius = 2 + (CROWD_RADIUS - 2) * Math.sqrt(random());
    const angle = random() * Math.PI * 2;
    return new THREE.Vector3(Math.cos(angle) * radius, 0, Math.sin(angle) * radius);
  });
};

/** Times every call of `skeletons`' `update` into `sum[0]` (ms), and counts them in `sum[1]` */
const timeSkeletons = (skeletons: Set<THREE.Skeleton>, sum: Float64Array) => {
  for (const skeleton of skeletons) {
    const update = skeleton.update;
    skeleton.update = function timedUpdate(this: THREE.Skeleton) {
      sum[2] = performance.now();
      update.call(this);
      sum[0] += performance.now() - sum[2];
      sum[1]++;
    };
  }
};

/** Makes the sun cast over the characters' area (`size`: half its side, m). At the scene's enter:
 * the load creates its lights after the scene code. */
export const castSun = (world: ECSWorld, sunId: number | undefined, size: number) => {
  const sun = sunId === undefined ? undefined : world.getComponent(sunId, ComponentType.OBJECT3D);
  const light = sun?.value as THREE.DirectionalLight | undefined;
  if (!light?.isDirectionalLight) throw new Error(`Animation bench: no sun '${SUN_APP_ID}'.`);
  light.castShadow = true;
  light.shadow.mapSize.set(2048, 2048);
  const camera = light.shadow.camera;
  camera.left = camera.bottom = -size;
  camera.right = camera.top = size;
  camera.near = 1;
  camera.far = 200;
  camera.updateProjectionMatrix();
};

/** TOOLKIT's settings (`animationBench.ts`' URL parameters) */
export type ToolkitSettings = { model: ToolkitModel; shadow: boolean };

/**
 * Spawns the characters at `positions`, attaches the toolkit graph with the model's clip sets,
 * puts the pistol set on and the script's first Facts, wraps the skeletons' updates, and with
 * `shadow` makes the meshes cast (the sun is `castSun`'s, at the enter).
 * @returns the characters and their reach from the origin (m, at least 1), or null when the
 * scene was left meanwhile (`isCurrent`)
 */
export const spawnToolkitCharactersAsync = async (
  world: ECSWorld,
  positions: THREE.Vector3[],
  settings: ToolkitSettings,
  opts: {
    isCurrent: () => boolean;
    /** The skeleton updates' ms and count this frame, and a scratch start */
    skeletonMs: Float64Array;
  }
): Promise<{ characters: EngineCharacter[]; reach: number } | null> => {
  const model = MODELS[settings.model];
  const spawned = await Promise.all(
    positions.map((position, index) =>
      spawnImportedAsset(model.importId, {
        transform: { position: { x: position.x, y: position.y, z: position.z } },
        material: MATERIAL_ID,
        entityOpts: { appId: `animationBenchToolkit_${index}` },
      })
    )
  );
  if (!opts.isCurrent()) return null;
  const characters = spawned.map(({ animationEntityId }, index) => {
    if (animationEntityId === undefined) {
      throw new Error(`Animation bench: "${model.importId}" spawned no animated instance.`);
    }
    return { index, entityId: animationEntityId, position: positions[index] };
  });
  const attached = await Promise.all(
    characters.map(({ entityId }) =>
      setAnimationGraphAsync(entityId, GRAPH_ID, {
        clipSets: { locomotion: model.locomotion },
        world,
      })
    )
  );
  if (!opts.isCurrent()) return null;
  if (!attached.every(Boolean)) throw new Error('Animation bench: a character refused the graph.');

  const skeletons = new Set<THREE.Skeleton>();
  let reach = 1;
  for (const { entityId, index, position } of characters) {
    if (!setAnimationClipSet(entityId, 'pistol', model.pistol, { world })) {
      throw new Error(`Animation bench: the clip set "${model.pistol}" was refused.`);
    }
    writeToolkitStartFacts(entityId, index, world);
    reach = Math.max(reach, Math.abs(position.x), Math.abs(position.z));
    const root = world.getComponent(entityId, ComponentType.OBJECT3D)?.value;
    root?.traverse((object) => {
      const mesh = object as THREE.SkinnedMesh;
      if (!mesh.isSkinnedMesh) return;
      skeletons.add(mesh.skeleton);
      mesh.castShadow = settings.shadow;
    });
  }
  timeSkeletons(skeletons, opts.skeletonMs);
  return { characters, reach };
};

/**
 * Starts the script's Facts (the driver) in the brackets (`startEngineBrackets`).
 * @returns the remover of its systems
 */
export const startToolkitAnimating = (
  world: ECSWorld,
  characters: EngineCharacter[],
  frame: EngineFrame
) => {
  const script = createToolkitScript(characters.length, world);
  return startEngineBrackets(world, frame, (clock) => {
    script.time[0] = clock[0];
    for (let i = 0; i < characters.length; i++) {
      writeToolkitFacts(script, characters[i].entityId, characters[i].index);
    }
  });
};
