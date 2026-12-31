import * as THREE from 'three/webgpu';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { DEFAULT_ECS_WORLD_ID, ECSWorld } from '../../../kernel/ecs/ECS';
import { createArrayWriteTarget, LineWriter } from '../../lines/LineWriter';
import { animationSystem, getAnimationInstances, setAnimationRuntime } from '../AnimationSystem';
import type { AnimationData } from '../AnimationTypes';
import { defineAnimGraph, setAnimationFact, setAnimationGraphAsync } from '../graph/AnimGraphApi';
import type { AnimModifierDef } from '../graph/AnimGraphTypes';
import {
  CHAIN,
  createGraphTestInstance,
  graphTestRuntime,
  HUMANOID,
  HUMANOID_ROLES,
} from '../graph/AnimGraphTestRig';
import { setAnimationTarget } from '../graph/AnimTargetApi';
import { POINT_FLOATS, SPRING_POINT, SPRING_STATE } from '../graph/SpringChain';
import { JIGGLE_POINT, JIGGLE_POINT_FLOATS, JIGGLE_STATE } from '../JiggleSpring';
import {
  drawModifierDebug,
  MODIFIER_DEBUG_COLORS,
  type ModifierDebugLineId,
  type ModifierDebugSpace,
  type ModifierDebugWriters,
} from './_dbg__ModifierDebugDraw';

// p401 Phase 4 (D15): what each pose modifier draws, through the animation system on the test
// rigs, into array targets

const world = new ECSWorld({ id: DEFAULT_ECS_WORLD_ID, maxEntities: 8 });
let entityId = -1;
let data: AnimationData;
let root: THREE.Group;

afterEach(() => {
  world.deleteEntity(entityId);
  getAnimationInstances(world).entityIds.length = 0;
  getAnimationInstances(world).data.length = 0;
});

const IDENTITY = new THREE.Matrix4().elements;

/** A writer per line into arrays, and each line's segments as point pairs */
const createWriters = () => {
  const ids = Object.keys(MODIFIER_DEBUG_COLORS) as ModifierDebugLineId[];
  const targets = Object.fromEntries(ids.map((id) => [id, createArrayWriteTarget(256)]));
  const writers = Object.fromEntries(
    ids.map((id) => [id, new LineWriter(targets[id])])
  ) as ModifierDebugWriters;
  const segments = (id: ModifierDebugLineId) => {
    const list: [THREE.Vector3, THREE.Vector3][] = [];
    const { positions } = targets[id];
    for (let s = 0; s < writers[id].segmentCount; s++) {
      list.push([
        new THREE.Vector3().fromArray(positions, s * 6),
        new THREE.Vector3().fromArray(positions, s * 6 + 3),
      ]);
    }
    return list;
  };
  return { writers, segments };
};

/** The root's world matrix as the rig's space in the world, the world the drawing's space */
const sceneSpace = (): ModifierDebugSpace => {
  root.updateWorldMatrix(true, false);
  return { rigToWorld: root.matrixWorld.elements, worldToSpace: IDENTITY };
};

const draw = (m = 0, space = sceneSpace()) => {
  const made = createWriters();
  drawModifierDebug(data, m, space, made.writers);
  return made;
};

const bonePosition = (bone: number) =>
  new THREE.Vector3()
    .setFromMatrixPosition(new THREE.Matrix4().fromArray(data.worldMatrices, bone * 16))
    .applyMatrix4(root.matrixWorld);

/** A cross's centre: its first segment's middle */
const crossCentre = (segments: [THREE.Vector3, THREE.Vector3][]) =>
  segments[0][0].clone().add(segments[0][1]).multiplyScalar(0.5);

const graphWith = (slot: string, modifiers: readonly AnimModifierDef[]) =>
  defineAnimGraph({
    facts: { yaw: { type: 'NUMBER', default: 0 } },
    targets: { reach: { type: 'POINT' }, grip: { type: 'TRANSFORM' }, knee: { type: 'POINT' } },
    layers: [{ name: 'base', entry: 'hold', states: [{ name: 'hold', motion: { slot } }] }],
    modifiers,
  });

const frame = () => animationSystem(world, 1 / 60);

