import { readFileSync } from 'node:fs';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { beforeAll, describe, expect, test } from 'vitest';
import { extractPrimitives } from '../../../kernel/assets/import/GLTFExtract';
import type { ECSWorld } from '../../../kernel/ecs/ECS';
import { ComponentType } from '../../../kernel/ecs/ECSCoreComponents';
import { extractGLTFAnimationAsync, type TransferableAnimation } from '../AnimationGLTF';
import type { AnimationMeshLevels } from '../AnimationTypes';
import type { BoneRoleMap } from '../graph/AnimGraphTypes';
import { computeSkinMatrices, skinPositions } from '../RigMatrices';
import { add, dot, length, rotate, scale, sub, type Vec3 } from './RagdollMath';
import { createRagdollPlan, type RagdollPlan, type RagdollPlanInput } from './RagdollPlan';
import { readInstanceRagdollMeshes } from './RagdollMeshes';
import {
  getRagdollBodyPoses,
  getRagdollReferencePoses,
  getRestWorldMatrices,
  measureRagdollJoint,
  type RagdollBodyPose,
} from './RagdollPoses';

// The body plan on the toolkit's three humanoids (p406 Phase 2), each GLB read in Node and
// extracted as the import does (`HandIkRigs.test.ts`' reader). `AEK_RAGDOLL_FIGURES=1` prints each
// plan's bodies and joints.

const TOOLKIT = new URL('../../../../toolkit/', import.meta.url);
const RIGS = {
  ualMannequin: 'models/characters/ualMannequin/ualMannequin',
  aekashaMannequin: 'models/characters/aekashaMannequin/aekashaMannequin',
  mpfbHuman: 'models/characters/mpfbHuman/mpfbHuman',
} as const;
type RigId = keyof typeof RIGS;
const isPrinted = Boolean(process.env.AEK_RAGDOLL_FIGURES);

/** An attribute's values as floats (a normalized one denormalized) */
const readFloats = (attribute: THREE.BufferAttribute | THREE.InterleavedBufferAttribute) => {
  const out = new Float32Array(attribute.count * attribute.itemSize);
  for (let i = 0; i < attribute.count; i++) {
    for (let c = 0; c < attribute.itemSize; c++) {
      out[i * attribute.itemSize + c] = attribute.getComponent(i, c);
    }
  }
  return out;
};

/** A rig's GLB as the import extracts it: its animation and each primitive's geometry */
type RigSource = { animation: TransferableAnimation; geometries: THREE.BufferGeometry[] };
const sources = new Map<RigId, RigSource>();

/** A rig's GLB extracted as the import does (meshopt left out), as the plan's input */
const readRigAsync = async (id: RigId): Promise<RagdollPlanInput> => {
  await MeshoptDecoder.ready;
  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
  const doc = await io.read(new URL(`${RIGS[id]}.glb`, TOOLKIT).pathname);
  for (const texture of doc.getRoot().listTextures()) texture.dispose();
  for (const used of doc.getRoot().listExtensionsUsed()) {
    if (used.extensionName === 'EXT_meshopt_compression') used.dispose();
  }
  const glb = await io.writeBinary(doc);
  const gltf = await new GLTFLoader().parseAsync(glb.slice().buffer, '');
  const extracted = extractPrimitives(gltf, { importId: id });
  if (extracted.error !== undefined) throw new Error(extracted.error);
  const animation = await extractGLTFAnimationAsync(gltf, extracted);
  if (!animation) throw new Error(`${id} has no animation`);
  sources.set(id, { animation, geometries: extracted.primitives.map((p) => p.geometry) });
  const meshes: RagdollPlanInput['meshes'][number][] = [];
  for (const skin of animation.skins) {
    for (const primitive of skin.primitives) {
      if ((animation.primitiveLevels?.[primitive] ?? 0) !== 0) continue;
      const geometry = extracted.primitives[primitive].geometry;
      meshes.push({
        positions: readFloats(geometry.getAttribute('position')),
        skinIndex: readFloats(geometry.getAttribute('skinIndex')),
        skinWeight: readFloats(geometry.getAttribute('skinWeight')),
        joints: skin.joints,
        inverseBindMatrices: skin.inverseBindMatrices,
      });
    }
  }
  const rigJson = JSON.parse(readFileSync(new URL(`${RIGS[id]}.rig.json`, TOOLKIT), 'utf8')) as {
    roles: BoneRoleMap;
  };
  return { rig: animation.rig, roles: rigJson.roles, meshes };
};

