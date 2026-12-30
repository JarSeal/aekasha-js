import * as THREE from 'three/webgpu';
import { ComponentType, createSeededRandom, spawnImportedAsset } from 'aekasha';
import type { ECSWorld } from 'aekasha';
import {
  type AnimGraphDef,
  getSceneAnimGraph,
  setAnimationClipSet,
  setAnimationGraphAsync,
  setAnimationTarget,
} from 'aekasha/animation';
import {
  startEngineBrackets,
  type EngineCharacter,
  type EngineFrame,
} from './animationBenchEngine';
import {
  createToolkitScript,
  groupOf,
  writeToolkitFacts,
  writeToolkitStartFacts,
} from './animationBenchToolkitScript';

// The animation bench's TOOLKIT path (p388 Phase 1): the toolkit's `humanoidLocomotion` graph, the
// one a game runs, on one of the three test characters (`?animBenchModel=aekasha|ual|mpfb`) with
// its library's clip sets (the locomotion set by the attach, the pistol's put on as `pistol`, as
// `animationShowcase` does), no bodies: the graph's own cost without physics. The Facts come from
// `animationBenchToolkitScript.ts` (a mix of standing, walking, jogging, aiming, breathing hard and
// hits, the same on every run), timed as the driver; the brackets are the ENGINE path's. The
// skeletons' `update` (in the render, once a frame per skeleton drawn; the engine's skin write
// since p388 Phase 3, three's before) is timed per call by a wrapper on each instance's skeletons (`skeletonMs`: two `performance.now()` a call, about 0.1 µs, in it).
// `?animBenchShadow=true` makes the sun cast (each shadow pass skins the meshes again);
// `?animBenchSpread=crowd` places them as a third-person crowd (`getCrowdPositions`).
// `?animBenchIk=true` (p403 Phase 3) runs the graph's `AIM_IK` and `LOOK_AT` too: the aimers'
// `barrel` the pistol's muzzle at `weaponR` (no pistol is drawn: the socket stands in for it),
// their `aim` and everyone's `lookAt` written by the script each frame.
// `?animBenchHands=off|set` (p404 Phase 7, TOOLKIT and CHARACTERS): `off` a copy of the graph
// without its `HAND_IK`s, `set` the pistol's hand targets (`holster` at `holsterR`, `supportGrip`
// the Armed character example's two-hand grip on `weaponR`: no pistol is drawn, the socket stands
// in for it); left out, the graph as it is with no hand target set.

/** A test character: its import, its locomotion clip set and its pistol stance's set */
export type ToolkitModel = 'AEKASHA' | 'UAL' | 'MPFB';

/** Each model's import and clip sets */
export const TOOLKIT_MODELS: Record<
  ToolkitModel,
  { importId: string; locomotion: string; pistol: string }
