// p402 Phase 2: where a foot in the air will come down, so a `FOOT_IK` on casts can cast there
// during the approach (on stairs, the step it will stand on). A foot's next contact in the
// heaviest of its layer's clips that has one: once the time to it is within `PREDICT_SHARE` of the
// foot's swing (its last contact's end to the next's start), the landing is the foot's place at
// the contact's start in the clip's pose with the root in place (sampled once per contact, on the
// first prediction from its playback: `PlaybackContacts.lands`) moved by the clip's root path from
// now to then (`RootMotion.ts`' ground offsets; across a loop's end, plus the loop's travel). In
// the rig's space now: the in-place pose leaves out the root's ground travel, which the body plays.
// Not predicted: a foot its clip has down, a clip turning 1° or more (its path turns with it), a
// ping-pong or reversed playback, a playback that isn't in place. No double crosses a call: the
// landing goes out through `footLanding`.
import { PLAYBACK } from '../AnimationPlayer';
import type { AnimationData, ClipPlayback } from '../AnimationTypes';
import { readRootOffsetX, readRootOffsetZ, rootValue } from '../RootMotion';
import { sampleReferencePose } from './AdditiveReferences';
import type { AnimGraphInstance, AnimModifierInstance } from './AnimGraphSeam';
import { MESH_FLOATS, writeChainMesh } from './PoseMath';

/** A contact's landing in `PlaybackContacts.lands`: the foot's x, y, z, then its toes' */
const LAND_FLOATS = 6;
/** A foot's landing is predicted over this last share of its swing */
const PREDICT_SHARE = 0.5;
/** A clip turning this much or more (radians, 1°) isn't predicted: the drift's own threshold */
const MIN_CLIP_TURN = Math.PI / 180;

/**
 * The landing `writeFootLanding` found, in the rig's space now: the foot's x, y, z, then its toes'
 * (NaN without them).
 * @internal
 */
export const footLanding = new Float64Array(LAND_FLOATS);

/** The scratch the landings are sampled into (grown to the rig) */
let landPose = new Float32Array(0);
let landMesh = new Float64Array(0);

/** Whether a clip time is inside a contact (a loop's across its end when it ends before it
 * starts) */
const isInContact = (time: number, start: number, end: number) =>
  start <= end ? time >= start && time <= end : time >= start || time <= end;

/** A playback's contacts' landings, sampled on the first call: each contact of one of the
 * modifier's feet, the foot's and its toes' place in the rig's space at the contact's start */
const getLands = (data: AnimationData, playback: ClipPlayback, modifier: AnimModifierInstance) => {
  const contacts = playback.contacts!;
  if (contacts.lands) return contacts.lands;
  const { bones, chain } = modifier;
  const lands = new Float64Array(contacts.bones.length * LAND_FLOATS).fill(NaN);
  const { restTRS, parents } = data.rig;
  if (landPose.length !== restTRS.length) landPose = new Float32Array(restTRS.length);
  if (landMesh.length < parents.length * MESH_FLOATS) {
    landMesh = new Float64Array(parents.length * MESH_FLOATS);
  }
  for (let c = 0; c < contacts.bones.length; c++) {
    const foot = contacts.bones[c];
    const side = foot === bones[3] ? 0 : foot === bones[6] ? 1 : -1;
    if (side < 0) continue;
    sampleReferencePose(data, playback, contacts.starts[c], landPose);
    writeChainMesh(landPose, parents, chain, landMesh);
    const toes = bones.length > 7 ? bones[7 + side] : -1;
    for (let i = 0; i < 3; i++) {
      lands[c * LAND_FLOATS + i] = landMesh[foot * MESH_FLOATS + 4 + i];
      if (toes >= 0) lands[c * LAND_FLOATS + 3 + i] = landMesh[toes * MESH_FLOATS + 4 + i];
    }
  }
  contacts.lands = lands;
  return lands;
};

/** Whether a playback's contacts can predict a foot's landing: in place, forward, not
 * ping-pong, its root not turning */
