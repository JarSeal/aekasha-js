import { llog } from 'aekasha';
import { getAnimState, getAnimYawDrift } from 'aekasha/animation';
import * as THREE from 'three/webgpu';
import { DEG, readBone, readTrunkHeading, round, wrap } from './_dbg__RagdollSpikeCharacter';

/**
 * p406 Phase 5 section 4's look (docs/plans/p406_ragdoll.md): a ragdoll's hand-over to its graph's
 * get-up, watched each frame after the animation has posed it (`LATE_MAIN`), for the gym spike's
 * `tumble` and `death` cases. Logged as `[RagdollSpike] <tag> {…}` at the get-up's end:
 *
 * - the hand-over (frame k + 1, the get-up's first, against frame k, the ragdoll's last): the pelvis'
 *   jump and the next frame's step for scale, the trunk's heading's jump, the visual's yaw drift;
 * - `pelvis from capsule (cm)`: the pelvis on the ground from the capsule's centre at k + 1, in the
 *   trunk's frame (`[along the trunk, across it]`). The get-up's start frame faces the clip's trunk
 *   along the ragdoll's and stands on the ground under the capsule's centre, so on a placed capsule
 *   (a get-up at the ragdoll) this is the clip's own vector, a constant per clip, and on a capsule
 *   left where it is (at the capsule) the difference from that constant is what the
 *   inertialization carries (T2's "place's difference");
 * - over the blend (the toolkit graph's 0.4 s rows out of `ragdoll`): the pelvis' ground move, its
 *   fastest frame on the ground, the heading's turn and the drift at its end;
 * - at the get-up's end: its length, the drift, the state after, the feet's midpoint from the
 *   capsule on the ground.
 *
 * `[RagdollSpike] <tag> shot <name>` asks the driver (`devTools/bench/ragdollSpikeGym.ts`) for a
 * screenshot: at k + 1, 0.2 s on and at the end. Debug env only; Phase 8 deletes it with the spike.
 */

/** The toolkit graph's rows out of `ragdoll` into the get-ups, s */
const GET_UP_BLEND = 0.4;

const _pelvis = new THREE.Vector3();
const _capsule = new THREE.Vector3();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();

/** A vector on the ground in a heading's frame (radians about +y from +z): along it and across it */
const toHeadingFrame = (x: number, z: number, heading: number): [number, number] => {
  const s = Math.sin(heading);
  const c = Math.cos(heading);
  return [x * s + z * c, x * c - z * s];
};

export type HandOverWatchOpts = {
  /** The log tag (`tumble`, `death`) */
  tag: string;
  /** The instance's entity and its root (the character's visual: its world position the capsule's
   * centre as shown) */
  entityId: number;
  visual: THREE.Object3D;
  /** The figures' label at a hand-over (the case's count) */
  label: () => string;
  /** Called with the figures 1.5 s after a get-up's end */
  onSettled?: (figures: Record<string, number | string>) => void;
};

/** The pelvis on the ground from the capsule's centre, cm, in the trunk's frame */
export const readPelvisFromCapsule = (entityId: number, visual: THREE.Object3D) => {
  readBone(entityId, 'pelvis', _a);
  visual.getWorldPosition(_b);
  const heading = readTrunkHeading(entityId);
  const [along, across] = toHeadingFrame(_a.x - _b.x, _a.z - _b.z, heading);
  return { along: along * 100, across: across * 100, distance: Math.hypot(along, across) * 100 };
};

/** A watch for one instance's hand-overs: call it each frame at `LATE_MAIN` */
export const createHandOverWatch = ({
  tag,
  entityId,
  visual,
  label,
  onSettled,
}: HandOverWatchOpts) => {
  let prevState: string | undefined;
  const prevPelvis = new THREE.Vector3();
  const handOverPelvis = new THREE.Vector3();
  let prevHeading = 0;
  let headingAtHandOver = 0;
  let figures: Record<string, number | string> | null = null;
  let since = 0;
  let frames = 0;
  let fastest = 0;
  let settling: Record<string, number | string> | null = null;
  let sinceEnd = 0;
  const shot = (name: string) => llog(`[RagdollSpike] ${tag} shot ${name}`);
  return (dt: number) => {
    const state = getAnimState(entityId, 'base');
    if (!readBone(entityId, 'pelvis', _pelvis)) return;
    const heading = readTrunkHeading(entityId);
    if (prevState === 'ragdoll' && state?.startsWith('getUp')) {
      const fromCapsule = readPelvisFromCapsule(entityId, visual);
      figures = {
        label: label(),
        side: state,
        'jump (cm)': round(_pelvis.distanceTo(prevPelvis) * 100),
        'heading jump (°)': round(wrap(heading - prevHeading) * DEG),
        'drift at the hand-over (°)': round((getAnimYawDrift(entityId) ?? NaN) * DEG),
        'pelvis from capsule, along (cm)': round(fromCapsule.along, 1),
        'pelvis from capsule, across (cm)': round(fromCapsule.across, 1),
      };
      handOverPelvis.copy(_pelvis);
      headingAtHandOver = prevHeading;
      since = 0;
      frames = 0;
      fastest = 0;
      shot(`handOver-${figures.label}`);
    } else if (figures) {
      since += dt;
      frames++;
      if (frames === 1) figures['next frame (cm)'] = round(_pelvis.distanceTo(prevPelvis) * 100);
      if (since <= GET_UP_BLEND && dt > 0) {
        const step = Math.hypot(_pelvis.x - prevPelvis.x, _pelvis.z - prevPelvis.z);
        fastest = Math.max(fastest, step / dt);
      }
      if (since >= 0.2 && figures['shot 0.2 s'] === undefined) {
        figures['shot 0.2 s'] = 'taken';
        shot(`getUp-${figures.label}`);
      }
      if (since >= GET_UP_BLEND && figures['blend: pelvis moved (cm)'] === undefined) {
        figures['blend: pelvis moved (cm)'] = round(
          Math.hypot(_pelvis.x - handOverPelvis.x, _pelvis.z - handOverPelvis.z) * 100,
          1
        );
        figures['blend: fastest pelvis (m/s)'] = round(fastest);
        figures['blend: heading turned (°)'] = round(wrap(heading - headingAtHandOver) * DEG);
        figures['blend: drift (°)'] = round((getAnimYawDrift(entityId) ?? NaN) * DEG);
      }
      if (!state?.startsWith('getUp')) {
        readBone(entityId, 'foot_l', _a);
        readBone(entityId, 'foot_r', _b);
        visual.getWorldPosition(_capsule);
        figures['get-up (s)'] = round(since);
        figures['drift at the end (°)'] = round((getAnimYawDrift(entityId) ?? NaN) * DEG);
        figures['feet from capsule (cm)'] = round(
          Math.hypot((_a.x + _b.x) / 2 - _capsule.x, (_a.z + _b.z) / 2 - _capsule.z) * 100,
          1
        );
        figures.then = state ?? 'none';
        shot(`stood-${figures.label}`);
        settling = figures;
        sinceEnd = 0;
        figures = null;
      }
    }
    if (settling) {
      sinceEnd += dt;
      if (sinceEnd >= 1.5) {
        settling['state 1.5 s on'] = getAnimState(entityId, 'base') ?? 'none';
        llog(`[RagdollSpike] ${tag} ${JSON.stringify(settling)}`);
        onSettled?.(settling);
        settling = null;
      }
    }
    prevState = state;
    prevPelvis.copy(_pelvis);
    prevHeading = heading;
  };
};
