// A stopped ragdoll's hand-over to its character's graph (p406 Phase 4, H5 steps 4-5): once the
// capsule shows at the get-up's place, in that frame's stage after its bone write, the stop's
// snapshot is rebased into the get-up's start frame and written as the base layer's last two
// outputs, so the next frame's `INERTIALIZE` row into the get-up starts from the ragdoll's pose.
// The start frame is the visual's place the graph's `UPRIGHT` gives the clip's first frame on the
// capsule as it is (`UprightFrame.ts`' righting, shared with `UPRIGHT`: a placed capsule is
// upright, a tumble's may lie), the drift's yaw turning the visual to face as the stop's get-up says (the clip's trunk along
// the ragdoll's; p406 Phase 5: on a capsule placed for it that's no drift, on a tumble's the
// difference its `BODY` yaw then eases away): the ground under the capsule's centre, less the clip's
// root path to its end, turned by the tilt and the mount's and drift's yaws, at the mount's scale.
// In it the bones not below the pelvis take the clip's first frame, the pelvis bone's local is
// rewritten so its world pose is the ragdoll's as shown, and the bones below keep the snapshot's
// locals. Then the drift is put at the get-up's start (that yaw, the tilt's weight 1), the Facts
// written (`ragdoll` false, `ragdollGetUp` the side), and the stage's weight put at 0, so it ends at
// once. A graph without the Facts (or gone, or the character gone) gets the stage's own blend back
// instead. In the runtime's chunk; once a stop, so it may allocate.
import * as THREE from 'three/webgpu';
import type { ECSWorld } from '../../../kernel/ecs/ECS';
import { PRESENTATION, type AnimationData } from '../AnimationTypes';
import { DRIFT, LAYER_VALUE } from '../graph/AnimGraphSeam';
import { addUprightRootPath, writeUprightFrame } from '../graph/UprightFrame';
import { computeRigWorldMatrices } from '../RigMatrices';
import { hasRagdollFacts, writeRagdollFacts } from './RagdollFacts';
import { RAGDOLL_NUMBER, type RagdollInstance } from './RagdollTypes';

const TRS_FLOATS = 10;
const MATRIX_FLOATS = 16;

const skin = new THREE.Matrix4();
const bone = new THREE.Matrix4();
const pelvis = new THREE.Matrix4();
const visual = new THREE.Matrix4();
const parent = new THREE.Matrix4();
const position = new THREE.Vector3();
const rotation = new THREE.Quaternion();
const scale = new THREE.Vector3();
const place = new THREE.Vector3();
const yaw = new THREE.Quaternion();
const UP = new THREE.Vector3(0, 1, 0);
/** `UprightFrame.ts`' in and out: the righted root's heading, then the clip's root path */
const upright = new Float64Array(2);

/** An angle wrapped to -π..π */
const wrapAngle = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));

/** The stage's own blend back from the snapshot (a graph that can't take the pose) */
const blendBack = (data: AnimationData, ragdoll: RagdollInstance) => {
  ragdoll.character = null;
  ragdoll.getUp = null;
  ragdoll.phase = 'POOLED';
  ragdoll.numbers[RAGDOLL_NUMBER.TARGET] = 0;
  writeRagdollFacts(data, false, 'NONE');
};

/** The visual's world matrix at the get-up's first frame into `visual`: `UPRIGHT` at the clip's
 * start on the capsule as it is, the drift's yaw turning the visual to the stop's get-up yaw; the
 * drift's tilt, place and yaw left as that frame's */
const writeStartVisual = (data: AnimationData, ragdoll: RagdollInstance) => {
  const instance = data.graph!;
  const { drift } = instance;
  const values = data.presentation!.values;
  const start = ragdoll.getUp!;
  data.root.updateWorldMatrix(true, false);
  writeUprightFrame(data, instance, upright);
  // The visual's heading is the righted root's + the mount's yaw + the drift's
  const driftYaw = wrapAngle(
    ragdoll.numbers[RAGDOLL_NUMBER.GET_UP_YAW] - upright[0] - values[PRESENTATION.YAW]
  );
  drift[DRIFT.YAW] = driftYaw;
  instance.values[instance.graph.yawDriftSlot] = driftYaw;
  values[PRESENTATION.DRIFT_YAW] = driftYaw;
  // Less the clip's root path to its end
  upright[0] = -start.endX;
  upright[1] = -start.endZ;
  addUprightRootPath(data, instance, upright);
  // The presentation at the tilt's weight 1: the place, the tilt × the yaws, the mount's scale
  place.set(drift[DRIFT.PLACE_X], drift[DRIFT.PLACE_Y], drift[DRIFT.PLACE_Z]);
  rotation.set(drift[DRIFT.TILT_X], drift[DRIFT.TILT_Y], drift[DRIFT.TILT_Z], drift[DRIFT.TILT_W]);
  rotation.multiply(yaw.setFromAxisAngle(UP, values[PRESENTATION.YAW] + driftYaw));
  scale.setScalar(values[PRESENTATION.SCALE]);
  data.root.updateWorldMatrix(true, false);
  visual.compose(place, rotation, scale).premultiply(data.root.matrixWorld);
};

