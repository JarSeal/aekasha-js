import * as THREE from 'three/webgpu';
import { beforeAll, beforeEach, expect, test, vi } from 'vitest';
import type { AppConfig } from '../../../../kernel/config/Config';
import { createFeatureHost } from '../../../../kernel/init/Features';
import { createBindingScheduler } from '../../../../ui/forms/binding/BindingScheduler';
import { CMP } from '../../../../ui/core/CMP';
import type { CMPHandle } from '../../../../ui/core/CMPTypes';
import { countListeners, stubKitDomAsync } from '../../../../ui/testing/KitDom';
import { installLines, preloadFatLineBackend } from '../../../lines/Lines';
import type { AnimationData } from '../../AnimationTypes';
import type { RagdollPlan } from '../../ragdoll/RagdollPlan';
import { computeRigWorldMatrices } from '../../RigMatrices';
import { getBonesTab } from './_dbg__AnimationEditorBonesTab';
import type { EditorBone } from './_dbg__AnimationEditorBones';
import {
  createEditorSkeleton,
  DEFAULT_SKELETON,
  type EditorSkeleton,
} from './_dbg__AnimationEditorSkeleton';
import type { RagdollDraw } from './_dbg__AnimationEditorRagdollItems';
import type { RigItemsCtx } from './_dbg__AnimationEditorRigItems';
import { DEFAULT_SOCKET_ITEM } from './_dbg__AnimationEditorSocketItem';

/** A model without a rig: the rig's rows hidden */
/** The Bone mask folder's context: no graph; `maskWeights` what the tree shows */
let maskWeights: ArrayLike<number> | null = null;
const maskShown = vi.fn();
const createBoneMask = () => ({
  getGraphId: () => null,
  getGraph: () => null,
  getMaskName: () => null,
  selectMask: vi.fn(),
  editMask: vi.fn(() => true),
  getRig: () => null,
  getRoles: () => undefined,
  getSelectedBone: () => null,
  selectBone: vi.fn(),
  getWeights: () => maskWeights,
  notify: vi.fn(),
  setShown: maskShown,
});

const ragdollShown = vi.fn();
const createRagdoll = () => ({
  getRig: () => undefined,
  getPlan: () => null,
  getBoneNames: () => [],
  getSelectedBone: () => null,
  selectBone: vi.fn(),
  notify: vi.fn(),
  setShown: ragdollShown,
});

const createRigEdits = (): RigItemsCtx => ({
  getRig: () => undefined,
  getManifestBones: () => [],
  getBoneNames: () => [],
  getSelectedBone: () => null,
  getSocket: () => null,
  selectSocket: () => {},
  notify: () => {},
});

beforeAll(async () => {
  await stubKitDomAsync();
  installLines(createFeatureHost({} as AppConfig).ctx);
  // The wide lines (the selected bone's, the limit's, the mask's) thick from their start: loaded
  // on demand, one would swap its backend mid-test whenever the chunk came in
  expect(await preloadFatLineBackend()).toBe(true);
});

/** `hip` 1 m up and `tip` 0.5 m over it, with a socket 0.2 m beside the tip */
const createModel = (isSkeletonOnly = false) => {
  const root = new THREE.Group();
  const restTRS = Float32Array.of(
    ...[0, 1, 0, 0, 0, 0, 1, 1, 1, 1],
    ...[0, 0.5, 0, 0, 0, 0, 1, 1, 1, 1]
  );
  const parents = Int16Array.of(-1, 0);
  const worldMatrices = new Float32Array(32);
  computeRigWorldMatrices(parents, restTRS, worldMatrices);
  const data = {
    importId: 'test',
    rig: { names: ['hip', 'tip'], parents, restTRS },
    bones: [],
    skeletons: [],
    skinFrame: root,
    pose: restTRS,
    worldMatrices,
  } as unknown as AnimationData;
  const rig = {
    roles: { HIPS: 'hip' },
    sockets: { grip: { bone: 'tip', position: { x: 0.2, y: 0, z: 0 } } },
  } as const;
  return { data, rig, root, isSkeletonOnly };
};

