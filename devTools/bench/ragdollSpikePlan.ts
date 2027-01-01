/**
 * p406 Phase 2 section 2: the ragdoll sweep (`ragdollSpike.ts --plan`) on the body plans of the
 * toolkit's humanoids. Each rig's GLB is read in Node with gltf-transform (its skins' joints and
 * their ancestors as the rig, parents first; its skinned meshes but the distant levels'), made into
 * a plan by the engine's `createRagdollPlan`, and laid out as the spike's bodies and joints, so the
 * sweep makes, steps and measures it as it did the hand-made one.
 *
 * The poses: the plan's reference posture (standing, facing +z) with the arms 10° out (straight
 * down they lie in the hips: p406 Phase 2 section 1), its lowest point on the floor, turned and
 * lifted as a case asks.
 */
import path from 'node:path';
import fs from 'node:fs';
import { NodeIO, type Node as GltfNode } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import type { BoneRoleMap } from 'aekasha/animation';
import {
  createRagdollPlan,
  type RagdollPlan,
  type RagdollPlanInput,
  type RagdollPlanOptions,
} from '../../src/_engine/features/animation/ragdoll/RagdollPlan';
import { getRagdollReferencePoses } from '../../src/_engine/features/animation/ragdoll/RagdollPoses';
import { SRC_DIR } from '../paths';
import {
  axisAngle,
  mul,
  rotate,
  type SpikeBody,
  type SpikeJoint,
  type SpikeQuat,
  type SpikeRagdoll,
  type SpikeVec,
} from '../../src/app/scenes/thirdPersonGymScene/ragdollSpikeLayout';

/** The toolkit's humanoids a plan is made for, by their model's folder */
export const PLAN_RIGS = {
  ualMannequin: 'toolkit/models/characters/ualMannequin/ualMannequin',
  aekashaMannequin: 'toolkit/models/characters/aekashaMannequin/aekashaMannequin',
  mpfbHuman: 'toolkit/models/characters/mpfbHuman/mpfbHuman',
} as const;
/** One of {@link PLAN_RIGS} */
export type PlanRigId = keyof typeof PLAN_RIGS;

/** A GLB's skinned rig as a plan reads it */
const readPlanInputAsync = async (id: PlanRigId): Promise<RagdollPlanInput> => {
  await MeshoptDecoder.ready;
  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
  const root = (await io.read(path.join(SRC_DIR, `${PLAN_RIGS[id]}.glb`))).getRoot();
  // Every skin's joints and their ancestors (their transforms place the joints), parents first
  const members = new Set<GltfNode>();
  for (const skin of root.listSkins()) {
    for (const joint of skin.listJoints()) {
      for (let node: GltfNode | null = joint; node; node = node.getParentNode()) members.add(node);
    }
  }
  const order: GltfNode[] = [];
  const visit = (node: GltfNode) => {
    if (members.has(node)) order.push(node);
    for (const child of node.listChildren()) visit(child);
  };
  for (const scene of root.listScenes()) for (const node of scene.listChildren()) visit(node);
  const names = order.map((node) => node.getName());
  const parents = Int16Array.from(order, (node) => {
    const parent = node.getParentNode();
    return parent ? order.indexOf(parent) : -1;
  });
  const restTRS = Float32Array.from(
    order.flatMap((node) => [...node.getTranslation(), ...node.getRotation(), ...node.getScale()])
  );
  const meshes: RagdollPlanInput['meshes'][number][] = [];
  const read = (accessor: NonNullable<ReturnType<typeof root.listAccessors>[number]>) => {
    const values = new Float32Array(accessor.getCount() * accessor.getElementSize());
    const element: number[] = [];
    for (let i = 0; i < accessor.getCount(); i++) {
      // Normalized data comes back as floats
      values.set(accessor.getElement(i, element), i * accessor.getElementSize());
    }
    return values;
  };
  for (const node of root.listNodes()) {
    const mesh = node.getMesh();
    const skin = node.getSkin();
    if (!mesh || !skin || /__lod\d+$/.test(mesh.getName() || node.getName())) continue;
    const joints = Int16Array.from(skin.listJoints(), (joint) => order.indexOf(joint));
    const inverseBindMatrices = read(skin.getInverseBindMatrices()!);
    for (const primitive of mesh.listPrimitives()) {
      const position = primitive.getAttribute('POSITION');
      const skinIndex = primitive.getAttribute('JOINTS_0');
      const skinWeight = primitive.getAttribute('WEIGHTS_0');
      if (!position || !skinIndex || !skinWeight) continue;
      meshes.push({
        positions: read(position),
        skinIndex: read(skinIndex),
        skinWeight: read(skinWeight),
        joints,
        inverseBindMatrices,
      });
    }
  }
  const rigJson = JSON.parse(
    fs.readFileSync(path.join(SRC_DIR, `${PLAN_RIGS[id]}.rig.json`), 'utf8')
  ) as { roles: BoneRoleMap };
  return { rig: { names, parents, restTRS }, roles: rigJson.roles, meshes };
};

const inputs = new Map<PlanRigId, Promise<RagdollPlanInput>>();

/** A rig's plan (its GLB read once) */
export const readRigPlanAsync = async (id: PlanRigId, opts?: RagdollPlanOptions) => {
  if (!inputs.has(id)) inputs.set(id, readPlanInputAsync(id));
  const result = createRagdollPlan(await inputs.get(id)!, opts);
  if (result.error !== undefined) throw new Error(`${id}: ${result.error}`);
  return result.plan;
};