describe('CHAIN_IK', () => {
  beforeEach(() => {
    setAnimationRuntime(graphTestRuntime);
    ({ id: entityId, instance: data, root } = createGraphTestInstance(world, undefined, 'chain'));
  });

  const attach = (modifier: Partial<AnimModifierDef>, limits?: Record<string, object>) =>
    setAnimationGraphAsync(
      entityId,
      graphWith('still', [
        {
          type: 'CHAIN_IK',
          from: 'link1',
          to: 'link4',
          solver: 'CCD',
          target: 'reach',
          iterations: 30,
          ...modifier,
        } as AnimModifierDef,
      ]),
      { clips: { still: 'still' }, limits }
    );

  test('the path to its tip, the target, the miss; nothing of the target while unset', async () => {
    root.position.set(2, 0, -1);
    expect(await attach({ tip: [0, 0.25, 0] })).toBe(true);
    frame();
    let { segments } = draw();
    // The four bones' segments, the last one to the tip, and the tip's cross
    expect(segments('chain')).toHaveLength(4 + 3);
    expect(segments('chain')[0][0].distanceTo(bonePosition(CHAIN.link1))).toBeLessThan(1e-5);
    expect(segments('target')).toHaveLength(0);
    expect(segments('miss')).toHaveLength(0);

    // Out of reach: the tip as near as it gets, the miss from it to the target
    const target = new THREE.Vector3(2, 3, -1);
    setAnimationTarget(entityId, 'reach', { position: target });
    frame();
    ({ segments } = draw());
    expect(crossCentre(segments('target')).distanceTo(target)).toBeLessThan(1e-5);
    const [miss] = segments('miss');
    expect(miss[1].distanceTo(target)).toBeLessThan(1e-5);
    // From the tip, 0.25 m along link4
    const tip = new THREE.Vector3(0, 0.25, 0)
      .applyMatrix4(new THREE.Matrix4().fromArray(data.worldMatrices, CHAIN.link4 * 16))
      .applyMatrix4(root.matrixWorld);
    expect(miss[0].distanceTo(tip)).toBeLessThan(1e-5);

    // Reached: no miss
    setAnimationTarget(entityId, 'reach', { position: { x: 2.3, y: 0.9, z: -1 } });
    frame();
    expect(draw().segments('miss')).toHaveLength(0);
  });

  test("each joint's limit: a hinge's arc over its range, in its rest frame at the joint", async () => {
    const hinge = { hinge: 'X', twist: [-30, 30] };
    const limits = { link1: hinge, link2: hinge, link3: hinge, link4: hinge };
    expect(await attach({}, limits)).toBe(true);
    frame();
    const lines = draw().segments('limit');
    expect(lines.length).toBeGreaterThan(4 * 3);
    // Every point of link1's shape is in its hinge's plane (x = 0) but the axis' own segment
    const joint = bonePosition(CHAIN.link1);
    const off = lines.flat().filter((point) => Math.abs(point.x - joint.x) > 1e-6);
    // The four axis segments, each along x
    expect(off.length).toBe(4 * 2);
    // The arc's ends: 30° either way from +y (the bone's length) about x
    const reach = lines
      .flat()
      .filter((point) => point.distanceTo(joint) > 1e-3 && Math.abs(point.x) < 1e-6)
      .filter((point) => Math.abs(point.y - joint.y) < 0.2)
      .map((point) => point.clone().sub(joint));
    const angles = reach.map((v) => (Math.atan2(v.z, v.y) * 180) / Math.PI);
    expect(Math.max(...angles)).toBeCloseTo(30, 4);
    expect(Math.min(...angles)).toBeCloseTo(-30, 4);
  });

  test('a drawing space: the stage of the editor, where the world goes through its inverse', async () => {
    expect(await attach({})).toBe(true);
    setAnimationTarget(entityId, 'reach', { position: { x: 0, y: 3, z: 0 } });
    frame();
    const stage = new THREE.Matrix4().makeTranslation(0, -1, 0);
    root.updateWorldMatrix(true, false);
    const { segments } = draw(0, {
      rigToWorld: root.matrixWorld.elements,
      worldToSpace: stage.elements,
    });
    expect(crossCentre(segments('target')).distanceTo(new THREE.Vector3(0, 2, 0))).toBeLessThan(
      1e-5
    );
    expect(segments('chain')[0][0].distanceTo(new THREE.Vector3(0, -0.75, 0))).toBeLessThan(1e-5);
  });
});