/** A ragdoll of two bodies on the two bones, a ball joint at the tip */
const IDENTITY = { x: 0, y: 0, z: 0, w: 1 };
const ZERO = { x: 0, y: 0, z: 0 };
const RAGDOLL = {
  bodies: [0, 1].map((bone) => ({
    segment: bone ? 'CHEST' : 'PELVIS',
    bone,
    bones: [bone],
    parent: bone - 1,
    offset: { position: ZERO, rotation: IDENTITY },
    reference: IDENTITY,
    radius: 0.1,
    halfHeight: 0.2,
  })),
  joints: [
    {
      parent: 0,
      child: 1,
      params: {
        type: 'SPHERICAL',
        anchor1: { x: 0, y: 0.5, z: 0 },
        anchor2: ZERO,
        frame1: IDENTITY,
        frame2: IDENTITY,
      },
      ranges: { AngX: [-15, 15], AngY: [-15, 25], AngZ: [-15, 15] },
      centre: [0, 0, 0],
    },
  ],
  totalMass: 70,
} as unknown as RagdollPlan;
let ragdollDraw: RagdollDraw | null = null;

const canvas = () => document.getElementById('canvas')!;
const onPick = vi.fn((bone: EditorBone | null) => skeleton.setSelected(bone?.index ?? -1));
let hud: CMPHandle;
let group: THREE.Group;
let skeleton: EditorSkeleton;

beforeEach(() => {
  document.body.innerHTML = '<div id="canvas"></div>';
  Object.defineProperties(canvas(), { clientWidth: { value: 800 }, clientHeight: { value: 400 } });
  hud = CMP({});
  document.body.append(hud.elem);
  group = new THREE.Group();
  // 10 m in front, 4 m high at the model: 100 px a metre, 1 m up in the middle
  const fov = THREE.MathUtils.radToDeg(2 * Math.atan(2 / 10));
  const camera = new THREE.PerspectiveCamera(fov, 2, 0.1, 100);
  camera.position.set(0, 1, 10);
  onPick.mockClear();
  skeleton = createEditorSkeleton({
    group,
    hud,
    canvas: canvas(),
    getCamera: () => camera,
    settings: DEFAULT_SKELETON,
    onPick,
    getRagdoll: () => ragdollDraw,
  });
  ragdollDraw = null;
  skeleton.setActive(true);
});

const fire = (type: string, x: number, y: number, props: object = {}) => {
  const event = Object.assign(new window.Event(type), {
    ...{ offsetX: x, offsetY: y, buttons: 0, button: 0, isPrimary: true, pointerId: 1 },
    ...props,
  });
  canvas().dispatchEvent(event);
};
/** How many segments a line draws: a thick one's are its instances */
const countSegments = ({ geometry }: THREE.Mesh | THREE.LineSegments) =>
  (geometry as THREE.InstancedBufferGeometry).isInstancedBufferGeometry
    ? (geometry as THREE.InstancedBufferGeometry).instanceCount
    : geometry.drawRange.count / 2;
/** How many segments each shown line draws, by the end of its name */
const getDrawn = () =>
  Object.fromEntries(
    (group.children as THREE.LineSegments[])
      .filter(({ visible }) => visible)
      .map((line) => [line.name.split('_')[1], countSegments(line)])
  );
const getLabel = (kind: string) => {
  const marker = hud.elem.querySelector(`[data-kind="${kind}"]`)!;
  return marker.hasAttribute('hidden') ? null : marker.textContent;
};