const v = (p: { x: number; y: number; z: number }): SpikeVec => ({ x: p.x, y: p.y, z: p.z });
const q = (r: { x: number; y: number; z: number; w: number }): SpikeQuat => ({ ...r });
const add = (a: SpikeVec, b: SpikeVec): SpikeVec => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
const sub = (a: SpikeVec, b: SpikeVec): SpikeVec => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });

const DEGREES = Math.PI / 180;
/** The arms' turn out of the hips for the drops */
const ARM_SPREAD = 10 * DEGREES;

/** The plan's posture for a drop: its reference posture with each arm turned out about its
 * shoulder, the bodies' positions and rotations in the rig's space */
const getDropPosture = (plan: RagdollPlan) => {
  const poses = getRagdollReferencePoses(plan).map((pose) => ({
    position: { x: pose.position[0], y: pose.position[1], z: pose.position[2] },
    rotation: {
      x: pose.rotation[0],
      y: pose.rotation[1],
      z: pose.rotation[2],
      w: pose.rotation[3],
    },
  }));
  for (const [group, sign] of [
    ['LEFT_ARM', 1],
    ['RIGHT_ARM', -1],
  ] as const) {
    const upper = plan.bodies.findIndex((b) => b.group === group);
    const shoulder = plan.joints.find((j) => j.child === upper)!;
    const chest = poses[shoulder.parent];
    const pivot = add(chest.position, rotate(chest.rotation, v(shoulder.params.anchor1)));
    const turn = axisAngle({ x: 0, y: 0, z: 1 }, sign * ARM_SPREAD);
    plan.bodies.forEach((body, b) => {
      if (body.group !== group) return;
      poses[b] = {
        position: add(pivot, rotate(turn, sub(poses[b].position, pivot))),
        rotation: mul(turn, poses[b].rotation),
      };
    });
  }
  return poses;
};

/** How far below a body's centre its capsule reaches, along `down` */
const lowestPoint = (plan: RagdollPlan, poses: ReturnType<typeof getDropPosture>) =>
  Math.min(
    ...plan.bodies.map((body, b) => {
      const up = rotate(poses[b].rotation, { x: 0, y: body.halfHeight, z: 0 });
      return poses[b].position.y - Math.abs(up.y) - body.radius;
    })
  );

const capsuleVolume = (halfHeight: number, radius: number) =>
  Math.PI * radius * radius * (2 * halfHeight) + (4 / 3) * Math.PI * radius ** 3;

/**
 * The plan as the spike's ragdoll: its drop posture turned by `rotation` about the ground under
 * it, its lowest point `lowest` over the floor and its middle at `at`'s x and z. The joints'
 * p401 cones measure nothing here (their swing and twist a whole turn): the `cone°` column is 0.
 */
export const toSpikeRagdoll = (
  plan: RagdollPlan,
  opts: { rotation: SpikeQuat; lowest: number; at?: SpikeVec; spineScale?: number }
): SpikeRagdoll => {
  const posture = getDropPosture(plan);
  const turned = posture.map((pose) => ({
    position: rotate(opts.rotation, pose.position),
    rotation: mul(opts.rotation, pose.rotation),
  }));
  const pelvis = turned[0].position;
  const lift = opts.lowest - lowestPoint(plan, turned);
  const offset: SpikeVec = {
    x: (opts.at?.x ?? 0) - pelvis.x,
    y: lift,
    z: (opts.at?.z ?? 0) - pelvis.z,
  };
  const bodies = plan.bodies.map(
    (body, b): SpikeBody => ({
      name: body.segment,
      position: add(turned[b].position, offset),
      rotation: turned[b].rotation,
      halfHeight: body.halfHeight,
      radius: body.radius,
      colliderRotation: { x: 0, y: 0, z: 0, w: 1 },
      mass: body.mass,
      density: body.mass / capsuleVolume(body.halfHeight, body.radius),
    })
  );
  const spineScale = opts.spineScale ?? 1;
  const joints = plan.joints.map((joint): SpikeJoint => {
    const base = {
      name: plan.bodies[joint.child].segment,
      parent: joint.parent,
      child: joint.child,
      anchor1: v(joint.params.anchor1),
      anchor2: v(joint.params.anchor2),
    };
    const isSpine = plan.bodies[joint.child].group === 'SPINE';
    const scale = isSpine ? spineScale : 1;
    const params = joint.params;
    if (params.type === 'REVOLUTE') {
      const limits: [number, number] = [params.limits!.min * scale, params.limits!.max * scale];
      return {
        ...base,
        kind: 'REVOLUTE',
        axis: v(params.axis),
        range: [limits[0] + joint.centre[0], limits[1] + joint.centre[0]],
        limits,
        frames: { frame1: q(params.frame1!), frame2: q(params.frame2!) },
      };
    }
    return {
      ...base,
      kind: 'SPHERICAL',
      frame1: q(params.frame1!),
      frame2: q(params.frame2!),
      limits: (['AngX', 'AngY', 'AngZ'] as const).map((axis) => ({
        axis: axis === 'AngX' ? 'ANG_X' : axis === 'AngY' ? 'ANG_Y' : 'ANG_Z',
        min: params.limits![axis]!.min * scale,
        max: params.limits![axis]!.max * scale,
      })),
      swing: [Math.PI, Math.PI],
      twist: [-Math.PI, Math.PI],
    };
  });
  return { bodies, joints };
};
