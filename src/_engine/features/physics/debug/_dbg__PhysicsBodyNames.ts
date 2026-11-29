// p394 D4: the Physics API tab's bodies' names overlay: each physics entity of the default world
// (with colliders in the world: a REMOVED tier's are out) labelled with its name (its fixed app id,
// else its Object3D's name, else `#<id>`) and its state (awake, sleeping, kinematic, fixed, disabled,
// or its physics tier), in the wireframes' colour for that state (lightened for the plate), in
// debug text, below its point (the Entity names overlay's labels are above it): the ones in the
// active camera's view within 50 m, the first 512. Drawn from the debug text's frame callback (the
// frame's final poses; while the app loop is paused too). On MAIN_THREAD the state is the body's
// `*Sync` getters; on WORKER_THREAD the debug-state buffer's flags, the bodies tracked beside the
// wireframes' (`_setExtraTrackedBodies`; without `lines()` the wireframes' system, which sends
// the tracking, isn't installed, so the state reads "?").
import * as THREE from 'three/webgpu';
import { addDebugTextOverlay, drawDebugText } from '../../../debug/DebugText';
import {
  isInDebugTextView,
  toDebugTextColor,
  updateDebugTextView,
} from '../../../debug/_dbg__DebugTextView';
import { DEFAULT_ECS_WORLD_ID, ECSWorld } from '../../../kernel/ecs/ECS';
import { ComponentType } from '../../../kernel/ecs/ECSCoreComponents';
import { DebugBodyFlag } from '../PhysicsDebugStateBuffer';
import { getPhysicsState } from '../PhysicsState';
import type { RigidBodyAPI } from '../types/PhysicsBodyTypes';
import {
  _getTrackedBodyFlags,
  _setExtraTrackedBodies,
  getWireframeColors,
  type WireframeColorState,
} from './_dbg__PhysicsDebugDraw';

/** Labels drawn a frame at most */
export const BODY_NAMES_MAX_LABELS = 512;
/** How far from the camera a body is labelled, in metres */
export const BODY_NAMES_RADIUS = 50;

/** A body's state as the overlay names it: a wireframe colour state, or not known yet */
export type BodyNameState = Exclude<WireframeColorState, 'sensor'> | 'unknown';

const STATE_WORDS: Record<BodyNameState, string> = {
  tierDisabled: 'tier: disabled',
  tierStatic: 'tier: static',
  disabled: 'disabled',
  sleeping: 'sleeping',
  kinematic: 'kinematic',
  fixed: 'fixed',
  awake: 'awake',
  unknown: '?',
};
const UNKNOWN_COLOR = 0xa8a8a8;

/**
 * A physics entity's state for its label: its tier (a STATIC or DISABLED one), else its body's
 * (MAIN_THREAD: its getters; WORKER_THREAD: the tracked flags, `unknown` until written).
 */
export const getBodyNameState = (
  world: ECSWorld,
  entityId: number,
  body: RigidBodyAPI | undefined,
  isWorker: boolean
): BodyNameState => {
  const tier = world.getComponent(entityId, ComponentType.PHYSICS_SIM_TIER)?.tier;
  if (tier === 'DISABLED') return 'tierDisabled';
  if (tier === 'STATIC') return 'tierStatic';
  // Colliders without a body are as static as a fixed one
  if (!body) return 'fixed';
  if (isWorker) {
    const flags = _getTrackedBodyFlags(body.id);
    if (!(flags & DebugBodyFlag.VALID)) return 'unknown';
    if (!(flags & DebugBodyFlag.ENABLED)) return 'disabled';
    if (flags & DebugBodyFlag.SLEEPING) return 'sleeping';
    if (flags & DebugBodyFlag.KINEMATIC) return 'kinematic';
    if (flags & DebugBodyFlag.FIXED) return 'fixed';
    return 'awake';
  }
  if (!body.isEnabledSync()) return 'disabled';
  if (body.isSleepingSync()) return 'sleeping';
  if (body.isKinematicSync()) return 'kinematic';
  if (body.isFixedSync()) return 'fixed';
  return 'awake';
};

/** A label's text per entity, made again only when its name or state changed */
type CachedLabel = { name: string; state: BodyNameState; text: string };
const labels = new Map<number, CachedLabel>();
const LABELS_MAX = 4096;