test("a mask's weights colour the bones in their place, hidden ones too", () => {
  skeleton.setSettings({ ...DEFAULT_SKELETON, isShown: false });
  skeleton.setModel(createModel());
  skeleton.update();
  expect(getDrawn()).toEqual({});
  skeleton.setMaskWeights(Float32Array.of(0.3, 1));
  skeleton.update();
  // The hip's segment to the tip, in the hip's weight's line
  expect(getDrawn()).toEqual({ 6: 1 });
  expect(group.children.find(({ visible }) => visible)?.name).toBe('animationEditorMask_6');
  fire('pointermove', 400, 200);
  skeleton.update();
  expect(getLabel('hovered')).toBe('hip · HIPS · 0.3');
  skeleton.setMaskWeights(Float32Array.of(0, 1));
  skeleton.update();
  expect(getDrawn()).toEqual({ 0: 1 });
  // Another model has none
  skeleton.setModel(createModel());
  skeleton.update();
  expect(getDrawn()).toEqual({});
});

test('draws the bones, their ticks and the sockets in the group that turns with the model', () => {
  const model = createModel();
  group.position.set(3, 0, 0);
  group.add(model.root);
  skeleton.setModel(model);
  skeleton.update();
  group.remove(model.root);
  // Those with nothing in them aren't drawn
  expect(getDrawn()).toEqual({ nodes: 2, axisX: 3, axisY: 3, axisZ: 3, sockets: 1 });
  // In the group's space: its move isn't in them
  const nodes = group.children[1] as THREE.LineSegments;
  expect([...nodes.geometry.attributes.position.array.slice(0, 6)]).toEqual([0, 0, 0, 0, 1, 0]);

  skeleton.setSettings({ ...DEFAULT_SKELETON, hasSockets: false, tickLength: 0 });
  skeleton.update();
  expect(getDrawn()).toEqual({ nodes: 2 });
  skeleton.setSettings({ ...DEFAULT_SKELETON, isShown: false });
  skeleton.update();
  expect(getDrawn()).toEqual({});
  // A library's skeleton is all there is to see
  skeleton.setModel(createModel(true));
  skeleton.update();
  expect(getDrawn()).toMatchObject({ nodes: 2, sockets: 1 });
  skeleton.setModel(null);
  skeleton.update();
  expect(getDrawn()).toEqual({});
});

/** How many segments each shown ragdoll line draws, by its id */
const getRagdollDrawn = () =>
  Object.fromEntries(
    (group.children as THREE.LineSegments[])
      .filter(({ visible, name }) => visible && name.includes('_ragdoll_'))
      .map((line) => [line.name.split('_ragdoll_')[1], countSegments(line)])
  );

test('a ragdoll drawn at the pose whatever the settings, the selected body with its ranges', () => {
  skeleton.setSettings({ ...DEFAULT_SKELETON, isShown: false });
  const model = createModel();
  skeleton.setModel({ ...model, rig: { ...model.rig, limits: { tip: { swing: 30 } } } });
  skeleton.update();
  expect(getRagdollDrawn()).toEqual({});
  ragdollDraw = { plan: RAGDOLL, selected: -1 };
  skeleton.update();
  // A capsule is two rings of 24, four half circles of 12 and four lines along it; a joint's frame
  // three axes
  expect(getRagdollDrawn()).toEqual({ bodies: 200, axisX: 1, axisY: 1, axisZ: 1 });
  // The hidden skeleton's joints can be picked while it shows
  fire('pointerdown', 400, 150);
  fire('pointerup', 400, 150);
  expect(onPick).toHaveBeenLastCalledWith(skeleton.getBones()[1]);
  skeleton.setSettings(DEFAULT_SKELETON);
  ragdollDraw = { plan: RAGDOLL, selected: 1 };
  skeleton.update();
  // The two swings' arcs (40° and 30°: three and two segments, a spoke at each end) and the twist's
  expect(getRagdollDrawn()).toEqual({
    bodies: 100,
    selected: 100,
    axisX: 1,
    axisY: 1,
    axisZ: 1,
    ranges: 13,
  });
  // The tip's IK limit isn't drawn under it; back without it
  expect(getDrawn().limit).toBeUndefined();
  ragdollDraw = null;
  skeleton.update();
  expect(getRagdollDrawn()).toEqual({});
  expect(getDrawn().limit).toBeGreaterThan(0);
});

