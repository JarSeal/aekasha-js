// The pose modifiers' overlay (p401 Phase 4, D15): the modifiers the Animation section's toggles
// turn on, drawn in the scene by `drawModifierDebug` (`_dbg__ModifierDebugDraw.ts`). The section is
// in both windows that show an animated instance (the Character state window, whose gizmos the
// character feature draws and can't import animation's for: it hosts the section; and the animated
// instance window), so its toggles are the hook's switches in both; an app's are the public
// `setPoseModifierDebugDraw` (`debug/PoseModifierDebugDraw.ts`, p401 Phase 5), the same switches.
// Per instance its own lines (made at its first toggle, disposed with its last, at a scene change,
// or when its graph goes or is replaced: a modifier's index is its graph's), so a frozen window's
// instance keeps its moment while the others go on. Refilled at `APP_RENDER_SYNC`'s `DEBUG_DRAW`
// (after the animation and the bone sockets) in the default world while any is drawn.
import { markDebugHelper } from '../../../debug/Profiler';
import { getECSWorld, type ECSWorld } from '../../../kernel/ecs/ECS';
import { ComponentType } from '../../../kernel/ecs/ECSCoreComponents';
import { APP_RENDER_SYNC_ORDER, ECSSystemStage } from '../../../kernel/loop/SystemStages';
import { registerOnAllSceneEnters } from '../../../kernel/scene/Scene';
import { lwarn } from '../../../utils/Logger';
import { isLinesInstalledFor } from '../../lines/Lines';
import type { AnimGraphInstance } from '../graph/AnimGraphSeam';
import {
  createModifierDebugLines,
  drawModifierDebug,
  type ModifierDebugLines,
  type ModifierDebugSpace,
} from './_dbg__ModifierDebugDraw';

const SYSTEM_ID = 'animationModifierOverlay';
const TOOL_NAME = 'pose modifier draw';

/** An instance's drawn modifiers: by index into the graph they were turned on for */
type DrawnInstance = {
  graph: AnimGraphInstance;
  modifiers: Set<number>;
  lines: ModifierDebugLines;
  isFrozen: boolean;
};

const drawn = new Map<number, DrawnInstance>();
let isSystemAdded = false;

/** The scene's world is the drawing's space */
const IDENTITY = Float64Array.of(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1);
const space: ModifierDebugSpace = { rigToWorld: IDENTITY, worldToSpace: IDENTITY };

const forget = (entityId: number) => {
  const entry = drawn.get(entityId);
  if (!entry) return;
  entry.lines.dispose();
  drawn.delete(entityId);
};

/** The instance's graph, when it's still the one its modifiers were turned on for */
const isCurrent = (world: ECSWorld, entityId: number, entry: DrawnInstance) =>
  world.isAlive(entityId) &&
  world.getComponent(entityId, ComponentType.ANIMATION)?.graph === entry.graph;

/** Refills an instance's lines; false when it or its graph is gone */
const refillInstance = (world: ECSWorld, entityId: number, entry: DrawnInstance) => {
  if (!isCurrent(world, entityId, entry)) return false;
  const data = world.getComponent(entityId, ComponentType.ANIMATION)!;
  const frame = data.skinFrame;
  frame.updateWorldMatrix(true, false);
  space.rigToWorld = frame.matrixWorld.elements;
  const writers = entry.lines.beginWrite();
  for (const m of entry.modifiers) drawModifierDebug(data, m, space, writers);
  entry.lines.endWrite();
  return true;
};

const syncSystem = () => {
  const world = getECSWorld();
  if (drawn.size && !isSystemAdded) {
    world.addSystem(
      ECSSystemStage.APP_RENDER_SYNC,
      SYSTEM_ID,
      refill,
      APP_RENDER_SYNC_ORDER.DEBUG_DRAW
    );
    isSystemAdded = true;
  } else if (!drawn.size && isSystemAdded) {
    world.removeSystem(SYSTEM_ID);
    isSystemAdded = false;
  }
};

