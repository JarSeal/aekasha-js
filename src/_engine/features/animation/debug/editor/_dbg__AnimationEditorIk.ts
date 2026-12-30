// p401 Phase 4, p403 Phase 2 (a target on a socket)
/**
 * The animation editor's IK: the graph sandbox's targets held on the stage and its pose modifiers
 * drawn there.
 *
 * - **The targets** (`_dbg__SandboxTargets.ts`, the Graph tab's IK targets folder): each one on is
 *   a point on the stage (in the turntable's space: it turns with the model, and stays where it is
 *   while the body walks off), written into the running graph before each evaluation as a place in
 *   the world (`setAnimationTarget`, a `TRANSFORM` target with its turn). Off, the graph's slot is
 *   left as it was (unset, or the link's moment's); turned off, it's unset. A target turned on the
 *   first time starts where the first modifier reading it reaches with its end (a chain's tip).
 * - **A target on a socket:** a socket of the model's rig JSON (the project's, as the
 *   item at a socket's, not the suspended scene's) with an offset in its frame, written as a bone
 *   target of the instance (the socket's offset × its own): the pose moves it. Written when it
 *   changes or another graph instance runs, not each frame; its point drawn where it was read.
 * - **The drag:** a press within `GRAB_PX` of a target's point grabs it before the camera's
 *   controls see the press, and moves it in the plane through it facing the camera; let go, it's
 *   saved. A target's point is drawn (a small cross and three rings) while it's on.
 * - **The draw:** the Graph tab's Animation section's Draw toggles (`modifierDraw`, by graph id, for
 *   the visit) draw the running graph's modifiers by `drawModifierDebug` into the stage's overlay
 *   group, as the skeleton.
 *
 * The preview's world runs no systems: the view calls `writeTargets` before each evaluation (the
 * sandbox's `beforeEvaluate`) and `update` once the model is posed.
 */
import * as THREE from 'three/webgpu';
import { isLinesInstalledFor } from '../../../lines/Lines';
import type { AnimGraphInstance } from '../../graph/AnimGraphSeam';
import { getAnimationTarget, setAnimationTarget } from '../../graph/AnimTargetApi';
import { IK_SOLVE } from '../../graph/PoseIK';
import type { ModifierDrawControls } from '../_dbg__AnimationSection';
import {
  createModifierDebugLines,
  drawModifierDebug,
  type ModifierDebugLines,
  type ModifierDebugSpace,
} from '../_dbg__ModifierDebugDraw';
import type { SandboxInstance } from './_dbg__AnimationEditorGraphState';
import type { ModelSocket } from './_dbg__AnimationEditorSocketItem';
import {
  type SandboxTarget,
  type SandboxTargets,
  writeSandboxTarget,
} from './_dbg__SandboxTargets';

/** A press this near a target's point, in pixels, grabs it */
const GRAB_PX = 14;
/** A target's point: its cross' half and its rings' radius, metres */
const POINT_HALF = 0.03;
const RING_RADIUS = 0.05;
const RING_SEGMENTS = 16;
/** Where a target with no modifier to start from starts: in front of the model at this height
 * share of its rest height */
const FRONT = 0.4;
const HEIGHT_SHARE = 0.6;
const DEGREES = Math.PI / 180;

type XYZ = { x: number; y: number; z: number };

export type EditorIkOpts = {
  /** The stage's overlay group: the targets' space, and where the lines go */
  group: THREE.Object3D;
  canvas: HTMLElement;
  getCamera: () => THREE.PerspectiveCamera | null;
  /** The running graph's instance, null while none runs */
  getInstance: () => SandboxInstance | null;
  /** The model's graph's id, null without one */
  getGraphId: () => string | null;
  /** The saved targets, edited in place */
  getTargets: () => SandboxTargets;
  /** The model's sockets (its rig JSON's, by bone) */
  getSockets: () => readonly ModelSocket[];
  /** A target changed: saved with `last`, and the drawer refreshed */
  onChange: (last: boolean) => void;
};