test('names the joint under the pointer, and a click selects it', () => {
  skeleton.setModel(createModel());
  skeleton.update();
  fire('pointermove', 402, 201);
  skeleton.update();
  expect(getLabel('hovered')).toBe('hip · HIPS');
  fire('pointerdown', 402, 201, { buttons: 1 });
  fire('pointerup', 403, 201);
  expect(onPick).toHaveBeenLastCalledWith(skeleton.getBones()[0]);
  fire('pointermove', 403, 201);
  skeleton.update();
  // One label for a joint both hovered and selected, and the segment to its child
  expect([getLabel('hovered'), getLabel('selected')]).toEqual([null, 'hip · HIPS']);
  expect(getDrawn().selected).toBe(1);
  // A drag turns the camera; a click beside the joints selects none
  fire('pointerdown', 400, 150);
  fire('pointerup', 440, 150);
  expect(onPick).toHaveBeenCalledOnce();
  fire('pointerdown', 600, 50);
  fire('pointerup', 600, 50);
  expect(onPick).toHaveBeenLastCalledWith(null);
  skeleton.update();
  expect(getLabel('selected')).toBeNull();
});

test('a hidden skeleton has nothing to pick, and the view left no listener', () => {
  skeleton.setModel(createModel());
  skeleton.setSettings({ ...DEFAULT_SKELETON, isShown: false });
  skeleton.setSelected(1);
  fire('pointermove', 400, 200);
  fire('pointerdown', 400, 200);
  fire('pointerup', 400, 200);
  skeleton.update();
  expect(onPick).not.toHaveBeenCalled();
  // The bone picked in the tree is marked all the same
  expect([getLabel('hovered'), getLabel('selected')]).toEqual([null, 'tip']);
  expect(countListeners(canvas())).toBeGreaterThan(0);
  skeleton.setActive(false);
  expect(countListeners(canvas())).toBe(0);
});

test('the Skeleton tab: the tree with the roles, its pick, and the one made in the stage', () => {
  const selectBone = vi.fn((bone: EditorBone | null) => skeleton.setSelected(bone?.index ?? -1));
  const tab = getBonesTab({
    getSkeleton: () => skeleton,
    getSettings: () => DEFAULT_SKELETON,
    setSettings: () => {},
    selectBone,
    rig: {
      getId: () => null,
      getNewOffReason: () => 'No model on the stage',
      create: vi.fn(),
      edits: createRigEdits(),
    },
    boneMask: createBoneMask(),
    ragdoll: createRagdoll(),
    item: {
      getData: () => ({}),
      getModelId: () => null,
      getSettings: () => DEFAULT_SOCKET_ITEM,
      setSettings: () => {},
      isLoading: () => false,
    },
  });
  const root = (tab.content({ scheduler: createBindingScheduler() })[1] as CMPHandle).elem;
  document.body.append(root);
  expect(root.textContent).toContain('No model on the stage.');
  skeleton.setModel(createModel());
  tab.onRefresh?.();
  const rows = () => [...root.querySelectorAll<HTMLElement>('[role="treeitem"]')];
  expect(rows().map((row) => row.textContent)).toEqual(['hipHIPS', 'tip']);
  const getSelected = () => rows().map((row) => row.getAttribute('aria-selected'));
  rows()[1].click();
  expect(selectBone).toHaveBeenCalledExactlyOnceWith(skeleton.getBones()[1]);
  // A click selects, and closes nothing
  rows()[0].click();
  expect(rows()).toHaveLength(2);
  skeleton.setSelected(1);
  tab.onRefresh?.();
  expect(getSelected()).toEqual(['false', 'true']);
  skeleton.setSelected(-1);
  tab.onRefresh?.();
  expect(getSelected()).toEqual(['false', 'false']);
  // A Bone mask shown: each bone's weight after its roles
  maskWeights = Float32Array.of(0.25, 1);
  tab.onRefresh?.();
  expect(rows().map((row) => row.textContent)).toEqual(['hipHIPS, mask 0.25', 'tipmask 1']);
  maskWeights = null;
  tab.onRefresh?.();
  expect(rows().map((row) => row.textContent)).toEqual(['hipHIPS', 'tip']);
});