/** Refills the drawn instances (the overlay's system) */
function refill(world: ECSWorld) {
  let isChanged = false;
  for (const [entityId, entry] of drawn) {
    if (entry.isFrozen) continue;
    if (!refillInstance(world, entityId, entry)) {
      forget(entityId);
      isChanged = true;
    }
  }
  if (isChanged) syncSystem();
}

/**
 * Whether the overlay can draw (the lines feature is installed; logs once when not).
 * @internal
 */
export const canDrawModifiers = () => isLinesInstalledFor(TOOL_NAME);

/**
 * Whether an instance's pose modifier `m` is drawn (in the default world).
 * @internal
 */
export const isModifierDrawn = (entityId: number, m: number) => {
  const entry = drawn.get(entityId);
  const world = getECSWorld();
  return !!entry && entry.modifiers.has(m) && isCurrent(world, entityId, entry);
};

/**
 * Draws an instance's pose modifier `m` or stops drawing it: its graph's, as the instance has it
 * now.
 * @internal
 */
export const setModifierDrawn = (entityId: number, m: number, isDrawn: boolean) => {
  const world = getECSWorld();
  const graph = world.getComponent(entityId, ComponentType.ANIMATION)?.graph;
  let entry = drawn.get(entityId);
  if (entry && entry.graph !== graph) {
    forget(entityId);
    entry = undefined;
  }
  if (isDrawn) {
    if (!graph?.modifiers[m] || !canDrawModifiers()) return;
    if (!entry) {
      const lines = createModifierDebugLines({
        name: `animationModifiers_${entityId}`,
        attach: { to: 'ROOT_SCENE' },
      });
      for (const { object3D } of lines.objects) markDebugHelper(object3D);
      entry = { graph, modifiers: new Set(), lines, isFrozen: false };
      drawn.set(entityId, entry);
    }
    entry.modifiers.add(m);
  } else if (entry) {
    entry.modifiers.delete(m);
    if (!entry.modifiers.size) forget(entityId);
  }
  // Drawn at once: a paused app runs no systems
  if (entry && drawn.has(entityId) && !entry.isFrozen) refillInstance(world, entityId, entry);
  syncSystem();
};

/**
 * `setPoseModifierDebugDraw`'s implementation (`debug/PoseModifierDebugDraw.ts`, the thin entry on
 * `aekasha/debug`): every modifier of the instance's graph, or the one at `modifier`. An entity
 * without a graph, or an index it hasn't, is warned and changes nothing.
 * @internal
 */
export const _setPoseModifierDebugDraw = (
  entityId: number,
  isDrawn: boolean,
  modifier: number | undefined
) => {
  const world = getECSWorld();
  const graph = world.isAlive(entityId)
    ? world.getComponent(entityId, ComponentType.ANIMATION)?.graph
    : null;
  if (!graph) {
    lwarn(`setPoseModifierDebugDraw: entity ${entityId} is no animated instance on a graph`);
    return;
  }
  const count = graph.modifiers.length;
  if (modifier !== undefined) {
    if (!Number.isInteger(modifier) || modifier < 0 || modifier >= count) {
      lwarn(
        `setPoseModifierDebugDraw: entity ${entityId}'s graph has no modifier ${modifier} (it has ${count})`
      );
      return;
    }
    setModifierDrawn(entityId, modifier, isDrawn);
    return;
  }
  for (let m = 0; m < count; m++) setModifierDrawn(entityId, m, isDrawn);
};

/**
 * Holds an instance's drawn modifiers at their last frame (its window frozen) or lets them go on.
 * @internal
 */
export const setModifierDrawFrozen = (entityId: number, isFrozen: boolean) => {
  const entry = drawn.get(entityId);
  if (entry) entry.isFrozen = isFrozen;
};

/**
 * Forgets the drawn modifiers at every scene change (their entities are the previous scene's).
 * @internal
 */
export const installModifierDebugOverlay = () => {
  registerOnAllSceneEnters(SYSTEM_ID, () => {
    for (const entityId of [...drawn.keys()]) forget(entityId);
    syncSystem();
  });
};
