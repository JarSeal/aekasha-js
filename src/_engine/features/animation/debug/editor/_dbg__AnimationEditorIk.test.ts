import * as THREE from 'three/webgpu';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { DEFAULT_ECS_WORLD_ID, ECSWorld } from '../../../../kernel/ecs/ECS';
import { animationSystem, getAnimationInstances, setAnimationRuntime } from '../../AnimationSystem';
import type { AnimationData } from '../../AnimationTypes';
import { defineAnimGraph, setAnimationGraphAsync } from '../../graph/AnimGraphApi';
import { createGraphTestInstance, graphTestRuntime } from '../../graph/AnimGraphTestRig';
import { MODIFIER_VALUE, TARGET, TARGET_FLOATS, TARGET_SOURCE } from '../../graph/AnimGraphSeam';
import { getAnimationTarget } from '../../graph/AnimTargetApi';
import { createEditorIk, type EditorIkOpts } from './_dbg__AnimationEditorIk';
import type { SandboxTargets } from './_dbg__SandboxTargets';

// p401 Phase 4: the sandbox's IK targets held on the stage and dragged there

const world = new ECSWorld({ id: DEFAULT_ECS_WORLD_ID, maxEntities: 8 });
let entityId = -1;
let data: AnimationData;
let root: THREE.Group;

const GRAPH = defineAnimGraph({
  facts: {},
  targets: { reach: { type: 'POINT' }, grip: { type: 'TRANSFORM' } },
  layers: [{ name: 'base', entry: 'hold', states: [{ name: 'hold', motion: { slot: 'still' } }] }],
  modifiers: [
    {
      type: 'CHAIN_IK',
      from: 'link1',
      to: 'link4',
      solver: 'FABRIK',
      target: 'reach',
      tip: [0, 0.25, 0],
      iterations: 40,
      tolerance: 1e-4,
    },
  ],
});

beforeEach(async () => {
  setAnimationRuntime(graphTestRuntime);
  ({ id: entityId, instance: data, root } = createGraphTestInstance(world, undefined, 'chain'));
  expect(await setAnimationGraphAsync(entityId, GRAPH, { clips: { still: 'still' } })).toBe(true);
  animationSystem(world, 1 / 60);
});
afterEach(() => {
  world.deleteEntity(entityId);
  getAnimationInstances(world).entityIds.length = 0;
  getAnimationInstances(world).data.length = 0;
});

/** A canvas 200 × 100 px the pointer events go to, in the order the listeners were added */
const createCanvas = () =>
  Object.assign(new EventTarget(), {
    clientWidth: 200,
    clientHeight: 100,
    style: { cursor: '' },
    setPointerCapture: vi.fn(),
    hasPointerCapture: () => true,
    releasePointerCapture: vi.fn(),
  }) as unknown as HTMLElement;

const pointer = (type: string, x: number, y: number, buttons = 1) =>
  Object.assign(new Event(type, { cancelable: true }), {
    button: 0,
    buttons,
    isPrimary: true,
    pointerId: 1,
    offsetX: x,
    offsetY: y,
  });

/** The stage turned 90° about y and 1 m up; the model at its origin */
const createIk = (overrides: Partial<EditorIkOpts> = {}) => {
  const group = new THREE.Group();
  group.rotation.y = Math.PI / 2;
  group.position.y = 1;
  group.add(root);
  root.updateWorldMatrix(true, true);
  const targets: SandboxTargets = {};
  const onChange = vi.fn();
  const camera = new THREE.PerspectiveCamera(60, 2, 0.1, 100);
  camera.position.set(0, 1, 5);
  camera.updateMatrixWorld();
  const canvas = createCanvas();
  const ik = createEditorIk({
    group,
    canvas,
    getCamera: () => camera,
    getInstance: () => ({ world, entityId, data }),
    getGraphId: () => 'arm',
    getTargets: () => targets,
    // The chain's end: its tip, 0.25 m up it
    getSockets: () => [
      { name: 'tip', bone: 'link4', def: { bone: 'link4', position: { x: 0, y: 0.25, z: 0 } } },
    ],
    onChange,
    ...overrides,
  });
  return { ik, group, targets, onChange, camera, canvas };
};

test('a target turned on starts where its modifier reaches, and goes into the graph in the world', () => {
  const { ik, targets, onChange } = createIk();
  ik.setOn('reach', true);
  // The chain's tip at rest: 1.25 m up the chain, on the stage
  const { position } = targets.arm.reach;
  expect([position.x, position.y, position.z].map((v) => Math.round(v * 1e6) / 1e6 + 0)).toEqual([
    0, 1.25, 0,
  ]);
  expect(onChange).toHaveBeenLastCalledWith(true);
  ik.setTarget('reach', { position: { x: 0, y: 1, z: 0.5 } }, true);
  ik.writeTargets();
  const at = { x: 0, y: 0, z: 0 };
  expect(getAnimationTarget(entityId, 'reach', at)).toBe(true);
  // The stage's +z is the world's +x, 1 m up
  expect(at.x).toBeCloseTo(0.5, 6);
  expect(at.y).toBeCloseTo(2, 6);
  expect(at.z).toBeCloseTo(0, 6);
  animationSystem(world, 1 / 60);
  expect(data.graph!.modifiers[0].values[MODIFIER_VALUE.IK_MISS]).toBeLessThan(1e-3);
  // Off: unset, and not written again
  ik.setOn('reach', false);
  expect(getAnimationTarget(entityId, 'reach', at)).toBe(false);
  ik.writeTargets();
  expect(getAnimationTarget(entityId, 'reach', at)).toBe(false);
  expect(targets.arm.reach.isOn).toBe(false);
});