test('the Skeleton tab: its Bone mask and its ragdoll show only while their folder is open and the tab mounted', () => {
  maskShown.mockClear();
  const tab = getBonesTab({
    getSkeleton: () => skeleton,
    getSettings: () => DEFAULT_SKELETON,
    setSettings: () => {},
    selectBone: vi.fn(),
    rig: {
      getId: () => null,
      getNewOffReason: () => null,
      create: vi.fn(),
      edits: createRigEdits(),
    },
    boneMask: createBoneMask(),
    ragdoll: createRagdoll(),
    item: {
      getData: () => ({}),
      getModelId: () => null,
      getSettings: () => DEFAULT_SOCKET_ITEM,
      setSettings: () => {},
      isLoading: () => false,
    },
  });
  const [pane] = tab.content({ scheduler: createBindingScheduler() }) as unknown as [
    { content: { id?: string; onExpandedChange?: (open: boolean) => void }[] },
  ];
  const folder = pane.content.find(({ id }) => id === 'boneMask')!;
  folder.onExpandedChange!(true);
  expect(maskShown).toHaveBeenLastCalledWith(false);
  const unmount = tab.onOpen?.() as () => void;
  expect(maskShown).toHaveBeenLastCalledWith(true);
  folder.onExpandedChange!(false);
  expect(maskShown).toHaveBeenLastCalledWith(false);
  folder.onExpandedChange!(true);
  unmount();
  expect(maskShown).toHaveBeenLastCalledWith(false);

  // The Ragdoll folder: the stage draws the plan while it's open and the tab mounted, apart from
  // the mask's
  const ragdoll = pane.content.find(({ id }) => id === 'ragdoll')!;
  ragdoll.onExpandedChange!(true);
  expect(ragdollShown).toHaveBeenLastCalledWith(false);
  const unmountAgain = tab.onOpen?.() as () => void;
  expect(ragdollShown).toHaveBeenLastCalledWith(true);
  expect(maskShown).toHaveBeenLastCalledWith(true);
  ragdoll.onExpandedChange!(false);
  expect(ragdollShown).toHaveBeenLastCalledWith(false);
  unmountAgain();
});

test("the Skeleton tab: the model's rig, and New rig… off with why", () => {
  let rigId: string | null = 'heroRig';
  const create = vi.fn();
  const tab = getBonesTab({
    getSkeleton: () => skeleton,
    getSettings: () => DEFAULT_SKELETON,
    setSettings: () => {},
    selectBone: vi.fn(),
    rig: {
      getId: () => rigId,
      getNewOffReason: () => (rigId ? `It has a rig: ${rigId}` : null),
      create,
      edits: createRigEdits(),
    },
    boneMask: createBoneMask(),
    ragdoll: createRagdoll(),
    item: {
      getData: () => ({}),
      getModelId: () => null,
      getSettings: () => DEFAULT_SOCKET_ITEM,
      setSettings: () => {},
      isLoading: () => false,
    },
  });
  type Item = { label?: string; title?: string } & Record<string, unknown>;
  const pane = tab.content({ scheduler: createBindingScheduler() })[0] as { content: Item[] };
  const item = (name: string) =>
    pane.content.find(({ label, title }) => (label ?? title) === name)!;
  const read = (name: string, key: 'get' | 'disabled' | 'hidden') =>
    (item(name)[key] as () => unknown)();
  expect([read('Rig', 'get'), read('New rig…', 'disabled'), read('Off', 'get')]).toEqual([
    'heroRig',
    true,
    'It has a rig: heroRig',
  ]);
  rigId = null;
  expect([read('Rig', 'get'), read('New rig…', 'disabled'), read('Off', 'hidden')]).toEqual([
    'None: no roles, no sockets',
    false,
    true,
  ]);
  (item('New rig…').onClick as () => void)();
  expect(create).toHaveBeenCalledOnce();
});
