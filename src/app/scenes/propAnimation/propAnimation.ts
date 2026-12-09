import {
  ECSSystemStage,
  getECSWorld,
  getEntityIdByAppId,
  lwarn,
  registerOnSceneExit,
  spawnImportedAsset,
} from 'aekasha';
import type { SpawnImportedParams } from 'aekasha';
import { crossFadeTo, playClip } from 'aekasha/animation';
import { getPhysicsSubStepIndex } from 'aekasha/physics';

// p382 Phase 4's check of prop animation (E6): three `treasureChest`s (p381's node animation test:
// no skin, `Body` and its child `Lid`, the hinge). Left: its lid and body are kinematic bodies,
// posed at the physics steps; it opens and closes on a schedule of steps (an app that acts in the
// simulation counts steps: a clip's events are the presentation's), and a small character standing
// on its lid rides it up as it opens, ending on the open lid's rim, and drops off as it closes.
// Middle: only its lid has a collider, rattling with a crate on it (the probe's hash moves with
// it); its body has no body of its own, so it's posed between two steps at the step clock the
// bodies are shown at, staying on the lid. Right: no colliders, rattling on the animation clock
// (the render-time path): it moves as smoothly as the middle one, a few steps apart on a worker
// target (the step clock the bodies are shown at trails the steps by the snapshot's lag). What to
// look for: the left lid lifts the character and the middle one throws the crate off, the same in
// every worker target, and no body-less part lags or jitters against its body.

export const PROP_ANIMATION_SCENE_ID = 'propAnimation';
const SCHEDULE_SYSTEM_ID = 'propAnimation:schedule';

/** The left chest's schedule, in physics steps (60 a second): it opens at 30 and closes at 150,
 * every 240 */
const SCHEDULE = { period: 240, open: 30, close: 150 };

/** A kinematic body with a convex hull of its node's mesh: the lid's barrel from the hinge
 * forward (a primitive would be centred on the hinge) */
const KINEMATIC_HULL = {
  isPhysObj: true,
  keepMesh: true,
  rigidBody: { rigidType: 'POS_BASED' as const },
  collider: { type: 'CONVEXHULL' as const, friction: 1 },
};

/** The chest's spawn at `x`; `physicsParams` by the manifest's geometry order (the file's
 * traversal: the lid's mesh, then the body's) */
const spawnChestAsync = async (
  appId: string,
  x: number,
  physicsParams?: SpawnImportedParams['physicsParams']
) => {
  const { animationEntityId } = await spawnImportedAsset('treasureChest', {
    transform: { position: { x, y: 0, z: 0 } },
    material: 'propAnimationChest',
    castShadow: true,
    receiveShadow: true,
    physicsParams,
    entityOpts: { appId },
  });
  if (animationEntityId === undefined) {
    lwarn(`propAnimation: "${appId}" spawned no animated instance (animation() installed?).`);
  }
  return animationEntityId;
};

export const scene = async () => {
  const world = getECSWorld();
  // One after another: imported physics spawned in parallel isn't deterministic (i040)
  const kinematic = await spawnChestAsync('propChestKinematic', -1.3, [
    KINEMATIC_HULL,
    KINEMATIC_HULL,
  ]);
  const lidOnly = await spawnChestAsync('propChestLidOnly', 0, [KINEMATIC_HULL]);
  const renderTime = await spawnChestAsync('propChestRenderTime', 1.3);
  if (world.getRigidBody(getEntityIdByAppId('propChestLidOnly/Lid') ?? -1) === undefined) {
    lwarn("propAnimation: the middle chest's lid got no body: has the manifest's order changed?");
  }

  if (lidOnly !== undefined) playClip(lidOnly, 'Rattle');
  if (renderTime !== undefined) playClip(renderTime, 'Rattle');

  // The left chest's schedule: at a step, so it's the same on every visit and in every target
  // (the step index restarts with each scene load's world)
  world.addSystem(ECSSystemStage.APP_PHYSICS_STEP, SCHEDULE_SYSTEM_ID, () => {
    if (kinematic === undefined) return;
    const step = getPhysicsSubStepIndex() % SCHEDULE.period;
    if (step === SCHEDULE.open) crossFadeTo(kinematic, 'Open', { duration: 0, loop: 'ONCE' });
    if (step === SCHEDULE.close) crossFadeTo(kinematic, 'Close', { duration: 0, loop: 'ONCE' });
  });
  registerOnSceneExit(PROP_ANIMATION_SCENE_ID, () => world.removeSystem(SCHEDULE_SYSTEM_ID));
};