export type EditorIk = {
  /** The Graph tab's section's Draw toggles */
  modifierDraw: ModifierDrawControls;
  /** A target of the model's graph as held, undefined for one never turned on */
  getTarget: (name: string) => SandboxTarget | undefined;
  /** Turns a target on (where it was, else where its modifier reaches) or off (unset) */
  setOn: (name: string, isOn: boolean) => void;
  /** Moves or turns a target; saved with `last` */
  setTarget: (name: string, changes: Partial<SandboxTarget>, last: boolean) => void;
  /** Puts a target where the first modifier reading it reaches now */
  putAtEnd: (name: string) => void;
  /** The model's sockets a target can be on */
  getSockets: () => readonly ModelSocket[];
  /** Writes the targets on into the running graph: before each evaluation */
  writeTargets: () => void;
  /** Draws the modifiers drawn and the targets on, as the model is posed now */
  update: () => void;
  /** Listens to the pointer while the view is entered */
  setActive: (isActive: boolean) => void;
};

const point = new THREE.Vector3();
const turn = new THREE.Quaternion();
const targetTurn = new THREE.Quaternion();
const euler = new THREE.Euler();
const ndc = new THREE.Vector2();
const raycaster = new THREE.Raycaster();
const plane = new THREE.Plane();
const toGroup = new THREE.Matrix4();
const matrix = new THREE.Matrix4();
const offsetMatrix = new THREE.Matrix4();
const scale = new THREE.Vector3();
/** Where a socket target was last read, in the world */
const read = { x: 0, y: 0, z: 0 };

/** A socket's offset × a target's own in its frame, as one offset (`BoneSocketOffset`'s form) */
const composeOffset = (
  { def }: ModelSocket,
  { position: p, rotation: r }: SandboxTarget['offset']
) => {
  const at = def.position ?? { x: 0, y: 0, z: 0 };
  const angles = def.rotation ?? { x: 0, y: 0, z: 0 };
  const size = def.scale ?? 1;
  matrix.compose(
    point.set(at.x, at.y, at.z),
    turn.setFromEuler(euler.set(angles.x * DEGREES, angles.y * DEGREES, angles.z * DEGREES)),
    scale.set(size, size, size)
  );
  offsetMatrix.compose(
    point.set(p.x, p.y, p.z),
    turn.setFromEuler(euler.set(r.x * DEGREES, r.y * DEGREES, r.z * DEGREES)),
    scale.set(1, 1, 1)
  );
  matrix.multiply(offsetMatrix).decompose(point, turn, scale);
  euler.setFromQuaternion(turn);
  return {
    position: { x: point.x, y: point.y, z: point.z },
    rotation: { x: euler.x / DEGREES, y: euler.y / DEGREES, z: euler.z / DEGREES },
    scale: scale.x,
  };
};

/** Where the first modifier reading the target reaches in the rig's space: a two-bone limb's end,
 * a chain's tip; null without one */
const writeReach = ({ data }: SandboxInstance, name: string, out: THREE.Vector3) => {
  const graph = data.graph!;
  const t = graph.graph.targetIndex.get(name);
  const modifier = graph.modifiers.find(({ modifier: m }) => m.target === t && m.target >= 0);
  if (!modifier) return false;
  const { bones, solve } = modifier;
  const end = bones[bones.length - 1];
  matrix.fromArray(data.worldMatrices, end * 16);
  if (modifier.modifier.typeName === 'CHAIN_IK' && solve) {
    out.set(solve[IK_SOLVE.TIP_X], solve[IK_SOLVE.TIP_Y], solve[IK_SOLVE.TIP_Z]);
  } else out.set(0, 0, 0);
  out.applyMatrix4(matrix);
  return true;
};

