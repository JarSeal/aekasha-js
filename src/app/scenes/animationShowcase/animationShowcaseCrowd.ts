import type * as THREE from 'three/webgpu';
import { ComponentType, getECSWorld, lwarn, setMeshLod, spawnImportedAsset } from 'aekasha';
import {
  ANIMATION_LOD_PRESET,
  setAnimationFact,
  setAnimationGraphAsync,
  setAnimationLod,
} from 'aekasha/animation';
import { createText } from 'aekasha/text';
import { getTintIndex, TINT_LIST, VIEW_TINTS, type LodRead } from '../../shared/animationLodTints';
import {
  CROWD_CAMERA,
  CROWD_COPIES,
  getCrowdPlaces,
  type CrowdGait,
} from './animationShowcaseCrowdLayout';
import type { ShowcaseRow } from './animationShowcaseRows';

// animationShowcase's crowd (p389 Phase 1 section 4; its layout `animationShowcaseCrowdLayout.ts`):
// sixty copies spawned in turn (the animation LOD's stagger counts them, so the same order every
// visit), each on the toolkit's `humanoidLocomotion` graph without bodies, its gait's Facts
// written as the animation bench's TOOLKIT path does (a mover's velocity turning round the blend
// space, in place), `setAnimationLod(…, ANIMATION_LOD_PRESET)` on each (its own: the other rows
// stay posed every frame), and the MPFB humans their distant mesh level beyond a screen size of
// 0.2 (the Hub's example). Each copy tinted by the LOD's verdict (`animationLodTints.ts`, the
// bench's view mode's colours): a material of its own, its colour set only on a change. The tint
// runs in the scene's frame system (`APP_LOGIC`: no system of its own, which would change every
// scene runner run's system order), before this frame's gate, so it shows the last frame's verdict.
// A title and a legend on the ground in front of the camera.

/** The gaits' speeds, m/s (the bench's): a walk's and a jog's, between the blend space's rings */
const GAIT_SPEEDS: Readonly<Record<CrowdGait, number>> = {
  IDLE: 0,
  WALK: 1.4,
  JOG: 4,
  JOG_TIRED: 4,
};
/** How fast a mover's velocity turns round the blend space, rad/s (the bench's) */
const TURN_RATE = 0.25;
/** Past the graph's 0.8 m: its `FOOT_LOCK` off for a gait played in place (the upper body block's
 * reason) */
const NO_FLOOR_GAP = 1;
/** The MPFB human's distant mesh level (`MpfbHuman__lod1`) beyond a screen size of 0.2 (about 12
 * m at 60°), casting no shadow */
const MPFB_MESH_LOD = { levels: [{ screenSize: 0.2 }, { screenSize: 0, castShadow: false }] };

const FONT = 'plexSans';
const TITLE_COLOR = '#f2f4f7';
/** The title's and the legend's distances ahead of the camera, m (the ground shows from 3.7 m:
 * they stand at the view's bottom edge, under the near copies), and sizes, m */
const TITLE_AHEAD = 4.9;
const LEGEND_AHEAD = 4.45;
const TITLE_SIZE = 0.12;
const LEGEND_SIZE = 0.09;
/** The legend's words and their tints, left to right, and their x, m */
const LEGEND: [string, string, number][] = [
  ['every frame', VIEW_TINTS.full, -0.65],
  ['every 2nd', VIEW_TINTS.half, 0],
  ['every 4th', VIEW_TINTS.quarter, 0.6],
];

/** Writes a copy's gait's Facts that don't change, once */
const writeStartFacts = (entityId: number, gait: CrowdGait) => {
  const speed = GAIT_SPEEDS[gait];
  setAnimationFact(entityId, 'isGrounded', true);
  setAnimationFact(entityId, 'groundGap', NO_FLOOR_GAP);
  setAnimationFact(entityId, 'speed', speed);
  setAnimationFact(entityId, 'targetSpeed', speed);
  setAnimationFact(entityId, 'intentAmount', speed > 0 ? 1 : 0);
  setAnimationFact(
    entityId,
    'locomotionState',
    speed === 0 ? 'IDLE' : speed > 2.5 ? 'RUN' : 'WALK'
  );
  setAnimationFact(entityId, 'exertion', gait === 'JOG_TIRED' ? 1 : 0);
};

/** Puts a material of its own (a clone of its first skinned mesh's) on an instance's skinned
 * meshes, its distant level's too: the tint's */