// p405 Phase 1
describe('SPRING_CHAIN', () => {
  beforeEach(() => {
    setAnimationRuntime(graphTestRuntime);
    ({ id: entityId, instance: data, root } = createGraphTestInstance(world, undefined, 'chain'));
  });

  const SPHERE = { bone: 'base', radius: 0.2, offset: [0.6, 0.1, 0] as [number, number, number] };
  const CAPSULE = {
    bone: 'base',
    end: 'link1',
    radius: 0.04,
    offset: [-0.3, 0, 0] as [number, number, number],
  };
  const attach = (weight = 1) =>
    setAnimationGraphAsync(
      entityId,
      graphWith('still', [
        {
          type: 'SPRING_CHAIN',
          from: 'base',
          to: 'link4',
          weight,
          stiffness: 0,
          damping: 0.1,
          radius: 0.05,
          colliders: [SPHERE, CAPSULE],
        },
      ]),
      { clips: { still: 'still' } }
    );
  /** A state point's place (`slot` its place's, or the pose's), in the world */
  const statePoint = (i: number, slot: number) =>
    new THREE.Vector3().fromArray(
      data.graph!.modifiers[0].state!,
      SPRING_STATE.POINTS + i * POINT_FLOATS + slot
    );
  const tipOf = () =>
    new THREE.Vector3(0, 0.25, 0)
      .applyMatrix4(new THREE.Matrix4().fromArray(data.worldMatrices, CHAIN.link4 * 16))
      .applyMatrix4(root.matrixWorld);

  test('the chain shown, the pose’s, the points, the colliders at their radius + the chain’s, the tip’s offset', async () => {
    // Laid along +x, falling
    root.rotation.z = -Math.PI / 2;
    expect(await attach()).toBe(true);
    for (let f = 0; f < 30; f++) frame();
    const { segments } = draw();
    // Its five bones, the last to the tip
    const chain = segments('chain');
    expect(chain).toHaveLength(5);
    expect(chain[0][0].distanceTo(bonePosition(CHAIN.base))).toBeLessThan(1e-5);
    expect(chain[4][1].distanceTo(tipOf())).toBeLessThan(1e-5);
    // The pose's chain, along +x to its tip
    const pose = segments('pole');
    expect(pose).toHaveLength(5);
    expect(pose[4][1].distanceTo(new THREE.Vector3(1.25, 0, 0))).toBeLessThan(1e-5);
    expect(pose[4][1].distanceTo(statePoint(5, SPRING_POINT.POSE_X))).toBeLessThan(1e-5);
    // A cross at each simulated point but the first
    const points = segments('target');
    expect(points).toHaveLength(5 * 3);
    for (let i = 1; i <= 5; i++) {
      expect(
        crossCentre(points.slice((i - 1) * 3)).distanceTo(statePoint(i, SPRING_POINT.X))
      ).toBeLessThan(1e-5);
    }
    // The tip's offset, from the pose's to the shown one
    const [miss] = segments('miss');
    expect(miss[0].distanceTo(new THREE.Vector3(1.25, 0, 0))).toBeLessThan(1e-5);
    expect(miss[1].distanceTo(tipOf())).toBeLessThan(1e-5);
    // The sphere's three circles at (0.1, -0.6, 0), then the capsule's two rings, four half
    // circles and four sides from (0, 0.3, 0) to link1's pose (0.25, 0, 0)
    const lines = segments('limit');
    const ring = 24;
    expect(lines).toHaveLength(3 * ring + 2 * ring + 4 * (ring / 2) + 4);
    const centre = new THREE.Vector3(0.1, -0.6, 0);
    for (const point of lines.slice(0, 3 * ring).flat()) {
      expect(point.distanceTo(centre)).toBeCloseTo(0.25, 5);
    }
    const core = new THREE.Line3(new THREE.Vector3(0, 0.3, 0), new THREE.Vector3(0.25, 0, 0));
    const near = new THREE.Vector3();
    for (const point of lines.slice(3 * ring).flat()) {
      core.closestPointToPoint(point, true, near);
      expect(point.distanceTo(near)).toBeCloseTo(0.09, 5);
    }
  });

  test('at weight 0, no state: the chain alone', async () => {
    expect(await attach(0)).toBe(true);
    frame();
    const { segments } = draw();
    expect(segments('chain')).toHaveLength(5);
    for (const id of ['pole', 'target', 'miss', 'limit'] as const) {
      expect(segments(id)).toHaveLength(0);
    }
  });
});

