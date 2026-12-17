// p383 Phase 3
/**
 * The animation editor's root motion on the stage: the shown clip in place, or travelling by its
 * root curves (`_dbg__RootTravel.ts`: the loops add up) in the stage's `mover`, with the root's path
 * drawn on the ground in the `guides` group, the key light following the model, the camera too
 * while it follows (`ViewCamera.setOffset`), and the ground where the camera looks.
 *
 * The preview plays its clip in place (a skinned model's default): the root bone keeps its rest
 * place on the ground, and the mover takes it where the curves say. A prop's nodes play where its
 * clip puts them, so a prop doesn't travel. A graph's body (`placeBody`, the sandbox's) has the mover
 * in the clip's place. The view calls `update` once the transport moved (its
 * `mainUpdate`, before the model is posed), and `follow` once the turntable turned (its `update`).
 */
import * as THREE from 'three/webgpu';
import type { ViewCamera } from '../../../../debug/editors/_dbg__ViewCamera';
import { getImportedAnimation } from '../../../../kernel/assets/import/ImportRegistry';
import type { TimelineRange } from '../../../../ui/data/timeline/TimelineTypes';
import type { LineObject } from '../../../lines/LineObject';
import { createLines, isLinesInstalledFor } from '../../../lines/Lines';
import type { AnimationData } from '../../AnimationTypes';
import { type ClipRootMotion, getClipRootMotion } from '../../RootMotion';
import type { EditorClipRef } from './_dbg__AnimationEditorAssets';
import type { BodyPlace } from './_dbg__BodyMotion';
import { setGroundCenter, setStageFocus } from './_dbg__AnimationEditorStage';
import {
  createRootTravel,
  getClipRootName,
  getRestPivot,
  type GroundPlace,
  hasRootMotion,
} from './_dbg__RootTravel';

/** How the root motion is shown, the same for every clip (whether a clip travels is the clip's). */
export type RootMotionSettings = {
  /** The camera follows a travelling model */
  isFollowing: boolean;
  /** The root's path on the ground */
  hasPath: boolean;
  /** The curves under the timeline: the root's speed and turn, each foot's height and speed */
  hasCurves: boolean;
};

export const DEFAULT_ROOT_MOTION: Readonly<RootMotionSettings> = {
  isFollowing: true,
  hasPath: true,
  hasCurves: true,
};

const PATH_COLOR = 0xff9f43;
/** Over the ground (which writes no depth), under the model */
const PATH_HEIGHT = 0.004;
/** A loop's start: a tick across the path, metres either side */
const LOOP_TICK = 0.06;

export type EditorRootMotionOpts = {
  /** What the model's root rides in (the stage's) */
  mover: THREE.Object3D;
  /** Where the path is drawn (the stage's, in the turntable) */
  guides: THREE.Object3D;
  getViewCam: () => ViewCamera | null;
  settings: RootMotionSettings;
};

export type EditorRootMotion = {
  /** The clip shown on the model's instance, null for none: its curves, the travel started again.
   * @returns its curves when its root moves or turns, else null */
  setClip: (clip: EditorClipRef | null, data: AnimationData | null) => ClipRootMotion | null;
  /** The shown clip's curves, null when its root doesn't move or turn. */
  getMotion: () => ClipRootMotion | null;
  /** Whether the shown clip can travel: its root moves or turns, on a skinned model. */
  canTravel: () => boolean;
  setTravelling: (isTravelling: boolean) => void;
  isTravelling: () => boolean;
  setSettings: (settings: RootMotionSettings) => void;
  /** Back to where it started. */
  reset: () => void;
  /** Puts the mover where a graph's body is, in the clip's place (the camera goes with it while it
   * follows); null gives it back, where it started. */
  placeBody: (place: BodyPlace | null) => void;
  /** Places the model at the transport's time, its loops gone round since the last call added. */
  update: (time: number, loops: number, range: TimelineRange) => void;
  /** The key light and the camera to where the model is (the turntable turned), and the ground to
   * where the camera looks. */
  follow: () => void;
};

