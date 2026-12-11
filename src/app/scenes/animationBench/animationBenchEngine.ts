import * as THREE from 'three/webgpu';
import { ECSSystemStage, spawnImportedAsset } from 'aekasha';
import type { ECSWorld } from 'aekasha';
import {
  getBoneIndex,
  getBoneWorldMatrix,
  pauseAnimation,
  playClip,
  resumeAnimation,
  setClipTime,
  setClipWeight,
  type AnimationClipRef,
} from 'aekasha/animation';
import type { BenchCheckPose, BenchData } from './animationBenchCharacters';
import {
  BENCH_CLIP_NAMES,
  computeBenchWeights,
  createBenchWeights,
  getBenchClipTime,
  type BenchWorkload,
} from './animationBenchWorkload';

// The animation bench's ENGINE path (p382 Phase 5): the engine's own evaluator. The characters are
// spawned through the import (`spawnImportedAsset`: entities, real SkinnedMeshes culled by their
// spheres), each playing the workload's 18 clips from its offset at weight 0; a system before the
// animation's writes the frame's weights (`setClipWeight`, timed apart: `driveMs`), and two
// systems bracket the engine's animation system (`animMs`: the evaluator with its bone writes;
// the roots' world matrices are the render traversal's, so `matricesMs` is 0).
//
// The layer: the clip player has no per-bone weights (the animation graph's layers have, p384), so
// `Pistol_Idle_Loop` plays whole at its weight, a few more tracks than the other paths' filtered
// clip and a pose the mixer's doesn't match: the pose check's workload part is n/a on FULL.
//
// The GRAPH path (`animationBenchGraph.ts`) spawns the same characters (no clips started) and
// times the engine's system with the same brackets, its driver the Facts.

const CHARACTER_ID = 'ualMannequin';
const LIBRARY_ID = 'ualHumanoid';
/** The scene JSON's material: the GLB's own body colour (glTF materials are never imported) */
const MATERIAL_ID = 'animationBenchMannequin';
const PREFIX = 'animationBench:engine';

/** `APP_RENDER_SYNC` orders around the engine's animation system (-0.4; higher runs earlier) */
const ORDER = { DRIVE: -0.3, START: -0.35, END: -0.45 };

/** The clips as the player names them, `BENCH_CLIP_NAMES`' order */
const CLIP_REFS: readonly AnimationClipRef[] = BENCH_CLIP_NAMES.map((name) => ({
  importId: LIBRARY_ID,
  name,
}));

/** An ENGINE character: its animated instance and where it stands */
export type EngineCharacter = { index: number; entityId: number; position: THREE.Vector3 };

/** A character's clips' shared offset (`computeBenchWeights`' per instance) */
const getTimeOffset = (index: number) => {
  const weights = createBenchWeights();
  computeBenchWeights('SINGLE', index, weights);
  return weights.timeOffset;
};

/**
 * Spawns the characters at `positions` and, with `playsClips`, starts their clips at weight 0
 * from their offsets.
 * @returns the characters, or null when the scene was left meanwhile (`isCurrent`)
 */
export const spawnEngineCharactersAsync = async (
  positions: THREE.Vector3[],
  opts: { isCurrent: () => boolean; playsClips: boolean }
): Promise<EngineCharacter[] | null> => {
  const spawned = await Promise.all(
    positions.map((position, index) =>
      spawnImportedAsset(CHARACTER_ID, {
        transform: { position: { x: position.x, y: position.y, z: position.z } },
        material: MATERIAL_ID,
        entityOpts: { appId: `animationBenchEngine_${index}` },
      })
    )
  );
  if (!opts.isCurrent()) return null;
  return spawned.map(({ animationEntityId }, index) => {
    if (animationEntityId === undefined) {
      throw new Error(`Animation bench: "${CHARACTER_ID}" spawned no animated instance.`);
    }
    if (opts.playsClips) {
      const from = getTimeOffset(index);
      for (const clip of CLIP_REFS) playClip(animationEntityId, clip, { weight: 0, from });
    }
    return { index, entityId: animationEntityId, position: positions[index] };
  });
};

/** The bench's frame figures the engine's paths write */
export type EngineFrame = { animMs: number; matricesMs: number; driveMs: number };

/**
 * Starts a driver before the engine's animation system (timed: `frame.driveMs`; it reads the
 * clock, seconds, from `clock[0]`) and the brackets around that system (`frame.animMs`).
 * @returns the remover of its systems
 */
