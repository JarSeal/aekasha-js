import * as THREE from 'three/webgpu';
import {
  ECSSystemStage,
  getECSWorld,
  IS_DEBUG_ENV,
  lwarn,
  registerOnSceneExit,
  setTransform,
  spawnImportedAsset,
} from 'aekasha';
import { playClip, setAnimationBounds, type AnimationClipRef } from 'aekasha/animation';
import { loadDebugModuleAsync } from 'aekasha/debug';

// p382 Phase 2 step 3's check of the skinned imports' bounds (E4): four rigged models, each
// playing a clip (Phase 3 step 2: the mannequin a clip of the `ualHumanoid` library, the others
// their own; in place) while it walks across the fixed camera's view and out of it on its own
// lane. Each skinned mesh's sphere is set at its spawn (its bind pose's, grown by a
// margin), so three's culling, the camera's and the shadow map's, never skins it on the CPU. What
// to look for: no model vanishes while a part of it is in view, and one just off the view's left
// edge still casts its shadow into it (the sun is low from the left). `_dbg__skinnedBounds.ts`
// draws each sphere and the ECS culling's state above it. p406 Phase 3 section 4: the robot arm's
// sphere follows its pose (`setAnimationBounds` round its turret and claw), so it swings with the
// arm's pick and place rather than holding the bind pose's.

export const SKINNED_BOUNDS_SCENE_ID = 'skinnedBounds';
const SYSTEM_ID = 'skinnedBounds:walk';

/** The bones a lane's bounds follow (`setAnimationBounds`): the robot arm's base and claw */
const FOLLOWED_BONES: Record<string, readonly string[]> = {
  roboticArm: ['turret', 'finger_l', 'finger_r'],
};

/** Each model's lane: how far it walks each side of the middle, and in how many seconds there
 * and back */
const LANES: {
  importId: string;
  clip: AnimationClipRef;
  z: number;
  reach: number;
  period: number;
  phase: number;
}[] = [
  {
    importId: 'ualMannequin',
    clip: { importId: 'ualHumanoid', name: 'Walk_Fwd_Loop' },
    z: 1.5,
    reach: 12,
    period: 14,
    phase: 0,
  },
  { importId: 'horse', clip: 'Walk', z: -2, reach: 14, period: 18, phase: 1.6 },
  { importId: 'roboticArm', clip: 'PickPlace_Loop', z: -5.5, reach: 16, period: 20, phase: 3.2 },
  { importId: 'tentacle', clip: 'Pulse_Loop', z: 4, reach: 10, period: 11, phase: 4.7 },
];

/** A spawned model: its instance's root (the `ANIMATION` entity) and its skinned meshes */
export type SkinnedBoundsSubject = {
  importId: string;
  rootEntityId: number;
  meshEntityIds: number[];
};

/** The models face +z at rest: a yaw of ±90° turns them towards ±x */
const FACING_PLUS_X = new THREE.Quaternion().setFromAxisAngle(
  new THREE.Vector3(0, 1, 0),
  Math.PI / 2
);
const FACING_MINUS_X = FACING_PLUS_X.clone().invert();

const installOverlayAsync = async (subjects: SkinnedBoundsSubject[]) => {
  const overlay = await loadDebugModuleAsync(
    () => import('./_dbg__skinnedBounds'),
    false,
    'Skinned bounds overlay'
  );
  return overlay?.current?.installSkinnedBoundsOverlay(subjects) ?? null;
};

export const scene = async () => {
  const world = getECSWorld();
  const subjects: (SkinnedBoundsSubject & { lane: (typeof LANES)[number] })[] = [];
  for (const lane of LANES) {
    const { animationEntityId, meshEntityIds } = await spawnImportedAsset(lane.importId, {
      transform: { position: { x: 0, y: 0, z: lane.z } },
      material: 'skinnedBoundsSkin',
      castShadow: true,
      receiveShadow: true,
      // The overlay shows the ECS culling's state: the same sphere three culls by
      entityOpts: { ecsFrustumCullingEnabled: true },
    });
    if (animationEntityId === undefined) {
      lwarn(
        `skinnedBounds: "${lane.importId}" spawned no skinned instance (animation() installed?).`
      );
      continue;
    }
    playClip(animationEntityId, lane.clip);
    const followed = FOLLOWED_BONES[lane.importId];
    if (followed) setAnimationBounds(animationEntityId, { bones: followed, margin: 0.3 });
    subjects.push({
      importId: lane.importId,
      rootEntityId: animationEntityId,
      meshEntityIds,
      lane,
    });
  }

  // The frame clock: a check to look at, not a simulation. The poses are reused (setTransform
  // copies them)
  let time = 0;
  const poses = subjects.map(({ lane }) => ({
    pos: { x: 0, y: 0, z: lane.z },
    rot: { x: 0, y: 0, z: 0, w: 1 },
  }));
  world.addSystem(ECSSystemStage.APP_LOGIC, SYSTEM_ID, (_world, dt) => {
    time += dt;
    for (let i = 0; i < subjects.length; i++) {
      const { lane, rootEntityId } = subjects[i];
      const pose = poses[i];
      const angle = (2 * Math.PI * time) / lane.period + lane.phase;
      pose.pos.x = lane.reach * Math.sin(angle);
      const facing = Math.cos(angle) >= 0 ? FACING_PLUS_X : FACING_MINUS_X;
      pose.rot.x = facing.x;
      pose.rot.y = facing.y;
      pose.rot.z = facing.z;
      pose.rot.w = facing.w;
      setTransform(rootEntityId, pose);
    }
  });

  const visit = { isCurrent: true, removeOverlay: null as (() => void) | null };
  registerOnSceneExit(SKINNED_BOUNDS_SCENE_ID, () => {
    visit.isCurrent = false;
    world.removeSystem(SYSTEM_ID);
    visit.removeOverlay?.();
  });
  if (IS_DEBUG_ENV) {
    void installOverlayAsync(subjects).then((remove) => {
      // The scene may have been left while the overlay loaded
      if (visit.isCurrent) visit.removeOverlay = remove;
      else remove?.();
    });
  }
};