/** Creates the editor's root motion (see the file comment), the model in place. */
export const createEditorRootMotion = (opts: EditorRootMotionOpts): EditorRootMotion => {
  const { mover, guides } = opts;
  let settings = opts.settings;
  const travel = createRootTravel();
  let isSkinned = false;
  let isTravelling = false;
  let hasBody = false;
  let path: LineObject | null = null;
  /** What the path was last written for: it's written again when any of it changed */
  const written = { loop: NaN, first: NaN, last: NaN, start: NaN, end: NaN, isShown: false };
  let isPathStale = true;
  const root: GroundPlace = { x: 0, z: 0, yaw: 0 };
  const loopPlace: GroundPlace = { x: 0, z: 0, yaw: 0 };
  const point = [0, 0];
  const before = [0, 0];
  const worldPosition = new THREE.Vector3();

  const canTravel = () => isSkinned && travel.getMotion() !== null;

  const ensurePath = () => {
    if (path || !isLinesInstalledFor("animation editor's root path")) return path;
    path = createLines({
      name: 'animationEditorRootPath',
      backend: 'THIN',
      color: PATH_COLOR,
      opacity: 0.95,
      persistent: true,
      attach: { to: 'PARENT', parent: guides },
    });
    path.setVisible(false);
    return path;
  };

  /** A loop's path from its start to its end, sampled at the curve's keys, and a tick at its start */
  const writeLoop = (
    writer: ReturnType<LineObject['beginWrite']>,
    loop: number,
    range: TimelineRange
  ) => {
    const motion = travel.getMotion()!;
    travel.getLoopPlace(loop, range, loopPlace);
    travel.readPathPoint(loopPlace, range.start, before);
    // Across the way it starts
    const nx = Math.cos(loopPlace.yaw);
    const nz = -Math.sin(loopPlace.yaw);
    writer.segment(
      before[0] - nx * LOOP_TICK,
      PATH_HEIGHT,
      before[1] - nz * LOOP_TICK,
      before[0] + nx * LOOP_TICK,
      PATH_HEIGHT,
      before[1] + nz * LOOP_TICK
    );
    const { times } = motion;
    const lineTo = (time: number) => {
      travel.readPathPoint(loopPlace, time, point);
      writer.segment(before[0], PATH_HEIGHT, before[1], point[0], PATH_HEIGHT, point[1]);
      before[0] = point[0];
      before[1] = point[1];
    };
    for (let k = 0; k < times.length; k++) {
      if (times[k] > range.start && times[k] < range.end) lineTo(times[k]);
    }
    lineTo(range.end);
  };

  const writePath = (range: TimelineRange) => {
    const isShown = settings.hasPath && canTravel();
    const loops = travel.getPathLoops();
    const loop = isTravelling ? travel.getLoop() : 0;
    if (
      !isPathStale &&
      written.isShown === isShown &&
      written.loop === loop &&
      written.first === loops.first &&
      written.last === loops.last &&
      written.start === range.start &&
      written.end === range.end
    ) {
      return;
    }
    isPathStale = false;
    Object.assign(written, { loop, ...loops, start: range.start, end: range.end, isShown });
    const line = isShown ? ensurePath() : path;
    if (!line) return;
    const writer = line.beginWrite();
    if (isShown) {
      // In place: where it would go from where it stands
      const first = isTravelling ? loops.first : 0;
      const last = isTravelling ? loops.last : 0;
      for (let at = first; at <= last; at++) writeLoop(writer, at, range);
    }
    line.endWrite();
    line.setVisible(line.segmentCount > 0);
  };

  const placeMover = (x: number, z: number, yaw: number) => {
    mover.position.set(x, 0, z);
    mover.rotation.set(0, yaw, 0);
  };

  const reset = () => {
    travel.reset();
    hasBody = false;
    placeMover(0, 0, 0);
    isPathStale = true;
  };

  return {
    setClip: (clip, data) => {
      isSkinned = Boolean(data?.skeletons.length);
      const animation = clip && getImportedAnimation(clip.importId);
      const found = animation?.clips.find(({ name }) => name === clip!.name);
      let motion: ClipRootMotion | null = null;
      let pivot = { x: 0, z: 0 };
      if (animation && found) {
        motion = getClipRootMotion(found.buffer, animation.rig);
        if (!hasRootMotion(motion)) motion = null;
        else if (data) pivot = getRestPivot(data.rig, getClipRootName(found.buffer, animation.rig));
      }
      travel.setMotion(motion, pivot);
      reset();
      return motion;
    },
    getMotion: travel.getMotion,
    canTravel,
    setTravelling: (next) => {
      isTravelling = next;
      reset();
    },
    isTravelling: () => isTravelling,
    setSettings: (next) => {
      settings = next;
      isPathStale = true;
    },
    reset,
    placeBody: (place) => {
      if (!place) {
        if (hasBody) reset();
        return;
      }
      hasBody = true;
      placeMover(place.x, place.z, place.yaw);
      mover.position.y = place.y;
    },
    update: (time, loops, range) => {
      const isMoving = isTravelling && canTravel();
      if (isMoving) {
        travel.addLoops(loops, range);
        travel.placeRoot(time, root);
        placeMover(root.x, root.z, root.yaw);
      }
      writePath(range);
    },
    follow: () => {
      mover.updateWorldMatrix(true, false);
      worldPosition.setFromMatrixPosition(mover.matrixWorld);
      setStageFocus(worldPosition.x, worldPosition.z);
      const isFollowing = settings.isFollowing && (hasBody || (isTravelling && canTravel()));
      const viewCam = opts.getViewCam();
      if (!viewCam) return;
      viewCam.setOffset(isFollowing ? worldPosition.x : 0, 0, isFollowing ? worldPosition.z : 0);
      const { target } = viewCam.controls;
      setGroundCenter(target.x, target.z);
    },
  };
};