const getLabel = (entityId: number, name: string, state: BodyNameState) => {
  const cached = labels.get(entityId);
  if (cached && cached.name === name && cached.state === state) return cached.text;
  if (!cached && labels.size >= LABELS_MAX) labels.clear();
  const text = `${name}\n${STATE_WORDS[state]}`;
  labels.set(entityId, { name, state, text });
  return text;
};

/** `#<id>` per entity id, made once */
const idNames = new Map<number, string>();
const getName = (world: ECSWorld, entityId: number, object: THREE.Object3D | undefined) => {
  const appId = world.getComponent(entityId, ComponentType.APP_ID);
  if (appId?.isFixed) return appId.id;
  if (object?.name) return object.name;
  let name = idNames.get(entityId);
  if (name === undefined) {
    if (idNames.size >= LABELS_MAX) idNames.clear();
    name = `#${entityId}`;
    idNames.set(entityId, name);
  }
  return name;
};

const position = new THREE.Vector3();
const textOpts = { size: 11, anchor: 'TOP_CENTER' as const, color: 0xffffff };
/** WORKER_THREAD: the tracked set's size and hash (its body ids in storage order) */
let trackedCount = -1;
let trackedHash = 0;
let removeOverlay: (() => void) | null = null;
let isShown = false;

/** Tracks every body of the default world's physics entities (WORKER_THREAD), sending the set
 * again only when it changed (a count and a hash of the ids: no list made per frame) */
const updateTracking = (world: ECSWorld) => {
  const storage = world.getStorage(ComponentType.COLLIDER);
  let count = 0;
  let hash = 0;
  for (const entityId of storage.keys()) {
    const body = world.getRigidBody(entityId);
    if (!body) continue;
    count++;
    hash = (Math.imul(hash, 31) + body.id) | 0;
  }
  if (count === trackedCount && hash === trackedHash) return;
  trackedCount = count;
  trackedHash = hash;
  const ids: number[] = [];
  for (const entityId of storage.keys()) {
    const body = world.getRigidBody(entityId);
    if (body) ids.push(body.id);
  }
  _setExtraTrackedBodies(ids);
};

/**
 * Draws the labels (the overlay's frame callback; the tests call it).
 * @returns the labels drawn
 */
export const drawBodyNames = () => {
  const world = ECSWorld.getWorld(DEFAULT_ECS_WORLD_ID);
  if (!world || !updateDebugTextView()) return 0;
  const isWorker = getPhysicsState().workerTarget === 'WORKER_THREAD';
  if (isWorker) updateTracking(world);
  const colors = getWireframeColors();
  let drawn = 0;
  for (const entityId of world.getStorage(ComponentType.COLLIDER).keys()) {
    if (drawn >= BODY_NAMES_MAX_LABELS) break;
    const object = world.getComponent(entityId, ComponentType.OBJECT3D)?.value;
    if (object) {
      object.updateWorldMatrix(true, false);
      position.setFromMatrixPosition(object.matrixWorld);
    } else {
      const transform = world.getComponent(entityId, ComponentType.TRANSFORM);
      if (!transform) continue;
      position.copy(transform.position);
    }
    if (!isInDebugTextView(position, BODY_NAMES_RADIUS)) continue;
    const state = getBodyNameState(world, entityId, world.getRigidBody(entityId), isWorker);
    textOpts.color = state === 'unknown' ? UNKNOWN_COLOR : toDebugTextColor(colors[state]);
    drawDebugText(position, getLabel(entityId, getName(world, entityId, object), state), textOpts);
    drawn++;
  }
  return drawn;
};

/** Whether the bodies' names are drawn. */
export const isBodyNamesShown = () => isShown;

/** Shows or hides the bodies' names (the tab's checkbox, and its saved value at registration). */
export const setBodyNamesShown = (shown: boolean) => {
  isShown = shown;
  if (shown && !removeOverlay) {
    removeOverlay = addDebugTextOverlay(drawBodyNames);
  } else if (!shown && removeOverlay) {
    removeOverlay();
    removeOverlay = null;
    // The wireframes' tracking alone again
    trackedCount = -1;
    _setExtraTrackedBodies([]);
  }
};