export const startEngineBrackets = (
  world: ECSWorld,
  frame: EngineFrame,
  drive: (clock: Float64Array) => void
) => {
  // Doubles in the fields from the start (V8 keeps a field's double in place once it's one)
  const marks = { start: 0.5 };
  const clock = new Float64Array(1);
  const systems: [string, (w: ECSWorld, dt: number) => void, number][] = [
    [
      'drive',
      (_world, dt) => {
        const start = performance.now();
        clock[0] += dt;
        drive(clock);
        frame.driveMs = performance.now() - start;
      },
      ORDER.DRIVE,
    ],
    ['start', () => (marks.start = performance.now()), ORDER.START],
    [
      'end',
      () => {
        frame.animMs = performance.now() - marks.start;
        frame.matricesMs = 0;
      },
      ORDER.END,
    ],
  ];
  for (const [id, fn, order] of systems) {
    world.addSystem(ECSSystemStage.APP_RENDER_SYNC, `${PREFIX}:${id}`, fn, order);
  }
  return () => {
    for (const [id] of systems) world.removeSystem(`${PREFIX}:${id}`);
  };
};

/**
 * Starts the frame's weights (`setClipWeight`, the clip player's driver) in the brackets
 * (`startEngineBrackets`).
 * @returns the remover of its systems
 */
export const startEngineAnimating = (
  world: ECSWorld,
  characters: EngineCharacter[],
  workload: BenchWorkload,
  frame: EngineFrame
) => {
  const weights = createBenchWeights();
  return startEngineBrackets(world, frame, (clock) => {
    weights.time = clock[0];
    for (let i = 0; i < characters.length; i++) {
      const { index, entityId } = characters[i];
      computeBenchWeights(workload, index, weights);
      for (let c = 0; c < CLIP_REFS.length; c++) {
        setClipWeight(entityId, CLIP_REFS[c], weights.weights[c], world);
      }
    }
  });
};

/** ENGINE's part of the pose check (metres): `exact` from the mixer's bones, `workload` from
 * EVAL's (null on FULL) */
export type EnginePoseGap = { exact: number; workload: number | null };

/**
 * ENGINE's part of the pose check, a pose a frame on one character (paused meanwhile): before
 * the animation, its clips' times and weights set to the pose's; after it, its bones' world
 * positions (less its root's) against the kept poses' (`checkBenchPoses`). Then its clips are
 * back at their offsets at weight 0, playing. Run it before `startEngineAnimating`.
 * @returns the gaps, after `poses.length` frames; never settles when the scene is left meanwhile
 * (`onExit` removes its systems)
 */
export const checkEnginePosesAsync = (
  world: ECSWorld,
  data: BenchData,
  character: EngineCharacter,
  poses: BenchCheckPose[],
  workload: BenchWorkload,
  onExit: (fn: () => void) => void
) =>
  new Promise<EnginePoseGap>((resolve) => {
    const { entityId, position: origin } = character;
    const bones = Int16Array.from(data.boneNames, (name) => getBoneIndex(entityId, name, world));
    const missing = data.boneNames.filter((_, b) => bones[b] < 0);
    if (missing.length) {
      throw new Error(`Animation bench: the engine's rig lacks ${missing.join(', ')}.`);
    }
    const durations = data.spikeClips.map((clip) => clip.duration);
    const gap: EnginePoseGap = { exact: 0, workload: workload === 'FULL' ? null : 0 };
    const matrix = new THREE.Matrix4();
    const position = new THREE.Vector3();
    const reference = new THREE.Vector3();
    let at = 0;
    /** Whether this frame's pose was set (a read waits for its own frame's set) */
    let isSet = false;
    const ids = [`${PREFIX}:checkSet`, `${PREFIX}:checkRead`];
    const remove = () => ids.forEach((id) => world.removeSystem(id));
    onExit(remove);
    pauseAnimation(entityId, world);

    world.addSystem(
      ECSSystemStage.APP_RENDER_SYNC,
      ids[0],
      () => {
        const pose = poses[at];
        for (let c = 0; c < CLIP_REFS.length; c++) {
          const time = getBenchClipTime(durations[c], pose.time, pose.timeOffset);
          setClipTime(entityId, CLIP_REFS[c], time, world);
          setClipWeight(entityId, CLIP_REFS[c], pose.weights[c], world);
        }
        isSet = true;
      },
      ORDER.DRIVE
    );
    world.addSystem(
      ECSSystemStage.APP_RENDER_SYNC,
      ids[1],
      () => {
        if (!isSet) return;
        isSet = false;
        const pose = poses[at];
        const isExact = pose.part === 'exact';
        if (isExact || gap.workload !== null) {
          const expected = isExact ? pose.mixer : pose.spike;
          let largest = 0;
          for (let b = 0; b < bones.length; b++) {
            getBoneWorldMatrix(entityId, bones[b], matrix, world);
            position.setFromMatrixPosition(matrix).sub(origin);
            largest = Math.max(largest, position.distanceTo(reference.fromArray(expected, b * 3)));
          }
          if (isExact) gap.exact = Math.max(gap.exact, largest);
          else gap.workload = Math.max(gap.workload!, largest);
        }
        if (++at < poses.length) return;
        remove();
        const from = getTimeOffset(character.index);
        for (const clip of CLIP_REFS) {
          setClipTime(entityId, clip, from, world);
          setClipWeight(entityId, clip, 0, world);
        }
        resumeAnimation(entityId, world);
        resolve(gap);
      },
      ORDER.END
    );
  });
