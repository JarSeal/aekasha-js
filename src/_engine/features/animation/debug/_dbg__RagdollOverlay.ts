// p406 Phase 3 section 5
// The ragdoll overlay: the live ragdolls of the scene's animated instances drawn at their bodies
// (their Object3Ds, as physics' interpolation shows them), each body's capsule and each joint's
// frame (`_dbg__RagdollLines.ts`' `writeRagdollBodies`), in the rig's space under the skin frame's
// world matrix, so the plan's sizes apply at the instance's scale. Drawn while a ragdoll is active
// (a pooled one's bodies are disabled where they last were). Shown per instance by the Animation
// section's Draw toggle. The lines are made on the first show and kept (persistent), refilled at
// `APP_RENDER_SYNC`'s `DEBUG_DRAW` in the default world while anything is shown; a scene change
// forgets the shown instances.
import * as THREE from 'three/webgpu';
import { markDebugHelper } from '../../../debug/Profiler';
import { getECSWorld } from '../../../kernel/ecs/ECS';
import { ComponentType } from '../../../kernel/ecs/ECSCoreComponents';
import { APP_RENDER_SYNC_ORDER, ECSSystemStage } from '../../../kernel/loop/SystemStages';
import { registerOnAllSceneEnters } from '../../../kernel/scene/Scene';
import { isLinesInstalledFor } from '../../lines/Lines';
import { createRagdollLines, writeRagdollBodies, type RagdollLines } from './_dbg__RagdollLines';

const SYSTEM_ID = 'animationRagdollOverlay';
const TOOL_NAME = 'ragdoll overlay';
const POSE_FLOATS = 7;
const OPACITY = 0.9;

const shownEntities = new Set<number>();
let lines: RagdollLines | null = null;
let isSystemAdded = false;

/** The bodies' poses in the rig's space, grown for a larger plan */
let poses = new Float64Array(16 * POSE_FLOATS);
const inverse = new THREE.Matrix4();
const frameRotation = new THREE.Quaternion();
const position = new THREE.Vector3();
const rotation = new THREE.Quaternion();
const scale = new THREE.Vector3();

/** Refills the lines with the shown instances' active ragdolls (the overlay's system) */
const refill = () => {
  if (!lines) return;
  const writers = lines.beginWrite();
  const world = getECSWorld();
  for (const entityId of shownEntities) {
    const data = world.getComponent(entityId, ComponentType.ANIMATION);
    const ragdoll = data?.ragdoll;
    if (!data || ragdoll?.phase !== 'ACTIVE' || ragdoll.isDeleted) continue;
    const frame = data.skinFrame;
    frame.updateWorldMatrix(true, false);
    inverse.copy(frame.matrixWorld).invert();
    frame.matrixWorld.decompose(position, frameRotation, scale);
    frameRotation.invert();
    const count = ragdoll.bodyObjects.length;
    if (poses.length < count * POSE_FLOATS) poses = new Float64Array(count * POSE_FLOATS);
    for (let b = 0; b < count; b++) {
      const object = ragdoll.bodyObjects[b];
      position.copy(object.position).applyMatrix4(inverse);
      rotation.copy(frameRotation).multiply(object.quaternion);
      const o = b * POSE_FLOATS;
      poses[o] = position.x;
      poses[o + 1] = position.y;
      poses[o + 2] = position.z;
      poses[o + 3] = rotation.x;
      poses[o + 4] = rotation.y;
      poses[o + 5] = rotation.z;
      poses[o + 6] = rotation.w;
    }
    writeRagdollBodies(writers, ragdoll.plan, poses, frame.matrixWorld.elements, -1);
  }
  lines.endWrite();
};

/**
 * Whether the ragdoll overlay can draw (the lines feature is installed; logs once when not).
 * @internal
 */
export const canDrawRagdolls = () => isLinesInstalledFor(TOOL_NAME);

/**
 * Whether an instance's ragdoll is drawn.
 * @internal
 */
export const isRagdollDrawn = (entityId: number) => shownEntities.has(entityId);

/** The lines made on the first show, the system added while anything is shown, else removed and
 * the lines emptied */
const syncRagdollOverlay = () => {
  const isShowing = shownEntities.size > 0;
  const world = getECSWorld();
  if (isShowing && !lines) {
    if (!canDrawRagdolls()) return;
    lines = createRagdollLines({
      name: 'animationRagdoll',
      attach: { to: 'ROOT_SCENE' },
      isOnTop: true,
      opacity: OPACITY,
    });
    for (const { object3D } of lines.objects) markDebugHelper(object3D);
  }
  if (isShowing && !isSystemAdded) {
    world.addSystem(
      ECSSystemStage.APP_RENDER_SYNC,
      SYSTEM_ID,
      refill,
      APP_RENDER_SYNC_ORDER.DEBUG_DRAW
    );
    isSystemAdded = true;
  } else if (!isShowing && isSystemAdded) {
    world.removeSystem(SYSTEM_ID);
    isSystemAdded = false;
    refill();
  }
};

let isInstalled = false;

/**
 * Draws or stops drawing an instance's ragdoll (the Animation section's toggle); the first call
 * forgets the drawn instances at every scene change from then on.
 * @internal
 */
export const setRagdollDrawn = (entityId: number, isDrawn: boolean) => {
  if (!isInstalled) {
    isInstalled = true;
    registerOnAllSceneEnters(SYSTEM_ID, () => {
      shownEntities.clear();
      syncRagdollOverlay();
    });
  }
  if (isDrawn) shownEntities.add(entityId);
  else shownEntities.delete(entityId);
  syncRagdollOverlay();
};