test("a TRANSFORM target's turn on the stage, the stage's turn over it", () => {
  const { ik } = createIk();
  ik.setOn('grip', true);
  ik.setTarget('grip', { rotation: { x: 0, y: 90, z: 0 } }, true);
  ik.writeTargets();
  const { targets } = data.graph!;
  const t = data.graph!.graph.targetIndex.get('grip')!;
  const rotation = new THREE.Quaternion().fromArray(targets, t * TARGET_FLOATS + TARGET.QX);
  // 90° on the stage, which is turned 90°: 180° about y
  expect(
    rotation.angleTo(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI))
  ).toBeLessThan(1e-3);
});

test("a press on a target's point drags it in the camera's plane, before the camera sees it", () => {
  const { ik, targets, onChange, canvas, camera, group } = createIk();
  group.rotation.y = 0;
  group.position.y = 0;
  group.updateWorldMatrix(true, true);
  ik.setOn('reach', true);
  ik.setTarget('reach', { position: { x: 0, y: 1, z: 0 } }, true);
  ik.setActive(true);
  const cameraListener = vi.fn();
  canvas.addEventListener('pointerdown', cameraListener);
  // The point is at the canvas' centre: grabbed
  canvas.dispatchEvent(pointer('pointerdown', 100, 50));
  expect(cameraListener).not.toHaveBeenCalled();
  onChange.mockClear();
  canvas.dispatchEvent(pointer('pointermove', 150, 50));
  expect(onChange).toHaveBeenLastCalledWith(false);
  const { position } = targets.arm.reach;
  // Still in the plane through it facing the camera, now under the pointer
  expect(position.z).toBeCloseTo(0, 6);
  const shown = new THREE.Vector3(position.x, position.y, position.z).project(camera);
  expect(((shown.x + 1) / 2) * 200).toBeCloseTo(150, 3);
  expect(((1 - shown.y) / 2) * 100).toBeCloseTo(50, 3);
  canvas.dispatchEvent(pointer('pointerup', 150, 50, 0));
  expect(onChange).toHaveBeenLastCalledWith(true);
  // A press beside it is the camera's
  canvas.dispatchEvent(pointer('pointerdown', 20, 20));
  expect(cameraListener).toHaveBeenCalledTimes(1);
  ik.setActive(false);
});

// p403 Phase 2
test('a target on a socket: a bone target of the socket × its offset, written when it changes', () => {
  const { ik } = createIk();
  const t = data.graph!.graph.targetIndex.get('grip')! * TARGET_FLOATS;
  const slot = data.graph!.targets;
  ik.setOn('grip', true);
  ik.setTarget(
    'grip',
    {
      socket: 'tip',
      offset: { position: { x: 0, y: 0, z: 0.1 }, rotation: { x: 0, y: 90, z: 0 } },
    },
    true
  );
  ik.writeTargets();
  expect(slot[t + TARGET.SOURCE]).toBe(TARGET_SOURCE.BONE);
  expect(slot[t + TARGET.BONE]).toBe(data.rig.names.indexOf('link4'));
  // The socket's 0.25 m up, then 0.1 m along +z turned 90° about y
  const offset = new THREE.Matrix4().fromArray(slot, t + TARGET.OFFSET);
  const at = new THREE.Vector3().setFromMatrixPosition(offset);
  expect(at.distanceTo(new THREE.Vector3(0, 0.25, 0.1))).toBeLessThan(1e-6);
  const forward = new THREE.Vector3(0, 0, 1).transformDirection(offset);
  expect(forward.distanceTo(new THREE.Vector3(1, 0, 0))).toBeLessThan(1e-6);
  // Not written again while unchanged: a slot cleared by hand stays cleared
  slot[t + TARGET.SOURCE] = TARGET_SOURCE.NONE;
  ik.writeTargets();
  expect(slot[t + TARGET.SOURCE]).toBe(TARGET_SOURCE.NONE);
  ik.setTarget(
    'grip',
    { offset: { position: { x: 0, y: 0, z: 0.2 }, rotation: { x: 0, y: 0, z: 0 } } },
    true
  );
  ik.writeTargets();
  expect(slot[t + TARGET.SOURCE]).toBe(TARGET_SOURCE.BONE);
  // A socket the model lacks: unset; back on the stage: a place in the world again
  ik.setTarget('grip', { socket: 'gone' }, true);
  ik.writeTargets();
  expect(slot[t + TARGET.SOURCE]).toBe(TARGET_SOURCE.NONE);
  ik.setTarget('grip', { socket: null }, true);
  ik.writeTargets();
  expect(slot[t + TARGET.SOURCE]).toBe(TARGET_SOURCE.WORLD);
});

test('the Draw toggles are by graph, for the visit', () => {
  let graphId = 'arm';
  const { ik } = createIk({ getGraphId: () => graphId });
  ik.modifierDraw.setDrawn(0, true);
  expect(ik.modifierDraw.isDrawn(0)).toBe(true);
  graphId = 'other';
  expect(ik.modifierDraw.isDrawn(0)).toBe(false);
  graphId = 'arm';
  expect(ik.modifierDraw.isDrawn(0)).toBe(true);
});
