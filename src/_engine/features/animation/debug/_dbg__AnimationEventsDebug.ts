// The animation channels' debug descriptions (p379 Phase 3): how the Events tab's recorder and
// world marks show `animation.notify` (at its bone, else the instance's root),
// `animation.clipEvent` and `animation.action` (at the root). Registered by the animation debug
// hook.
import * as THREE from 'three/webgpu';
import { registerEventChannelDebug } from '../../../debug/EventChannelDebug';
import { getECSWorld } from '../../../kernel/ecs/ECS';
import { ComponentType } from '../../../kernel/ecs/ECSCoreComponents';
import { setFromEntityPosition } from '../../../kernel/events/debug/_dbg__EventPositions';
import { getBoneWorldMatrix } from '../AnimationPlayer';
import type { AnimationNotifyEvent } from '../AnimationNotifies';
import type { AnimationActionEvent, AnimationClipEvent } from '../AnimationTypes';

const matrix = new THREE.Matrix4();

/** A rig node's name on an instance, or null */
const getBoneName = (entityId: number, boneIndex: number) =>
  getECSWorld().getComponent(entityId, ComponentType.ANIMATION)?.rig.names[boneIndex] ?? null;

/**
 * A notify's line: its name, its bone, its clip and its weight (`footL @foot_l · Walk_Fwd_Loop ·
 * 0.80`).
 * @internal
 */
export const describeAnimationNotify = (event: Readonly<AnimationNotifyEvent>) => {
  const bone = event.boneIndex >= 0 ? getBoneName(event.entityId, event.boneIndex) : null;
  return `${event.notify}${bone ? ` @${bone}` : ''} · ${event.clip} · ${event.weight.toFixed(2)}`;
};

/**
 * A clip event's line: "LOOP Walk_Fwd_Loop".
 * @internal
 */
export const describeAnimationClipEvent = (event: Readonly<AnimationClipEvent>) =>
  `${event.type} ${event.clip}`;

/**
 * An action event's line: "START fire (upper · pistolFire)", "REFUSED throw".
 * @internal
 */
export const describeAnimationAction = (event: Readonly<AnimationActionEvent>) =>
  `${event.type} ${event.action}${event.state ? ` (${event.layer} · ${event.state})` : ''}`;

/**
 * Where a notify happened: its bone's world position as the frame posed it, else the instance's
 * root.
 * @internal
 */
export const getAnimationNotifyPosition = (
  event: Readonly<AnimationNotifyEvent>,
  out: THREE.Vector3
) => {
  if (event.boneIndex >= 0 && getBoneWorldMatrix(event.entityId, event.boneIndex, matrix)) {
    out.setFromMatrixPosition(matrix);
    return true;
  }
  return setFromEntityPosition(event.entityId, out);
};

/**
 * Registers the animation channels' debug descriptions (the animation debug hook).
 * @internal
 */
export const _registerAnimationEventsDebug = () => {
  registerEventChannelDebug('animation.notify', {
    describe: describeAnimationNotify,
    position: getAnimationNotifyPosition,
  });
  registerEventChannelDebug('animation.clipEvent', {
    describe: describeAnimationClipEvent,
    position: (event, out) => setFromEntityPosition(event.entityId, out),
  });
  registerEventChannelDebug('animation.action', {
    describe: describeAnimationAction,
    position: (event, out) => setFromEntityPosition(event.entityId, out),
  });
};