const inputs = new Map<RigId, RagdollPlanInput>();
const plans = new Map<RigId, RagdollPlan>();

beforeAll(async () => {
  for (const id of Object.keys(RIGS) as RigId[]) {
    const input = await readRigAsync(id);
    inputs.set(id, input);
    // De Leva's own fractions, so the masses test reads them
    const result = createRagdollPlan(input, { massUniformity: 0 });
    if (result.error !== undefined) throw new Error(result.error);
    plans.set(id, result.plan);
  }
}, 60_000);

const fmt = (n: number, digits = 3) => n.toFixed(digits);
const DEGREES = Math.PI / 180;
const isJoined = (plan: RagdollPlan, a: number, b: number) =>
  plan.joints.some((j) => (j.parent === a && j.child === b) || (j.parent === b && j.child === a));

/** Each body's vertices skinned by the rest pose (the rig's space), by the body whose bones carry
 * most of each one's weight: the test's own count of what the plan fitted */
const getBodyVertices = (input: RagdollPlanInput, plan: RagdollPlan) => {
  const world = getRestWorldMatrices(input.rig);
  const bodyOfBone = new Int16Array(input.rig.names.length).fill(-1);
  plan.bodies.forEach((body, b) => body.bones.forEach((bone) => (bodyOfBone[bone] = b)));
  const vertices: Vec3[][] = plan.bodies.map(() => []);
  for (const mesh of input.meshes) {
    const skinMatrices = new Float32Array(mesh.joints.length * 16);
    computeSkinMatrices(world, mesh.joints, mesh.inverseBindMatrices, skinMatrices);
    const skinned = new Float32Array(mesh.positions.length);
    skinPositions(mesh.positions, mesh.skinIndex, mesh.skinWeight, skinMatrices, skinned);
    const shares = new Float64Array(plan.bodies.length);
    for (let v = 0; v < skinned.length / 3; v++) {
      shares.fill(0);
      for (let k = 0; k < 4; k++) {
        const body = bodyOfBone[mesh.joints[mesh.skinIndex[v * 4 + k]]];
        if (body >= 0) shares[body] += mesh.skinWeight[v * 4 + k];
      }
      let best = -1;
      shares.forEach((share, b) => {
        if (share > 0 && (best < 0 || share > shares[best])) best = b;
      });
      if (best >= 0) vertices[best].push([skinned[v * 3], skinned[v * 3 + 1], skinned[v * 3 + 2]]);
    }
  }
  return vertices;
};

/** How far a point is outside a body's capsule (negative: inside) */
const outsideCapsule = (plan: RagdollPlan, poses: RagdollBodyPose[], b: number, p: Vec3) => {
  const [e0, e1] = capsuleEnds(plan, poses, b);
  const axis = sub(e1, e0);
  const l2 = axis[0] ** 2 + axis[1] ** 2 + axis[2] ** 2;
  const t = l2 > 0 ? Math.max(0, Math.min(1, dot(sub(p, e0), axis) / l2)) : 0;
  return length(sub(p, add(e0, scale(axis, t)))) - plan.bodies[b].radius;
};

/** The de Leva fractions the 14 bodies get, %: a forearm carries its hand */
const SHARES: Partial<Record<string, number>> = {
  PELVIS: 11.17,
  ABDOMEN: 16.33,
  CHEST: 15.96,
  HEAD: 6.94,
  LEFT_UPPER_ARM: 2.71,
  LEFT_LOWER_ARM: 2.23,
  LEFT_UPPER_LEG: 14.16,
  LEFT_LOWER_LEG: 4.33,
  LEFT_FOOT: 1.37,
};