/** The snapshot rebased into the get-up's start frame, into the base layer's last two outputs */
const writeRebasedPose = (data: AnimationData, ragdoll: RagdollInstance) => {
  const { parents } = data.rig;
  const { snapshot } = ragdoll;
  const start = ragdoll.getUp!;
  const count = parents.length;
  const p = ragdoll.plan.bodies[0].bone;
  // The pelvis bone's world pose as the stage shows it: the held skin frame × the snapshot's
  const snapshotMatrices = new Float32Array(count * MATRIX_FLOATS);
  computeRigWorldMatrices(parents, snapshot, snapshotMatrices);
  data.skinFrame.updateWorldMatrix(true, false);
  skin.copy(data.skinFrame.matrixWorld);
  pelvis.multiplyMatrices(skin, bone.fromArray(snapshotMatrices, p * MATRIX_FLOATS));
  // Into the start frame's rig space, then into the clip's first frame's parent's
  pelvis.premultiply(parent.copy(visual).invert());
  const clipMatrices = new Float32Array(count * MATRIX_FLOATS);
  computeRigWorldMatrices(parents, start.pose, clipMatrices);
  if (parents[p] >= 0) {
    parent.fromArray(clipMatrices, parents[p] * MATRIX_FLOATS).invert();
    pelvis.premultiply(parent);
  }
  pelvis.decompose(position, rotation, scale);
  // The bones below the pelvis keep the snapshot's locals, the others take the clip's first frame
  const out = new Float32Array(start.pose);
  const isBelow = new Uint8Array(count);
  for (let i = 0; i < count; i++) {
    const at = parents[i];
    isBelow[i] = at >= 0 && (at === p || isBelow[at] === 1) ? 1 : 0;
    if (!isBelow[i]) continue;
    const o = i * TRS_FLOATS;
    for (let k = 0; k < TRS_FLOATS; k++) out[o + k] = snapshot[o + k];
  }
  const o = p * TRS_FLOATS;
  out.set([position.x, position.y, position.z, rotation.x, rotation.y, rotation.z, rotation.w], o);
  for (let k = 7; k < TRS_FLOATS; k++) out[o + k] = snapshot[o + k];
  const base = data.graph!.layers[0];
  base.previous.set(out);
  base.beforePrevious.set(out);
  // Two outputs alike: no velocity (a lying ragdoll's is nil)
  base.values[LAYER_VALUE.HISTORY] = 2;
};

/** The graph's drift at the get-up's start (its yaw, tilt and place `writeStartVisual`'s): the
 * tilt's weight 1 (its target the next frame's), the height and the lean afresh; the presentation's
 * drift move and tilt none meanwhile (the next frame's graph writes them) */
const resetGetUpDrift = (data: AnimationData) => {
  const instance = data.graph!;
  const { drift } = instance;
  const values = data.presentation!.values;
  drift[DRIFT.TILT_WEIGHT] = 1;
  drift[DRIFT.HAS_HEIGHT] = 0;
  drift[DRIFT.LEAN_X] = 0;
  drift[DRIFT.LEAN_Z] = 0;
  values[PRESENTATION.DRIFT_X] = 0;
  values[PRESENTATION.DRIFT_Y] = 0;
  values[PRESENTATION.DRIFT_Z] = 0;
  values[PRESENTATION.TILT_X] = 0;
  values[PRESENTATION.TILT_Y] = 0;
  values[PRESENTATION.TILT_Z] = 0;
  values[PRESENTATION.TILT_W] = 1;
};

/**
 * A stopped ragdoll handed over once its character's capsule shows at the get-up's place: the
 * snapshot rebased into the graph's base layer, its drift and Facts put at the get-up's start, the
 * stage's weight at 0 (the stage then ends itself); or, for a graph without the ragdoll's Facts, the
 * stage's blend back from the snapshot.
 * @internal
 * @returns whether the graph took the pose (the stage ends at once)
 */
export const handOverRagdoll = (
  data: AnimationData,
  ragdoll: RagdollInstance,
  world: ECSWorld
): boolean => {
  const character = ragdoll.character;
  const side = ragdoll.side;
  if (
    !character ||
    !world.isAlive(character.entityId) ||
    !ragdoll.getUp ||
    !side ||
    !data.presentation ||
    !hasRagdollFacts(data)
  ) {
    blendBack(data, ragdoll);
    return false;
  }
  writeStartVisual(data, ragdoll);
  writeRebasedPose(data, ragdoll);
  resetGetUpDrift(data);
  writeRagdollFacts(data, false, side);
  ragdoll.character = null;
  ragdoll.getUp = null;
  ragdoll.isGetUpAtCapsule = false;
  ragdoll.phase = 'POOLED';
  ragdoll.numbers[RAGDOLL_NUMBER.WEIGHT] = 0;
  ragdoll.numbers[RAGDOLL_NUMBER.TARGET] = 0;
  return true;
};