// p405 Phase 2
describe('JIGGLE', () => {
  beforeEach(() => {
    setAnimationRuntime(graphTestRuntime);
    ({ id: entityId, instance: data, root } = createGraphTestInstance(world, undefined, 'chain'));
  });

  const attach = (weight = 1) =>
    setAnimationGraphAsync(
      entityId,
      graphWith('still', [
        { type: 'JIGGLE', bone: 'link2', weight, maxAngle: 30, maxOffset: 0.03 },
      ]),
      { clips: { still: 'still' } }
    );
  /** A state point's place (`i` 0 the origin, 1 the tip; `slot` its place's or the pose's) */
  const statePoint = (i: number, slot: number) =>
    new THREE.Vector3().fromArray(
      data.graph!.modifiers[0].state!,
      JIGGLE_STATE.POINTS + i * JIGGLE_POINT_FLOATS + slot
    );

  test('the bone shown, the pose’s, the points, the tip’s offset, the cone and the sphere', async () => {
    expect(await attach()).toBe(true);
    frame();
    // Moving along +x: it lags
    for (let f = 0; f < 10; f++) {
      root.position.x += 0.02;
      frame();
    }
    const { segments } = draw();
    // Its origin to its tip as shown (link3's origin, its first child)
    const [shown] = segments('chain');
    expect(segments('chain')).toHaveLength(1);
    expect(shown[0].distanceTo(bonePosition(CHAIN.link2))).toBeLessThan(1e-5);
    expect(shown[1].distanceTo(bonePosition(CHAIN.link3))).toBeLessThan(1e-5);
    // The pose's: upright at the root, 0.5 to 0.75 m up
    const [pose] = segments('pole');
    expect(pose[0].distanceTo(new THREE.Vector3(root.position.x, 0.5, 0))).toBeLessThan(1e-5);
    expect(pose[1].distanceTo(new THREE.Vector3(root.position.x, 0.75, 0))).toBeLessThan(1e-5);
    // The tip's offset from the pose's, and a cross at each simulated point
    const [miss] = segments('miss');
    expect(miss[0].distanceTo(pose[1])).toBeLessThan(1e-5);
    expect(miss[1].distanceTo(shown[1])).toBeLessThan(1e-5);
    expect(miss[0].distanceTo(miss[1])).toBeGreaterThan(0.005);
    const points = segments('target');
    expect(points).toHaveLength(2 * 3);
    expect(crossCentre(points).distanceTo(statePoint(0, JIGGLE_POINT.X))).toBeLessThan(1e-5);
    expect(crossCentre(points.slice(3)).distanceTo(statePoint(1, JIGGLE_POINT.X))).toBeLessThan(
      1e-5
    );
    // The cone: a ring 30° off the pose's direction at its length, four lines from the origin to
    // it; then the origin's sphere, three circles of 0.03 m
    const lines = segments('limit');
    const ring = 24;
    expect(lines).toHaveLength(ring + 4 + 3 * ring);
    const up = new THREE.Vector3(0, 1, 0);
    for (const point of lines.slice(0, ring + 4).flat()) {
      if (point.distanceTo(pose[0]) < 1e-9) continue;
      expect(point.distanceTo(pose[0])).toBeCloseTo(0.25, 5);
      expect(THREE.MathUtils.radToDeg(point.clone().sub(pose[0]).angleTo(up))).toBeCloseTo(30, 3);
    }
    for (const point of lines.slice(ring + 4).flat()) {
      expect(point.distanceTo(pose[0])).toBeCloseTo(0.03, 5);
    }
  });

  test('at weight 0, no state: the bone alone', async () => {
    expect(await attach(0)).toBe(true);
    frame();
    const { segments } = draw();
    expect(segments('chain')).toHaveLength(1);
    for (const id of ['pole', 'target', 'miss', 'limit'] as const) {
      expect(segments(id)).toHaveLength(0);
    }
  });
});