const isPredictable = (playback: ClipPlayback) => {
  const motion = playback.rootMotion;
  return (
    !!playback.contacts &&
    !!motion &&
    playback.inPlace &&
    playback.loop !== 'PING_PONG' &&
    playback.values[PLAYBACK.SPEED] >= 0 &&
    Math.abs(motion.turn) < MIN_CLIP_TURN
  );
};

/** The heaviest of the layer's active playbacks with a contact of `foot` that can predict it,
 * null for none */
const findPlayback = (instance: AnimGraphInstance, l: number, foot: number) => {
  const layer = instance.layers[l];
  let best: ClipPlayback | null = null;
  let bestWeight = 0;
  for (let k = 0; k < layer.activeCount; k++) {
    const state = layer.activeStates[k];
    const playbacks = layer.playbacks[state];
    const pointWeights = layer.pointWeights[state];
    for (let i = 0; i < playbacks.length; i++) {
      const playback = playbacks[i];
      const weight = layer.activeWeights[k] * pointWeights[i];
      if (!(weight > bestWeight) || !isPredictable(playback)) continue;
      if (playback.contacts!.bones.indexOf(foot) < 0) continue;
      best = playback;
      bestWeight = weight;
    }
  }
  return best;
};

/**
 * Where a foot in the air will come down into `footLanding` (the rig's space now): from the
 * heaviest of its layer's clips with a contact of it, during the last `PREDICT_SHARE` of its swing.
 * False when there's nothing to predict (see the header).
 * @internal
 * @param side 0 the left foot, 1 the right (the modifier's legs' order)
 */
export const writeFootLanding = (
  data: AnimationData,
  instance: AnimGraphInstance,
  modifier: AnimModifierInstance,
  side: number
) => {
  const foot = modifier.bones[3 + side * 3];
  const playback = findPlayback(instance, modifier.modifier.layer, foot);
  if (!playback) return false;
  const { bones: feet, starts, ends } = playback.contacts!;
  const time = playback.values[PLAYBACK.TIME];
  const duration = playback.values[PLAYBACK.DURATION];
  const isLoop = playback.loop === 'LOOP';
  // The foot's next contact, and how long since its last one ended
  let next = -1;
  let ahead = Infinity;
  let behind = Infinity;
  for (let c = 0; c < feet.length; c++) {
    if (feet[c] !== foot) continue;
    if (isInContact(time, starts[c], ends[c])) return false;
    let toStart = starts[c] - time;
    if (toStart < 0) toStart = isLoop ? toStart + duration : Infinity;
    if (toStart < ahead) {
      ahead = toStart;
      next = c;
    }
    let sinceEnd = time - ends[c];
    if (sinceEnd < 0) sinceEnd = isLoop ? sinceEnd + duration : Infinity;
    if (sinceEnd < behind) behind = sinceEnd;
  }
  if (next < 0) return false;
  // A clip with no contact before this one: its swing from the clip's start
  const swing = ahead + (behind < Infinity ? behind : time);
  if (ahead > swing * PREDICT_SHARE) return false;
  // The root's ground travel from now to the contact's start (across a loop's end, the loop's)
  const motion = playback.rootMotion!;
  rootValue[0] = starts[next];
  readRootOffsetX(motion);
  let dx = rootValue[0];
  rootValue[0] = starts[next];
  readRootOffsetZ(motion);
  let dz = rootValue[0];
  rootValue[0] = time;
  readRootOffsetX(motion);
  dx -= rootValue[0];
  rootValue[0] = time;
  readRootOffsetZ(motion);
  dz -= rootValue[0];
  if (starts[next] < time) {
    const last = motion.offsetsX.length - 1;
    if (last > 0) {
      dx += motion.offsetsX[last];
      dz += motion.offsetsZ[last];
    }
  }
  const lands = getLands(data, playback, modifier);
  const o = next * LAND_FLOATS;
  footLanding[0] = lands[o] + dx;
  footLanding[1] = lands[o + 1];
  footLanding[2] = lands[o + 2] + dz;
  footLanding[3] = lands[o + 3] + dx;
  footLanding[4] = lands[o + 4];
  footLanding[5] = lands[o + 5] + dz;
  return footLanding[0] === footLanding[0];
};