> = {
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

/** The toolkit's graph, by id (the scene JSON lists it) */
export const TOOLKIT_GRAPH_ID = 'humanoidLocomotion';
/** The scene JSON's material: one plain material on every model (glTF materials aren't imported) */
export const BENCH_MATERIAL_ID = 'animationBenchMannequin';
/** The crowd's radius around the camera's ground point (m) and its near group in front of it */
const CROWD_RADIUS = 60;
const CROWD_NEAR = 10;
const SUN_APP_ID = 'animationBenchSun';

/**
 * A crowd around a third-person camera at the origin looking down -z (`placeCrowdCamera`): the
 * first ten in front of it, the rest anywhere within 60 m, behind it too (seeded: the same places
 * every run), none within 2 m of the camera. Without `minGap` the ten stand 3-8 m ahead in a row;
 * with it (the CHARACTERS path's bodies walk circles) the ten are anywhere 3-14 m ahead, and no
 * two within `minGap` (a place is drawn again up to 50 times).
 */
export const getCrowdPositions = (count: number, minGap = 0) => {
  const random = createSeededRandom(388);
  const places: THREE.Vector3[] = [];
  const draw = (i: number) => {
    if (i < CROWD_NEAR) {
      if (!minGap) return new THREE.Vector3(-3 + (6 * i) / (CROWD_NEAR - 1), 0, -3 - 5 * random());
      return new THREE.Vector3(-8 + 16 * random(), 0, -3 - 11 * random());
    }
    const radius = 2 + (CROWD_RADIUS - 2) * Math.sqrt(random());
    const angle = random() * Math.PI * 2;
    return new THREE.Vector3(Math.cos(angle) * radius, 0, Math.sin(angle) * radius);
  };
  for (let i = 0; i < count; i++) {
    let place = draw(i);
    for (let tries = 0; minGap && tries < 50; tries++) {
      if (places.every((other) => other.distanceTo(place) >= minGap)) break;
      place = draw(i);
    }
    places.push(place);
  }
  return places;
};

/** Times every call of `skeletons`' `update` into `sum[0]` (ms), and counts them in `sum[1]` */
export const timeSkeletons = (skeletons: Set<THREE.Skeleton>, sum: Float64Array) => {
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

/** The sun's shadow: its map's side (px) and the most its area reaches from the origin (m), about
 * what a game's sun covers around its player (p388 Phase 1 section 3: a 2048² map over the whole
 * 60 m crowd cost 21 ms of GPU alone, whatever the characters) */
const SUN_SHADOW_MAP = 1024;
const SUN_SHADOW_REACH = 30;

/** Makes the sun cast over the characters' area (`size`: half its side, m, at most
 * `SUN_SHADOW_REACH`: a crowd's far ones cast none). At the scene's enter: the load creates its
 * lights after the scene code. */
export const castSun = (world: ECSWorld, sunId: number | undefined, reach: number) => {
  const sun = sunId === undefined ? undefined : world.getComponent(sunId, ComponentType.OBJECT3D);
  const light = sun?.value as THREE.DirectionalLight | undefined;
  if (!light?.isDirectionalLight) throw new Error(`Animation bench: no sun '${SUN_APP_ID}'.`);
  const size = Math.min(reach, SUN_SHADOW_REACH);
  light.castShadow = true;
  light.shadow.mapSize.set(SUN_SHADOW_MAP, SUN_SHADOW_MAP);
  const camera = light.shadow.camera;
  camera.left = camera.bottom = -size;
  camera.right = camera.top = size;
  camera.near = 1;
  camera.far = 200;
  camera.updateProjectionMatrix();
};

/** The toolkit graph's hands a case runs (`animationBench.ts`' `hands`) */
export type ToolkitHands = 'OFF' | 'ON' | 'SET';

/** TOOLKIT's settings (`animationBench.ts`' URL parameters; `ik` TOOLKIT's alone) */
export type ToolkitSettings = {
  model: ToolkitModel;
  shadow: boolean;
  ik?: boolean;
  hands?: ToolkitHands;
};

/**
 * The graph the characters get: the toolkit graph's id, or a copy of it: with `feet` `RAY` its
 * `FOOT_IK` and `LIMB_CLAMP` on the floor ray's plane (p402 Phase 5: the casts' cost against it),
 * with `hands` `OFF` without its `HAND_IK`s (p404 Phase 7). A new object a load: one compile for
 * every character.
 */
export const getToolkitGraph = (opts: {
  feet?: 'CASTS' | 'RAY';
  hands?: ToolkitHands;
}): string | AnimGraphDef => {
  const isRay = opts.feet === 'RAY';
  const isHandless = opts.hands === 'OFF';
  if (!isRay && !isHandless) return TOOLKIT_GRAPH_ID;
  const graph = getSceneAnimGraph(TOOLKIT_GRAPH_ID);
  if (!graph) throw new Error(`Animation bench: the scene has no graph "${TOOLKIT_GRAPH_ID}".`);
  return {
    ...graph,
    modifiers: graph.modifiers
      ?.filter((m) => !isHandless || m.type !== 'HAND_IK')
      .map((m) =>
        isRay && (m.type === 'FOOT_IK' || m.type === 'LIMB_CLAMP')
          ? { ...m, floor: 'RAY' as const }
          : m
      ),
  };
};

/** The pistol's two-hand grip in `weaponR`'s space (the Armed character example's
 * `GUNS.pistol.hold`: metres and degrees), the left hand's `supportGrip` with `hands` `SET` */
const PISTOL_SUPPORT_GRIP = {
  socket: 'weaponR',
  offset: {
    position: { x: 0.0174, y: -0.0519, z: -0.0444 },
    rotation: { x: -3.4, y: -32.1, z: -50.2 },
  },
} as const;

/** The pistol's muzzle in `weaponR`'s space (the Armed character example's), the aimers' `barrel`
 * with `ik` */
const PISTOL_BARREL = {
  socket: 'weaponR',
  offset: { position: { x: 0, y: 0.064, z: 0.181 } },
} as const;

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
  const model = TOOLKIT_MODELS[settings.model];
  const graph = getToolkitGraph({ hands: settings.hands });
  const spawned = await Promise.all(
    positions.map((position, index) =>
      spawnImportedAsset(model.importId, {
        transform: { position: { x: position.x, y: position.y, z: position.z } },
        material: BENCH_MATERIAL_ID,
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
      setAnimationGraphAsync(entityId, graph, {
        clipSets: { locomotion: model.locomotion },
        world,
      })
    )
  );
  if (!opts.isCurrent()) return null;
  if (!attached.every(Boolean)) throw new Error('Animation bench: a character refused the graph.');
  const reach = finishToolkitCharacters(world, characters, settings, {
    hasBodies: false,
    skeletonMs: opts.skeletonMs,
  });
  return { characters, reach };
};

/**
 * Finishes characters on the toolkit graph (TOOLKIT's and CHARACTERS'): the pistol's set put on,
 * the script's first Facts (the locomotion ones only without bodies), their meshes casting with
 * `shadow`, their skeletons' updates timed into `skeletonMs`.
 * @returns their reach from the origin (m, at least 1)
 */
export const finishToolkitCharacters = (
  world: ECSWorld,
  characters: EngineCharacter[],
  settings: ToolkitSettings,
  opts: { hasBodies: boolean; skeletonMs: Float64Array }
) => {
  const model = TOOLKIT_MODELS[settings.model];
  const skeletons = new Set<THREE.Skeleton>();
  let reach = 1;
  for (const { entityId, index, position } of characters) {
    if (!setAnimationClipSet(entityId, 'pistol', model.pistol, { world })) {
      throw new Error(`Animation bench: the clip set "${model.pistol}" was refused.`);
    }
    writeToolkitStartFacts(entityId, index, world, opts.hasBodies);
    const group = groupOf(index);
    if (settings.ik && (group === 'AIM' || group === 'AIM_WALK')) {
      setAnimationTarget(entityId, 'barrel', PISTOL_BARREL, world);
    }
    if (settings.hands === 'SET') {
      setAnimationTarget(entityId, 'holster', { socket: 'holsterR' }, world);
      setAnimationTarget(entityId, 'supportGrip', PISTOL_SUPPORT_GRIP, world);
    }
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
  return reach;
};

/**
 * Starts the script's Facts (the driver; with bodies the app's only) in the brackets
 * (`startEngineBrackets`), and with `isIk` the IK targets from each character's spawn place
 * (TOOLKIT's characters don't move).
 * @returns the remover of its systems
 */
export const startToolkitAnimating = (
  world: ECSWorld,
  characters: EngineCharacter[],
  frame: EngineFrame,
  hasBodies: boolean,
  isIk = false
) => {
  const script = createToolkitScript(characters.length, world, hasBodies, isIk);
  return startEngineBrackets(world, frame, (clock) => {
    script.time[0] = clock[0];
    for (let i = 0; i < characters.length; i++) {
      const character = characters[i];
      writeToolkitFacts(script, character.entityId, character.index, character.position);
    }
  });
};
