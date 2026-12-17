import * as THREE from 'three/webgpu';
import { beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import type { ViewCamera } from '../../../../debug/editors/_dbg__ViewCamera';
import type { AppConfig } from '../../../../kernel/config/Config';
import { createFeatureHost } from '../../../../kernel/init/Features';
import type { LineObject } from '../../../lines/LineObject';
import { installLines } from '../../../lines/Lines';
import type { AnimationData } from '../../AnimationTypes';
import type { ClipRootMotion } from '../../RootMotion';
import {
  createEditorRootMotion,
  DEFAULT_ROOT_MOTION,
  type EditorRootMotion,
} from './_dbg__AnimationEditorRootMotion';
import { ensureStage } from './_dbg__AnimationEditorStage';

/** A 1 s walk 1 m forward (+z), no turn */
const WALK = {
  distance: 1,
  speed: 1,
  turn: 0,
  directionX: 0,
  directionZ: 1,
  travelEndTime: 1,
  turnTime: 1,
  turnDistance: 1,
  times: Float32Array.from([0, 0.5, 1]),
  distances: Float32Array.from([0, 0.5, 1]),
  offsetsX: Float32Array.from([0, 0, 0]),
  offsetsZ: Float32Array.from([0, 0.5, 1]),
  yawTimes: Float32Array.from([0, 1]),
  yaws: Float32Array.from([0, 0]),
} satisfies ClipRootMotion;
const IDLE = { ...WALK, distance: 0, offsetsZ: Float32Array.from([0, 0, 0]) };

const mocks = vi.hoisted(() => ({ lines: [] as LineObject[], motion: null as unknown }));
vi.mock('../../../../kernel/assets/import/ImportRegistry', () => ({
  getImportedAnimation: (importId: string) =>
    importId === 'moves'
      ? {
          rig: { names: ['root'], parents: Int16Array.of(-1) },
          clips: [{ name: 'Walk', buffer: new ArrayBuffer(8) }],
        }
      : undefined,
}));
vi.mock('../../RootMotion', async (importActual) => ({
  ...(await importActual<object>()),
  getClipRootMotion: () => mocks.motion,
}));
vi.mock('./_dbg__RootTravel', async (importActual) => ({
  ...(await importActual<object>()),
  getClipRootName: () => 'root',
}));
vi.mock('../../../lines/Lines', async (importActual) => {
  const actual = await importActual<typeof import('../../../lines/Lines')>();
  return {
    ...actual,
    createLines: (...args: Parameters<typeof actual.createLines>) => {
      const line = actual.createLines(...args);
      mocks.lines.push(line);
      return line;
    },
  };
});

beforeAll(() => {
  installLines(createFeatureHost({} as AppConfig).ctx);
});

/** A skinned model whose root bone stands 0.1 m to the side at rest */
const SKINNED = {
  rig: { names: ['root'], restTRS: Float32Array.of(0.1, 1, 0, 0, 0, 0, 1, 1, 1, 1) },
  skeletons: [{}],
} as unknown as AnimationData;
const PROP = { ...SKINNED, skeletons: [] } as unknown as AnimationData;
const WALK_CLIP = { importId: 'moves', name: 'Walk' };
const RANGE = { start: 0, end: 1 };

const target = new THREE.Vector3();
/** The camera's target moves with its offset, as the view camera's does */
const setOffset = vi.fn((x: number, y: number, z: number) => target.set(x, y + 1, z));
let rootMotion: EditorRootMotion;
const stage = ensureStage();
const path = () => mocks.lines[mocks.lines.length - 1];

beforeEach(() => {
  mocks.motion = WALK;
  setOffset.mockClear();
  target.set(0, 1, 0);
  stage.mover.position.set(0, 0, 0);
  stage.turntable.rotation.y = 0;
  rootMotion = createEditorRootMotion({
    mover: stage.mover,
    guides: stage.guides,
    getViewCam: () => ({ setOffset, controls: { target } }) as unknown as ViewCamera,
    settings: { ...DEFAULT_ROOT_MOTION },
  });
});

describe('createEditorRootMotion', () => {
  test('in place, the path shows where the clip would go from its root bone', () => {
    expect(rootMotion.setClip(WALK_CLIP, SKINNED)).toBe(WALK);
    expect(rootMotion.canTravel()).toBe(true);
    rootMotion.update(0.5, 0, RANGE);
    expect(stage.mover.position.toArray()).toEqual([0, 0, 0]);
    // Its tick, then a segment a key
    expect(path().segmentCount).toBe(3);
    expect(path().object3D.visible).toBe(true);
    rootMotion.follow();
    expect(setOffset).toHaveBeenLastCalledWith(0, 0, 0);
  });

  test('travelling, the loops add up, the camera follows and a reset brings it back', () => {
    rootMotion.setClip(WALK_CLIP, SKINNED);
    rootMotion.setTravelling(true);
    rootMotion.update(0.5, 0, RANGE);
    expect(stage.mover.position.toArray()).toEqual([0, 0, 0.5]);
    rootMotion.update(0.25, 2, RANGE);
    expect(stage.mover.position.toArray()).toEqual([0, 0, 2.25]);
    // The three loops' paths
    expect(path().segmentCount).toBe(9);
    rootMotion.follow();
    expect(setOffset).toHaveBeenLastCalledWith(0, 0, 2.25);
    expect(stage.ground.position.z).toBe(2.25);
    rootMotion.setSettings({ ...DEFAULT_ROOT_MOTION, isFollowing: false, hasPath: false });
    rootMotion.update(0.25, 0, RANGE);
    rootMotion.follow();
    expect(setOffset).toHaveBeenLastCalledWith(0, 0, 0);
    // The ground where the camera looks, the key light on the model
    expect(stage.ground.position.z).toBe(0);
    expect(stage.focus.y).toBe(2.25);
    expect(path().object3D.visible).toBe(false);
    rootMotion.reset();
    expect(stage.mover.position.toArray()).toEqual([0, 0, 0]);
    rootMotion.setTravelling(false);
    rootMotion.update(0.75, 1, RANGE);
    expect(stage.mover.position.toArray()).toEqual([0, 0, 0]);
  });

  test("a prop, a clip whose root stays and no clip don't travel", () => {
    rootMotion.setClip(WALK_CLIP, PROP);
    expect(rootMotion.canTravel()).toBe(false);
    rootMotion.setTravelling(true);
    rootMotion.update(0.5, 1, RANGE);
    expect(stage.mover.position.toArray()).toEqual([0, 0, 0]);
    mocks.motion = IDLE;
    expect(rootMotion.setClip(WALK_CLIP, SKINNED)).toBe(null);
    expect(rootMotion.canTravel()).toBe(false);
    expect(rootMotion.setClip(null, null)).toBe(null);
    expect(rootMotion.setClip({ importId: 'gone', name: 'Walk' }, SKINNED)).toBe(null);
  });
});

test('the turntable turns a travelling model round the stage', () => {
  rootMotion.setClip(WALK_CLIP, SKINNED);
  rootMotion.setTravelling(true);
  rootMotion.update(1, 0, RANGE);
  stage.turntable.rotation.y = Math.PI / 2;
  rootMotion.follow();
  const [x, y, z] = setOffset.mock.lastCall! as number[];
  expect([Math.round(x * 1e6) / 1e6, y, Math.round(z * 1e6) / 1e6 + 0]).toEqual([1, 0, 0]);
  expect(new THREE.Vector3().copy(stage.ground.position).round().toArray()).toEqual([1, 0, 0]);
});