describe.each(Object.keys(RIGS) as RigId[])('the body plan on %s', (id) => {
  test("has the 14 bodies, each on its role's bone and fitted to its vertices", () => {
    const plan = plans.get(id)!;
    const input = inputs.get(id)!;
    expect(plan.bodies.map((b) => b.segment)).toEqual([
      'PELVIS',
      'ABDOMEN',
      'CHEST',
      'HEAD',
      'LEFT_UPPER_ARM',
      'LEFT_LOWER_ARM',
      'RIGHT_UPPER_ARM',
      'RIGHT_LOWER_ARM',
      'LEFT_UPPER_LEG',
      'LEFT_LOWER_LEG',
      'LEFT_FOOT',
      'RIGHT_UPPER_LEG',
      'RIGHT_LOWER_LEG',
      'RIGHT_FOOT',
    ]);
    expect(input.rig.names[plan.bodies[0].bone]).toBe(input.roles.HIPS);
    expect(input.rig.names[plan.bodies[3].bone]).toBe(input.roles.NECK);
    // The forearm carries the hand and the fingers
    const forearm = plan.bodies[5];
    expect(forearm.bones.map((b) => input.rig.names[b])).toContain(input.roles.LEFT_HAND);
    expect(forearm.bones.map((b) => input.rig.names[b])).toContain(input.roles.LEFT_INDEX_3);
    for (const body of plan.bodies) expect(body.vertexCount).toBeGreaterThan(20);
    expect(plan.joints).toHaveLength(13);
  });

  test("masses sum to the total by de Leva's fractions", () => {
    const plan = plans.get(id)!;
    expect(plan.totalMass).toBeCloseTo(70, 9);
    for (const body of plan.bodies) {
      const share = SHARES[body.segment.replace('RIGHT_', 'LEFT_')]!;
      expect(body.mass).toBeCloseTo((share / 100) * 70, 9);
    }
    const heavier = createRagdollPlan(inputs.get(id)!, { totalMass: 80, massUniformity: 0.5 });
    expect(heavier.plan!.totalMass).toBeCloseTo(80, 9);
    // Halfway to all alike: the pelvis's 11.17 % and 1/14 averaged
    expect(heavier.plan!.bodies[0].mass).toBeCloseTo(80 * (0.5 * 0.1117 + 0.5 / 14), 9);
    // The default, a quarter of the way (the sweep's choice, p406 Phase 2 section 2)
    const byDefault = createRagdollPlan(inputs.get(id)!).plan!;
    expect(byDefault.bodies[0].mass).toBeCloseTo(70 * (0.75 * 0.1117 + 0.25 / 14), 9);
    expect(byDefault.totalMass).toBeCloseTo(70, 9);
  });

  test('capsules sized against the mesh: neither inside nor around it', () => {
    const plan = plans.get(id)!;
    const input = inputs.get(id)!;
    const poses = getRagdollBodyPoses(plan, getRestWorldMatrices(input.rig));
    const vertices = getBodyVertices(input, plan);
    const rows: string[] = [];
    const checks: { name: string; inside: number; near: number }[] = [];
    vertices.forEach((list, b) => {
      expect(list).toHaveLength(plan.bodies[b].vertexCount);
      const outside = list.map((p) => outsideCapsule(plan, poses, b, p));
      const inside = outside.filter((d) => d <= 0.01).length / list.length;
      const near = outside.filter((d) => d <= 0.05).length / list.length;
      rows.push(
        `${plan.bodies[b].segment.padEnd(16)} r ${fmt(plan.bodies[b].radius)} hh ${fmt(plan.bodies[b].halfHeight)} inside ${fmt(inside, 2)} within 5 cm ${fmt(near, 2)}`
      );
      checks.push({ name: plan.bodies[b].segment, inside, near });
    });
    if (isPrinted) console.log(`${id}\n${rows.join('\n')}`);
    for (const { name, inside, near } of checks) {
      // Close to the mesh (most of its vertices within 5 cm), not round it (some outside), not a
      // sliver in it (some inside). How many are inside depends on the mesh: a torso piece's
      // cross-section is an ellipse a capsule can't follow (MPFB's pelvis sits 1-5 cm inside its
      // skin), Ækasha's segmented parts have ball joints
      expect(near, name).toBeGreaterThan(0.8);
      expect(inside, name).toBeLessThan(0.97);
      expect(inside, name).toBeGreaterThan(0.05);
    }
  });

  test('no two unjoined capsules overlap in the rest pose', () => {
    const plan = plans.get(id)!;
    const poses = getRagdollBodyPoses(plan, getRestWorldMatrices(inputs.get(id)!.rig));
    for (let a = 0; a < plan.bodies.length; a++) {
      for (let b = a + 1; b < plan.bodies.length; b++) {
        if (isJoined(plan, a, b)) continue;
        const name = `${plan.bodies[a].segment}-${plan.bodies[b].segment}`;
        expect(capsuleGap(plan, poses, a, b), name).toBeGreaterThan(0);
      }
    }
  });

  test('each joint holds its bodies together at the rest pose and in the reference posture', () => {
    const plan = plans.get(id)!;
    const rest = getRagdollBodyPoses(plan, getRestWorldMatrices(inputs.get(id)!.rig));
    const reference = getRagdollReferencePoses(plan, [1, 2, 3]);
    for (const poses of [rest, reference]) {
      for (const joint of plan.joints) {
        const { anchor1: a1, anchor2: a2 } = joint.params;
        const p = poses[joint.parent];
        const c = poses[joint.child];
        const gap = length(
          sub(
            add(p.position, rotate(p.rotation, [a1.x, a1.y, a1.z])),
            add(c.position, rotate(c.rotation, [a2.x, a2.y, a2.z]))
          )
        );
        expect(gap).toBeLessThan(1e-5);
      }
    }
  });

  test("the reference posture is inside every joint's limits, about their centre", () => {
    const plan = plans.get(id)!;
    const reference = getRagdollReferencePoses(plan);
    for (const joint of plan.joints) {
      const name = plan.bodies[joint.child].segment;
      const angles = measureRagdollJoint(
        joint,
        reference[joint.parent].rotation,
        reference[joint.child].rotation
      );
      // Within 12° of the range's middle on each axis (three turns composed: the shoulder's twist
      // is 11° off, as Rapier measures the parts), so well inside Rapier's box
      for (const angle of angles) expect(Math.abs(angle), name).toBeLessThan(12);
      const params = joint.params;
      if (params.type === 'REVOLUTE') {
        expect(params.limits!.min, name).toBeLessThan(-joint.centre[0] + 1e-9);
        continue;
      }
      (['AngX', 'AngY', 'AngZ'] as const).forEach((axis, i) => {
        const rapier = (angles[i] * DEGREES - joint.centre[i]) / DEGREES;
        expect(rapier, `${name} ${axis}`).toBeGreaterThan(params.limits![axis]!.min / DEGREES);
        expect(rapier, `${name} ${axis}`).toBeLessThan(params.limits![axis]!.max / DEGREES);
      });
    }
  });

  test('the rest pose measures as the rig stands: arms out, the sides mirrored', () => {
    const plan = plans.get(id)!;
    const poses = getRagdollBodyPoses(plan, getRestWorldMatrices(inputs.get(id)!.rig));
    const angles = new Map(
      plan.joints.map((j) => [
        plan.bodies[j.child].segment,
        measureRagdollJoint(j, poses[j.parent].rotation, poses[j.child].rotation),
      ])
    );
    if (isPrinted) {
      console.log(
        `${id} at rest\n${[...angles].map(([name, a]) => `${name.padEnd(16)} ${a.map((v) => fmt(v, 1)).join(' ')}`).join('\n')}`
      );
    }
    // A T-pose's arms are out 90°, an A-pose's about 40°; toward +x on the left
    const shoulderL = angles.get('LEFT_UPPER_ARM')!;
    const shoulderR = angles.get('RIGHT_UPPER_ARM')!;
    expect(shoulderL[2]).toBeGreaterThan(id === 'mpfbHuman' ? 35 : 80);
    for (let i = 0; i < 3; i++)
      expect(shoulderR[i]).toBeCloseTo(i === 1 ? shoulderL[i] : -shoulderL[i], 0);
    // MPFB's rest bends its elbows about 47°, the mannequins' are straight
    expect(angles.get('LEFT_LOWER_ARM')![0]).toBeCloseTo(id === 'mpfbHuman' ? 47 : 2, -1);
    // Each foot points down a little from its toes' line flattened
    expect(angles.get('LEFT_FOOT')![1]).toBeGreaterThan(10);
  });

  test("an instance's level-0 skinned meshes read as the import extracted them", () => {
    const { animation, geometries } = sources.get(id)!;
    // The instance as the spawn makes it: a bone per rig node, a skeleton per skin, every
    // skinned primitive bound (its distant levels too)
    const bones = animation.rig.names.map(() => new THREE.Bone());
    const objects: THREE.SkinnedMesh[] = [];
    const first: number[] = [];
    for (const skin of animation.skins) {
      const skeleton = new THREE.Skeleton(
        Array.from(skin.joints, (joint) => bones[joint]),
        Array.from(skin.joints, (_, j) =>
          new THREE.Matrix4().fromArray(skin.inverseBindMatrices, j * 16)
        )
      );
      for (const primitive of skin.primitives) {
        const mesh = new THREE.SkinnedMesh(geometries[primitive]);
        mesh.bind(skeleton, new THREE.Matrix4());
        objects.push(mesh);
        first.push(animation.primitiveLevels?.[primitive] ?? 0);
      }
    }
    const world = {
      getComponent: (entityId: number, type: ComponentType) =>
        type === ComponentType.OBJECT3D ? { value: objects[entityId] } : undefined,
    } as unknown as ECSWorld;
    const read = readInstanceRagdollMeshes(
      {
        bones,
        meshEntityIds: objects.map((_, i) => i),
        meshLevels: { first: Uint8Array.from(first) } as AnimationMeshLevels,
      },
      world
    );
    const input = inputs.get(id)!;
    expect(read).toHaveLength(input.meshes.length);
    read.forEach((mesh, i) => {
      const expected = input.meshes[i];
      expect(mesh.positions).toEqual(expected.positions);
      expect(mesh.skinIndex).toEqual(expected.skinIndex);
      expect(mesh.skinWeight).toEqual(expected.skinWeight);
      expect(Array.from(mesh.joints)).toEqual(Array.from(expected.joints));
      expect(mesh.inverseBindMatrices).toEqual(Float32Array.from(expected.inverseBindMatrices));
    });
  });
});

