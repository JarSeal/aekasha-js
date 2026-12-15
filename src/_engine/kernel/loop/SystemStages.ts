// The ECS system stages, in the order every world runs them, and the order constants that place
// a system within a stage.

/**
 * The stages a world runs its systems in (`ECSWorld.addSystem`), every frame in this order:
 * `MAIN`, `APP_PRE_PHYSICS`, then `APP_PHYSICS_STEP` once per fixed physics step (0-N per frame),
 * `APP_POST_PHYSICS`, `APP_LOGIC`, `APP_RENDER_SYNC`, the render, then `LATE_MAIN`. The `APP_*`
 * stages run only while the app loop plays; none runs while an editor view is active.
 */
export enum ECSSystemStage {
  // --- Runs in updateMainLoop (Always runs if MasterPlay is true, also while the app is paused) ---
  MAIN = 'MAIN',
  APP_PRE_PHYSICS = 'APP_PRE_PHYSICS', // Input handling, logic before physics

  // --- Runs from stepPhysics (Only if AppPlay is true) ---
  // Runs once per fixed physics sub-step (0-N times per frame), right before that step, with
  // dt = the fixed timestep — for anything that has to move in lockstep with the simulation
  // (kinematic paths, character controllers). Only runs while physics is stepping.
  APP_PHYSICS_STEP = 'APP_PHYSICS_STEP',

  // --- Runs in updateAppLoop (Only if AppPlay is true) ---
  APP_POST_PHYSICS = 'APP_POST_PHYSICS', // physicsToTransform (Syncing SAB to ECS)
  /**
   * Standard gameplay systems. Work in the ECS TRANSFORM domain here — TRANSFORM already holds
   * this frame's physics pose (APP_POST_PHYSICS).
   *
   * Render-pose rule: do NOT read or write the Object3D render pose (`.position`/`.quaternion`)
   * of a physics-driven entity at this stage. At APP_LOGIC that Object3D still holds what
   * object3DSyncSystem wrote at MAIN (the previous frame's pose), and physicsInterpolationSystem
   * overwrites it later at APP_RENDER_SYNC. Anything that follows or frames the rendered pose
   * (camera rigs, attachments) belongs at APP_RENDER_SYNC with
   * `APP_RENDER_SYNC_ORDER.POSE_CONSUMERS`.
   */
  APP_LOGIC = 'APP_LOGIC',
  /** Syncing ECS/physics to Three.js. Within this stage use the `APP_RENDER_SYNC_ORDER`
   * constants (higher `order` runs earlier) so render-pose producers, consumers and culling
   * keep their relative order regardless of registration sequence. */
  APP_RENDER_SYNC = 'APP_RENDER_SYNC',

  // --- Runs in updateLateMainLoop (After rendering) ---
  LATE_MAIN = 'LATE_MAIN',
}

// MERGE_BATCH_SYNC: p375 (a batched member's level swap: p375 Phase 2); TEXT_SYNC: p392;
// DEBUG_DRAW: p394 D4; DECAL_SYNC: p396 Phase 3; ANIMATION: p380 D3; BONE_SOCKETS: p386 U11
/**
 * `addSystem` order values for `ECSSystemStage.APP_RENDER_SYNC` (higher runs earlier, equal
 * values run in registration order).
 * - MERGE_BUILD: mergeGroupBuildSystem (features/merging/MergeGroups.ts), which builds the merge
 *   groups with members added or removed: before the pose producers, so a member hidden by this
 *   frame's build and the group mesh replacing it are in this frame's poses and culling.
 * - POSE_PRODUCERS: systems that write the final Object3D render pose (physicsInterpolationSystem,
 *   lookAtSystem). Plain default order.
 * - MERGE_BATCH_SYNC: mergeBatchSyncSystem (features/merging/MergeBatch.ts), which writes a
 *   batched merge group's members' instance matrices from their own Object3Ds' final poses: after
 *   every producer, before the consumers (nothing reads a batch's matrices). Before LOD_SELECTION
 *   too: a batched member's level swap is counted and compacted the next frame.
 * - ANIMATION: the `animation()` feature's system, which poses the skinned instances: after the
 *   pose producers (an instance's root at its final pose, the presentation clock's frame done)
 *   and the batched merges, before the consumers (a camera rig or an attachment reading a bone).
 * - BONE_SOCKETS: the `animation()` feature's socket system, which places the entities attached
 *   to bones (`attachToBone`) from this frame's pose: right after the animation, before the
 *   consumers (a camera rig framing a held item).
 * - POSE_CONSUMERS: systems that read the final render pose of another entity (camera rigs).
 *   Deliberately fractional: it has to run after every order-0 producer whatever their
 *   registration sequence (the follow camera rig registers before physics() does), and
 *   still before frustum culling, which reads the main camera's matrices — running a rig after
 *   culling would cull against a one-frame-stale camera and pop objects at the frustum edges.
 * - DECAL_SYNC: decalSyncSystem (features/decals/DecalEntities.ts), which rebuilds the patches of
 *   the placed decals whose target moved or placement changed: after the pose producers and the
 *   camera rigs (a target's final pose), before culling (a rewritten slot's bounds).
 * - TEXT_SYNC: textSyncSystem (features/text/TextSystem.ts), which lays out the changed texts
 *   and writes the attached ones' rows from their targets' final poses: after the camera rigs
 *   (a text attached to a rig's camera), before the render.
 * - SHADOW_FIT: systems that fit something to this frame's final camera (the toolkit's
 *   SunShadowFit): after the camera rigs, before frustum culling.
 * - FRUSTUM_CULLING / LIGHT_CULLING: objectFrustumCullingSystem, then lightObjectCullingSystem
 *   (which depends on this frame's frustum-culling result).
 * - DEBUG_DRAW: the debug text's flush (`drawDebugText`, debug env only), which draws the frame's
 *   calls: last, so a call from any system of the stage before it draws in this frame's render.
 * - LOD_SELECTION: lodSelectionSystem, lodApplySystem and lodFadeSystem
 *   (features/lod/LodSystem.ts), between the two: after frustum culling, so they skip entities culled this frame and see the final camera.
 */
export const APP_RENDER_SYNC_ORDER = {
  MERGE_BUILD: 0.5,
  POSE_PRODUCERS: 0,
  MERGE_BATCH_SYNC: -0.25,
  ANIMATION: -0.4,
  BONE_SOCKETS: -0.45,
  POSE_CONSUMERS: -0.5,
  DECAL_SYNC: -0.55,
  TEXT_SYNC: -0.6,
  SHADOW_FIT: -0.75,
  FRUSTUM_CULLING: -1,
  LOD_SELECTION: -1.5,
  LIGHT_CULLING: -2,
  DEBUG_DRAW: -3,
} as const;