/** Creates the editor's IK (see the file comment). */
export const createEditorIk = (opts: EditorIkOpts): EditorIk => {
  let lines: ModifierDebugLines | null = null;
  /** The modifiers drawn, by graph id */
  const drawn = new Map<string, Set<number>>();
  let drag: { name: string; pointerId: number } | null = null;
  /** Each socket target's last write, by name: the graph instance it went into (written again for
   * another, and after a change) */
  const socketWrites = new Map<string, AnimGraphInstance>();
  const space: ModifierDebugSpace = {
    rigToWorld: new THREE.Matrix4().elements,
    worldToSpace: new THREE.Matrix4().elements,
  };
  /** The world target written each frame (no allocation a frame): a transform, and a point */
  const written = {
    position: { x: 0, y: 0, z: 0 },
    rotation: { x: 0, y: 0, z: 0, w: 1 },
  };
  const writtenPoint = { position: written.position };

  const canDraw = () => isLinesInstalledFor("animation editor's IK");
  const getGraphTargets = () => opts.getTargets()[opts.getGraphId() ?? ''];
  const getDrawn = () => {
    const id = opts.getGraphId() ?? '';
    let set = drawn.get(id);
    if (!set) drawn.set(id, (set = new Set()));
    return set;
  };

  /** A point of the stage (the group's space) into the world */
  const toWorld = (at: XYZ, out: THREE.Vector3) => {
    opts.group.updateWorldMatrix(true, false);
    return out.set(at.x, at.y, at.z).applyMatrix4(opts.group.matrixWorld);
  };

  /** Where a target turned on the first time starts, on the stage */
  const getStart = (name: string): XYZ => {
    const instance = opts.getInstance();
    opts.group.updateWorldMatrix(true, false);
    toGroup.copy(opts.group.matrixWorld).invert();
    if (instance) {
      const frame = instance.data.skinFrame;
      frame.updateWorldMatrix(true, false);
      if (writeReach(instance, name, point)) {
        point.applyMatrix4(frame.matrixWorld).applyMatrix4(toGroup);
      } else {
        point.set(0, instance.data.restHeight * HEIGHT_SHARE, FRONT);
        point.applyMatrix4(frame.matrixWorld).applyMatrix4(toGroup);
      }
      return { x: point.x, y: point.y, z: point.z };
    }
    return { x: 0, y: 1, z: FRONT };
  };

  const unset = (name: string) => {
    const instance = opts.getInstance();
    const t = instance?.data.graph?.graph.targetIndex.get(name);
    if (!instance || t === undefined) return;
    setAnimationTarget(instance.entityId, name, null, instance.world);
  };

  const setTarget = (name: string, changes: Partial<SandboxTarget>, last: boolean) => {
    const id = opts.getGraphId();
    if (!id) return;
    const target = writeSandboxTarget(opts.getTargets(), id, name, changes, getStart(name));
    socketWrites.delete(name);
    // Off a socket: unset until the stage's place is written (a POINT's stays put meanwhile)
    if (changes.socket === null && target.isOn) unset(name);
    opts.onChange(last);
  };

  /** A target on a socket into the graph as a bone of its instance; a socket the model lacks
   * unsets it */
  const writeSocketTarget = (instance: SandboxInstance, name: string, target: SandboxTarget) => {
    const graph = instance.data.graph!;
    if (socketWrites.get(name) === graph) return;
    socketWrites.set(name, graph);
    const socket = opts.getSockets().find((found) => found.name === target.socket);
    const { entityId, world } = instance;
    if (!socket) {
      setAnimationTarget(entityId, name, null, world);
      return;
    }
    const offset = composeOffset(socket, target.offset);
    setAnimationTarget(entityId, name, { bone: socket.bone, offset }, world);
  };

  // --- The drag ---

  /** A target's point on the canvas, in pixels; false behind the camera */
  const project = (camera: THREE.PerspectiveCamera, at: XYZ, out: THREE.Vector2) => {
    toWorld(at, point).project(camera);
    if (point.z > 1) return false;
    out.set(
      ((point.x + 1) / 2) * opts.canvas.clientWidth,
      ((1 - point.y) / 2) * opts.canvas.clientHeight
    );
    return true;
  };

  /** The target on nearest the pointer within `GRAB_PX`, null for none */
  const findAt = (x: number, y: number) => {
    const camera = opts.getCamera();
    const targets = getGraphTargets();
    if (!camera || !targets || !opts.getInstance()) return null;
    let found: string | null = null;
    let nearest = GRAB_PX;
    for (const [name, target] of Object.entries(targets)) {
      if (!target.isOn || target.socket || !project(camera, target.position, ndc)) continue;
      const distance = Math.hypot(ndc.x - x, ndc.y - y);
      if (distance <= nearest) {
        nearest = distance;
        found = name;
      }
    }
    return found;
  };

  /** The pointer's ray onto the drag's plane, on the stage; null past it */
  const readDragPoint = (e: PointerEvent): XYZ | null => {
    const camera = opts.getCamera();
    if (!camera) return null;
    ndc.set(
      (e.offsetX / opts.canvas.clientWidth) * 2 - 1,
      1 - (e.offsetY / opts.canvas.clientHeight) * 2
    );
    raycaster.setFromCamera(ndc, camera);
    if (!raycaster.ray.intersectPlane(plane, point)) return null;
    opts.group.updateWorldMatrix(true, false);
    point.applyMatrix4(toGroup.copy(opts.group.matrixWorld).invert());
    return { x: point.x, y: point.y, z: point.z };
  };

  const listeners: Record<string, (e: PointerEvent) => void> = {
    pointerdown: (e) => {
      if (e.button !== 0 || !e.isPrimary) return;
      const name = findAt(e.offsetX, e.offsetY);
      const camera = opts.getCamera();
      const target = name ? getGraphTargets()?.[name] : undefined;
      if (!name || !camera || !target) return;
      // Before the camera's controls and the skeleton's pick see it
      e.stopImmediatePropagation();
      e.preventDefault();
      camera.getWorldDirection(point);
      plane.setFromNormalAndCoplanarPoint(point, toWorld(target.position, new THREE.Vector3()));
      drag = { name, pointerId: e.pointerId };
      opts.canvas.setPointerCapture(e.pointerId);
      opts.canvas.style.cursor = 'grabbing';
    },
    pointermove: (e) => {
      if (!drag) {
        if (e.buttons === 0) {
          opts.canvas.style.cursor = findAt(e.offsetX, e.offsetY) ? 'grab' : '';
        }
        return;
      }
      if (e.pointerId !== drag.pointerId) return;
      e.stopImmediatePropagation();
      const at = readDragPoint(e);
      if (at) setTarget(drag.name, { position: at }, false);
    },
    pointerup: (e) => {
      if (!drag || e.pointerId !== drag.pointerId) return;
      e.stopImmediatePropagation();
      const { name } = drag;
      drag = null;
      opts.canvas.style.cursor = '';
      if (opts.canvas.hasPointerCapture(e.pointerId))
        opts.canvas.releasePointerCapture(e.pointerId);
      setTarget(name, {}, true);
    },
    pointercancel: () => {
      drag = null;
      opts.canvas.style.cursor = '';
    },
  };

  // --- The draw ---

  /** A target's point: a cross and three rings */
  const writePoint = (writer: ReturnType<ModifierDebugLines['beginWrite']>['target'], at: XYZ) => {
    const { x, y, z } = at;
    writer.segment(x - POINT_HALF, y, z, x + POINT_HALF, y, z);
    writer.segment(x, y - POINT_HALF, z, x, y + POINT_HALF, z);
    writer.segment(x, y, z - POINT_HALF, x, y, z + POINT_HALF);
    for (let axis = 0; axis < 3; axis++) {
      for (let i = 0; i < RING_SEGMENTS; i++) {
        const a = (2 * Math.PI * i) / RING_SEGMENTS;
        const b = (2 * Math.PI * (i + 1)) / RING_SEGMENTS;
        const [ca, sa, cb, sb] = [Math.cos(a), Math.sin(a), Math.cos(b), Math.sin(b)].map(
          (v) => v * RING_RADIUS
        );
        if (axis === 0) writer.segment(x, y + ca, z + sa, x, y + cb, z + sb);
        else if (axis === 1) writer.segment(x + ca, y, z + sa, x + cb, y, z + sb);
        else writer.segment(x + ca, y + sa, z, x + cb, y + sb, z);
      }
    }
  };

  const update = () => {
    const instance = opts.getInstance();
    const targets = getGraphTargets();
    const set = getDrawn();
    const hasAny =
      instance && (set.size > 0 || Object.values(targets ?? {}).some(({ isOn }) => isOn));
    if (!lines) {
      if (!hasAny || !canDraw()) return;
      lines = createModifierDebugLines({
        name: 'animationEditorModifiers',
        attach: { to: 'PARENT', parent: opts.group },
      });
    }
    const writers = lines.beginWrite();
    if (hasAny) {
      const frame = instance.data.skinFrame;
      frame.updateWorldMatrix(true, false);
      opts.group.updateWorldMatrix(true, false);
      space.rigToWorld = frame.matrixWorld.elements;
      space.worldToSpace = toGroup.copy(opts.group.matrixWorld).invert().elements;
      const count = instance.data.graph!.modifiers.length;
      for (const m of set) if (m < count) drawModifierDebug(instance.data, m, space, writers);
      const declared = instance.data.graph!.graph.targetIndex;
      for (const [name, target] of Object.entries(targets ?? {})) {
        if (!target.isOn || !declared.has(name)) continue;
        if (!target.socket) writePoint(writers.target, target.position);
        else if (getAnimationTarget(instance.entityId, name, read, instance.world)) {
          // Where the pose put it, into the stage's space
          point.set(read.x, read.y, read.z).applyMatrix4(toGroup);
          writePoint(writers.target, point);
        }
      }
    }
    lines.endWrite();
  };

  return {
    modifierDraw: {
      canDraw,
      isDrawn: (m) => getDrawn().has(m),
      setDrawn: (m, isDrawn) => {
        const set = getDrawn();
        if (isDrawn) set.add(m);
        else set.delete(m);
        update();
      },
    },
    getTarget: (name) => getGraphTargets()?.[name],
    setOn: (name, isOn) => {
      setTarget(name, { isOn }, true);
      if (!isOn) unset(name);
    },
    getSockets: opts.getSockets,
    setTarget,
    putAtEnd: (name) => setTarget(name, { position: getStart(name) }, true),
    writeTargets: () => {
      const instance = opts.getInstance();
      const targets = getGraphTargets();
      const graph = instance?.data.graph;
      if (!instance || !targets || !graph) return;
      opts.group.updateWorldMatrix(true, false);
      opts.group.getWorldQuaternion(turn);
      for (const { name, isTransform } of graph.graph.targets) {
        const target = targets[name];
        if (!target?.isOn) continue;
        if (target.socket) {
          writeSocketTarget(instance, name, target);
          continue;
        }
        toWorld(target.position, point);
        written.position.x = point.x;
        written.position.y = point.y;
        written.position.z = point.z;
        const { x, y, z } = target.rotation;
        const q = targetTurn
          .setFromEuler(euler.set(x * DEGREES, y * DEGREES, z * DEGREES))
          .premultiply(turn);
        written.rotation.x = q.x;
        written.rotation.y = q.y;
        written.rotation.z = q.z;
        written.rotation.w = q.w;
        setAnimationTarget(
          instance.entityId,
          name,
          isTransform ? written : writtenPoint,
          instance.world
        );
      }
    },
    update,
    setActive: (isActive) => {
      drag = null;
      opts.canvas.style.cursor = '';
      for (const [type, listener] of Object.entries(listeners)) {
        // Captured: a press on a target's point is the drag's, not the camera's
        if (isActive) opts.canvas.addEventListener(type, listener as EventListener, true);
        else opts.canvas.removeEventListener(type, listener as EventListener, true);
      }
    },
  };
};
