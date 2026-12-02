import * as THREE from 'three/webgpu';
import type { CharacterCrouchPose } from '../../CharacterTypes';
import type { ColliderAPI } from '../../../physics/types/PhysicsColliderTypes';
import type { PhysVector } from '../../../physics/types/PhysicsCommonTypes';
import { setRot, setVec } from './Casts';
import type { DynamicCharacterContext } from './DynamicCharacterData';

// Crouching: `crouchBlend` moves toward the intent's `crouch` over `crouchTransitionTime`, and the
// body plan's crouch pose turns the solid collider (MAIN) and the wall sensor about its pivot (the
// humanoid capsule leans forward). A body plan without a crouch pose swaps MAIN for its CROUCH
// collider at once.

/** A blend this close to its target is at it (the per-step amounts don't add up exactly). */
const BLEND_EPSILON = 1e-6;

const _pose: CharacterCrouchPose = {
  pivot: { x: 0, y: 0, z: 0 },
  rotation: { x: 0, y: 0, z: 0, w: 1 },
};
const _rotation = new THREE.Quaternion();
const _offset = new THREE.Vector3();

/** Swaps the standing (MAIN) and crouching (CROUCH) colliders. */
const setCrouching = (c: DynamicCharacterContext, crouch: ColliderAPI, isCrouching: boolean) => {
  c.state.isCrouching = isCrouching;
  c.state.crouchBlend = isCrouching ? 1 : 0;
  (isCrouching ? c.mainCollider : crouch).setEnabled(false);
  (isCrouching ? crouch : c.mainCollider).setEnabled(true);
};

/** Places a collider at rest at `rest` (body space) by the crouch pose `_pose`. */
const poseCollider = (collider: ColliderAPI, rest: PhysVector) => {
  const { pivot, rotation } = _pose;
  _rotation.set(rotation.x, rotation.y, rotation.z, rotation.w);
  _offset.set(rest.x - pivot.x, rest.y - pivot.y, rest.z - pivot.z).applyQuaternion(_rotation);
  collider.setTranslationWrtParent(
    setVec(pivot.x + _offset.x, pivot.y + _offset.y, pivot.z + _offset.z)
  );
  collider.setRotationWrtParent(setRot(rotation.x, rotation.y, rotation.z, rotation.w));
};

/** Moves `crouchBlend` one step toward the intent's `crouch` and poses the colliders when it
 * changed. Only while the controller moves the body: in `PHYSICS_ONLY` the pose holds. */
export const updateCrouch = (
  c: DynamicCharacterContext,
  wantsCrouch: boolean,
  isControlled: boolean,
  stepMs: number
) => {
  if (!isControlled) return;
  const { state, config, bodyPlan } = c;
  if (!bodyPlan.getCrouchPose) {
    if (c.crouchCollider && wantsCrouch !== state.isCrouching) {
      setCrouching(c, c.crouchCollider, wantsCrouch);
    }
    return;
  }
  const target = wantsCrouch ? 1 : 0;
  const prevBlend = state.crouchBlend;
  if (prevBlend !== target) {
    const delta =
      config.crouchTransitionTime > 0
        ? stepMs / config.crouchTransitionTime
        : Number.POSITIVE_INFINITY;
    let blend =
      target > prevBlend
        ? Math.min(target, prevBlend + delta)
        : Math.max(target, prevBlend - delta);
    if (Math.abs(target - blend) < BLEND_EPSILON) blend = target;
    state.crouchBlend = blend;
    bodyPlan.getCrouchPose(c.dims, blend, _pose);
    poseCollider(c.mainCollider, c.restTranslations.main);
    poseCollider(c.wallSensorCollider, c.restTranslations.wallSensor);
  }
  state.isCrouching = wantsCrouch || state.crouchBlend > 0;
};