const ownMaterial = (entityId: number) => {
  const root = getECSWorld().getComponent(entityId, ComponentType.OBJECT3D)?.value;
  let own: THREE.MeshStandardNodeMaterial | null = null;
  root?.traverse((object) => {
    const mesh = object as THREE.SkinnedMesh;
    if (!mesh.isSkinnedMesh) return;
    own ??= (mesh.material as THREE.MeshStandardNodeMaterial).clone();
    mesh.material = own;
  });
  return own as THREE.MeshStandardNodeMaterial | null;
};

/** What the row's owner gives it: whether the visit is still on, and where its frame updates (by
 * the frame clock's time, s) and its removers go */
export type CrowdRowOptions = {
  isCurrent: () => boolean;
  addUpdate: (update: (time: number) => void) => void;
  addRemover: (remove: () => void) => void;
};

/**
 * Spawns the crowd's copies one after another, each on the toolkit graph with its gait's Facts,
 * the LOD preset and (the MPFB humans) its distant mesh level, and adds the frame update: the
 * movers' velocities and every copy's tint.
 */
export const spawnCrowdRowAsync = async (row: ShowcaseRow, opts: CrowdRowOptions) => {
  const ahead = (metres: number) => CROWD_CAMERA.z - metres;
  createText({
    font: FONT,
    text: row.title,
    size: TITLE_SIZE,
    color: TITLE_COLOR,
    anchor: 'BOTTOM_CENTER',
    position: { x: 0, y: 0.05, z: ahead(TITLE_AHEAD) },
  });
  for (const [text, color, x] of LEGEND) {
    createText({
      font: FONT,
      text,
      size: LEGEND_SIZE,
      color,
      anchor: 'BOTTOM_CENTER',
      position: { x, y: 0.05, z: ahead(LEGEND_AHEAD) },
    });
  }
  const places = getCrowdPlaces();
  const entities: number[] = [];
  /** Each spawned copy's speed, by its place in `entities` */
  const speeds: number[] = [];
  const materials: (THREE.MeshStandardNodeMaterial | null)[] = [];
  opts.addRemover(() => {
    for (const material of materials) material?.dispose();
  });
  for (let i = 0; i < row.copies.length; i++) {
    const copy = CROWD_COPIES[i];
    const id = `animationShowcase_${row.id}_${i}`;
    const { animationEntityId: entityId } = await spawnImportedAsset(copy.importId, {
      transform: { position: { x: places[i].x, y: 0, z: places[i].z } },
      material: row.material,
      entityOpts: { appId: id },
    });
    if (!opts.isCurrent()) return;
    if (entityId === undefined) {
      lwarn(`animationShowcase: "${copy.importId}" spawned no animated instance.`);
      continue;
    }
    const isAttached = await setAnimationGraphAsync(entityId, 'humanoidLocomotion', {
      clipSets: { locomotion: copy.clipSet },
    });
    if (!opts.isCurrent()) return;
    if (!isAttached) {
      lwarn(`animationShowcase: the crowd copy "${id}" refused the graph.`);
      continue;
    }
    writeStartFacts(entityId, copy.gait);
    setAnimationLod(entityId, ANIMATION_LOD_PRESET);
    if (copy.importId === 'mpfbHuman') void setMeshLod(entityId, MPFB_MESH_LOD);
    entities.push(entityId);
    speeds.push(GAIT_SPEEDS[copy.gait]);
    materials.push(ownMaterial(entityId));
  }
  const world = getECSWorld();
  const shown = new Int8Array(entities.length).fill(-1);
  opts.addUpdate((time) => {
    for (let i = 0; i < entities.length; i++) {
      const entityId = entities[i];
      const speed = speeds[i];
      if (speed > 0) {
        // Each from its own angle, about a turn in 25 s
        const angle = TURN_RATE * time + i * 0.7;
        const forward = Math.cos(angle);
        const left = Math.sin(angle);
        setAnimationFact(entityId, 'velocityForward', speed * forward);
        setAnimationFact(entityId, 'velocityLeft', speed * left);
        setAnimationFact(entityId, 'intentForward', forward);
        setAnimationFact(entityId, 'intentLeft', left);
      }
      const data = world.getComponent(entityId, ComponentType.ANIMATION);
      const tint = getTintIndex((data as { lod?: LodRead } | undefined)?.lod);
      if (tint === shown[i]) continue;
      shown[i] = tint;
      materials[i]?.color.set(TINT_LIST[tint]);
    }
  });
};