/** A body's capsule's two ends (its centre ± its half height along its y) */
const capsuleEnds = (plan: RagdollPlan, poses: RagdollBodyPose[], i: number) => {
  const up = rotate(poses[i].rotation, [0, plan.bodies[i].halfHeight, 0]);
  return [add(poses[i].position, up), sub(poses[i].position, up)] as const;
};

/** The gap between two bodies' capsules (negative: overlapping) */
const capsuleGap = (plan: RagdollPlan, poses: RagdollBodyPose[], a: number, b: number) => {
  const [a0, a1] = capsuleEnds(plan, poses, a);
  const [b0, b1] = capsuleEnds(plan, poses, b);
  return segmentDistance(a0, a1, b0, b1) - plan.bodies[a].radius - plan.bodies[b].radius;
};

/** The distance between two segments (sampled finely: a test's accuracy) */
const segmentDistance = (a0: Vec3, a1: Vec3, b0: Vec3, b1: Vec3) => {
  let best = Infinity;
  const steps = 60;
  for (let i = 0; i <= steps; i++) {
    const p = add(a0, scale(sub(a1, a0), i / steps));
    for (let j = 0; j <= steps; j++) {
      const q = add(b0, scale(sub(b1, b0), j / steps));
      best = Math.min(best, length(sub(p, q)));
    }
  }
  return best;
};
