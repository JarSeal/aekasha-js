// The skeleton overlay (p382 Phase 5): the skeletons of the scene's animated instances drawn over
// them (the lines and what's written into them: `_dbg__SkeletonLines.ts`), from the world matrix the
// skin is drawn by. A skinned mesh is bound at identity in the root, so its world matrix is the root's,
// unless an app moved the mesh in the root (a JSON character's visual, standing in for a presentation
// offset): the overlay follows the skin, as the eye does.
// The lines are made on the first show and kept (persistent: a scene change empties them, it doesn't
// dispose them), refilled at `APP_RENDER_SYNC`'s `DEBUG_DRAW` (after the animation and the culling) in
// the default world while anything is shown. Shown per instance (the Animation tab's rows) or for all
// of them.
import { markDebugHelper } from '../../../debug/Profiler';
import { getECSWorld } from '../../../kernel/ecs/ECS';
import { APP_RENDER_SYNC_ORDER, ECSSystemStage } from '../../../kernel/loop/SystemStages';
import { registerOnAllSceneEnters } from '../../../kernel/scene/Scene';
import { isLinesInstalledFor } from '../../lines/Lines';
import { getAnimationInstances } from '../AnimationSystem';
import type { AnimationData } from '../AnimationTypes';
import { resolveRigSockets } from '../BoneSockets';
import {
  createSkeletonLines,
  type SkeletonLines,
  writeSkeletonSegments,
  writeSocketSegments,
} from './_dbg__SkeletonLines';

const SYSTEM_ID = 'animationSkeletonOverlay';
const TOOL_NAME = 'skeleton overlay';

/**
 * The overlay's settings (the Animation tab's, saved there): every instance shown, on top of the
 * scene (no depth test), and the axis ticks' length in the root's space.
 * @internal
 */
export const skeletonOverlaySettings = { showAll: false, onTop: true, tickLength: 0.04 };

const shownEntities = new Set<number>();
let lines: SkeletonLines | null = null;
let isSystemAdded = false;

/** Each rig's sockets as an instance resolved them (the scene's data, so per instance) */
const instanceSockets = new WeakMap<AnimationData, ReturnType<typeof resolveRigSockets>>();

const getSockets = (data: AnimationData) => {
  let sockets = instanceSockets.get(data);
  if (!sockets) instanceSockets.set(data, (sockets = resolveRigSockets(data)));
  return sockets;
};

/** Refills the lines with the shown instances' skeletons (the overlay's system) */
const refill = () => {
  if (!lines) return;
  const writers = lines.beginWrite();
  const world = getECSWorld();
  const { entityIds, data } = getAnimationInstances(world);
  const { showAll, tickLength } = skeletonOverlaySettings;
  for (let i = 0; i < data.length; i++) {
    if (!showAll && !shownEntities.has(entityIds[i])) continue;
    // Where the skin is drawn: its first skinned mesh, moved in the root or not
    const frame = data[i].skinFrame;
    frame.updateWorldMatrix(true, false);
    const { elements } = frame.matrixWorld;
    writeSkeletonSegments(data[i], elements, tickLength, writers);
    writeSocketSegments(data[i], getSockets(data[i]), elements, tickLength, writers);
  }
  lines.endWrite();
};

const createOverlayLines = () => {
  const made = createSkeletonLines({
    name: 'animationSkeleton',
    attach: { to: 'ROOT_SCENE' },
    isOnTop: skeletonOverlaySettings.onTop,
  });
  for (const { object3D } of made.objects) markDebugHelper(object3D);
  return made;
};

/**
 * Whether the skeleton overlay can draw (the lines feature is installed; logs once when not).
 * @internal
 */
export const canShowSkeletons = () => isLinesInstalledFor(TOOL_NAME);

/**
 * Whether an instance's skeleton is shown by its own toggle.
 * @internal
 */
export const isSkeletonShown = (entityId: number) => shownEntities.has(entityId);

/**
 * Applies the settings and the shown instances: the lines made on the first show, their depth
 * test, the system added while anything is shown, else removed and the lines emptied.
 * @internal
 */
export const syncSkeletonOverlay = () => {
  const isShowing = skeletonOverlaySettings.showAll || shownEntities.size > 0;
  const world = getECSWorld();
  if (isShowing && !lines) {
    if (!canShowSkeletons()) return;
    lines = createOverlayLines();
  }
  if (lines) {
    lines.setOnTop(skeletonOverlaySettings.onTop);
    lines.setVisible(isShowing);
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

/**
 * Shows or hides an instance's skeleton (its row's toggle).
 * @internal
 */
export const setSkeletonShown = (entityId: number, isShown: boolean) => {
  if (isShown) shownEntities.add(entityId);
  else shownEntities.delete(entityId);
  syncSkeletonOverlay();
};

/**
 * Starts the overlay with the saved settings, and forgets the shown instances at every scene
 * change (their entities are the previous scene's).
 * @internal
 */
export const installSkeletonOverlay = () => {
  registerOnAllSceneEnters(SYSTEM_ID, () => {
    shownEntities.clear();
    syncSkeletonOverlay();
  });
  syncSkeletonOverlay();
};