describe('the humanoid’s', () => {
  beforeEach(() => {
    setAnimationRuntime(graphTestRuntime);
    ({
      id: entityId,
      instance: data,
      root,
    } = createGraphTestInstance(world, undefined, 'humanoid'));
  });

  test('TWO_BONE_IK: the limb, the target and its frame, the pole by direction and by target', async () => {
    const limb = {
      type: 'TWO_BONE_IK',
      root: 'LEFT_UPPER_LEG',
      mid: 'LEFT_LOWER_LEG',
      end: 'LEFT_FOOT',
    } as const;
    const graph = graphWith('walk', [
      { ...limb, target: 'grip', matchRotation: true, pole: { direction: [0, 0, 1] } },
      { ...limb, target: 'reach', pole: { target: 'knee' } },
    ]);
    expect(
      await setAnimationGraphAsync(entityId, graph, {
        clips: { walk: 'walk' },
        roles: HUMANOID_ROLES,
      })
    ).toBe(true);
    const rotation = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), 0.5);
    setAnimationTarget(entityId, 'grip', { position: { x: 0.1, y: 0.2, z: 0.25 }, rotation });
    // The second one reaches the same place: the draw shows the pose as it's shown, after both
    setAnimationTarget(entityId, 'reach', { position: { x: 0.1, y: 0.2, z: 0.25 } });
    setAnimationTarget(entityId, 'knee', { position: { x: 0.1, y: 0.6, z: 1 } });
    frame();
    let { segments } = draw(0);
    // The limb: root → mid → end
    expect(segments('chain')).toHaveLength(2);
    expect(segments('chain')[1][1].distanceTo(bonePosition(HUMANOID.footL))).toBeLessThan(1e-5);
    // The target's cross and its frame's three axes, the first along its rotation's x
    expect(segments('target')).toHaveLength(6);
    const [from, to] = segments('target')[3];
    const x = to.clone().sub(from).normalize();
    expect(x.distanceTo(new THREE.Vector3(1, 0, 0).applyQuaternion(rotation))).toBeLessThan(1e-5);
    // The pole's arrow forward (+z) from the knee, and its cross
    const [arrow] = segments('pole');
    expect(arrow[0].distanceTo(bonePosition(HUMANOID.lowerL))).toBeLessThan(1e-5);
    expect(arrow[1].clone().sub(arrow[0]).normalize().z).toBeCloseTo(1, 5);
    // Reached: no miss
    expect(segments('miss')).toHaveLength(0);

    // A pole target: its cross and a line to it from the knee
    ({ segments } = draw(1));
    const pole = segments('pole');
    expect(crossCentre(pole).distanceTo(new THREE.Vector3(0.1, 0.6, 1))).toBeLessThan(1e-5);
    expect(pole[3][1].distanceTo(new THREE.Vector3(0.1, 0.6, 1))).toBeLessThan(1e-5);
  });

  test('AIM_YAW: the aim, the turn and its largest either way, on the ground plane at the chest', async () => {
    const graph = graphWith('walk', [{ type: 'AIM_YAW', yaw: 'yaw', maxAngle: 45 }]);
    expect(
      await setAnimationGraphAsync(entityId, graph, {
        clips: { walk: 'walk' },
        roles: HUMANOID_ROLES,
      })
    ).toBe(true);
    // Turned 90° left on its root: the drawing follows
    root.rotation.y = Math.PI / 2;
    setAnimationFact(entityId, 'yaw', 1);
    frame();
    const { segments } = draw();
    const chest = bonePosition(HUMANOID.chest);
    const direction = ([a, b]: [THREE.Vector3, THREE.Vector3]) => {
      expect(a.distanceTo(chest)).toBeLessThan(1e-5);
      const d = b.clone().sub(a);
      expect(d.y).toBeCloseTo(0, 6);
      // The yaw from the root's forward (+z turned 90° left: +x), positive left
      return Math.atan2(-d.z, d.x);
    };
    // The aim, 1 rad left; the turn clamped to 45°
    expect(direction(segments('target')[0])).toBeCloseTo(1, 5);
    expect(direction(segments('turn')[0])).toBeCloseTo(Math.PI / 4, 5);
    const limits = segments('limit').map(direction).sort();
    expect(limits[0]).toBeCloseTo(-Math.PI / 4, 5);
    expect(limits[1]).toBeCloseTo(Math.PI / 4, 5);
  });

  test('FOOT_LOCK and STRIDE_WARP: the legs from the hips', async () => {
    const graph = graphWith('walk', [{ type: 'STRIDE_WARP' }, { type: 'FOOT_LOCK' }]);
    expect(
      await setAnimationGraphAsync(entityId, graph, {
        clips: { walk: 'walk' },
        roles: HUMANOID_ROLES,
      })
    ).toBe(true);
    frame();
    for (const m of [0, 1]) {
      const chain = draw(m).segments('chain');
      expect(chain).toHaveLength(6);
      expect(chain[0][0].distanceTo(bonePosition(HUMANOID.hips))).toBeLessThan(1e-5);
      expect(chain[2][1].distanceTo(bonePosition(HUMANOID.footL))).toBeLessThan(1e-5);
      expect(chain[5][1].distanceTo(bonePosition(HUMANOID.footR))).toBeLessThan(1e-5);
    }
    // No clip's contacts: no lock
    expect(draw(1).segments('foot')).toHaveLength(0);
  });
});
