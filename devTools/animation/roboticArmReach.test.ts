import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { compileAnimGraph } from '../../src/_engine/features/animation/graph/AnimGraphCompile';
import type { AnimChainIkDef } from '../../src/_engine/features/animation/graph/AnimGraphTypes';
import { createRigJointLimits } from '../../src/_engine/features/animation/graph/JointLimits';
import {
  IK_SOLVE,
  IK_SOLVE_FLOATS,
  JOINT_LIMIT_FLOATS,
  solveCcd,
} from '../../src/_engine/features/animation/graph/PoseIK';
import {
  MESH,
  MESH_FLOATS,
  writeChainMesh,
} from '../../src/_engine/features/animation/graph/PoseMath';
import { AnimGraphAssetSchema, RigAssetSchema } from '../../src/_engine/schemas';
import { readArmRigAsync } from '../bench/ikSpikeRig';
import type { IkSpikeRig } from '../bench/ikSpikeCases';
import { SRC_DIR } from '../paths';

// The toolkit's robot arm graph (`roboticArm.animGraph.json`) on the arm's real rig (its GLB):
// its three CHAIN_IKs as the runtime runs them (`IkModifiers.ts`' `applyChainIk`: the chain's mesh
// written, `solveCcd` with the rig JSON's limits), each solve from `Idle_Loop`'s first frame,
// toward points over the floor all round the arm out to the example's reach (1.1 m). The turret
// turns its reach plane to the wrist's target (alone: in one chain with the pitches, a target
// square to the plane gave arm1 and arm2 nothing to turn toward and missed by up to a metre), the
// arm puts the wrist's pivot 0.24 m over the grip point, the claw points at it: the claw ends on
// the point, pointing straight down, its fingers pinching across the reach (the turret's x), so an
// item stood that way is held square. Past 1.1 m the arm is nearly straight, where CCD converges
// slowly: at 1.2 m and 0.5 m up 20 iterations left 6 mm and 4°.

const DIR = path.join(SRC_DIR, 'toolkit/models/machines/roboticArm');
const readJson = (file: string): unknown =>
  JSON.parse(fs.readFileSync(path.join(DIR, file), 'utf8'));

const GRAPH = AnimGraphAssetSchema.parse(readJson('roboticArm.animGraph.json'));
const RIG = RigAssetSchema.parse(readJson('roboticArm.rig.json'));
const GRIP = RIG.sockets!.grip.position!.y!;

/** Where the example puts the grip point: an item's middle on the floor (0.06 m up), the hover
 * over it, and two heights between, from the reach's inside to its outside, every 15° round */
const HEIGHTS = [0.06, 0.2, 0.31, 0.5];
const RADII = [0.45, 0.6, 0.8, 1.0, 1.1];
const ANGLES = Array.from({ length: 24 }, (_, i) => (i * 15 * Math.PI) / 180);

/** One CHAIN_IK of the graph, set up as the runtime's attach does */
type Chain = {
  path: Int16Array;
  chain: Int16Array;
  limits: Float64Array;
  solve: Float64Array;
};

const createChain = (rig: IkSpikeRig, def: AnimChainIkDef, parents: Int16Array): Chain => {
  const from = rig.names.indexOf(def.from);
  const path: number[] = [];
  for (let b = rig.names.indexOf(def.to); b >= 0; b = parents[b]) {
    path.unshift(b);
    if (b === from) break;
  }
  const chain: number[] = [];
  for (let b = parents[path[0]]; b >= 0; b = parents[b]) chain.unshift(b);
  const records = createRigJointLimits(
    { names: rig.names, parents, restTRS: Float32Array.from(rig.restTRS) },
    {},
    RIG.limits
  );
  const limits = new Float64Array(path.length * JOINT_LIMIT_FLOATS);
  path.forEach((bone, i) =>
    limits.set(
      records.subarray(bone * JOINT_LIMIT_FLOATS, (bone + 1) * JOINT_LIMIT_FLOATS),
      i * JOINT_LIMIT_FLOATS
    )
  );
  const solve = new Float64Array(IK_SOLVE_FLOATS);
  solve[IK_SOLVE.ITERATIONS] = def.iterations ?? 10;
  solve[IK_SOLVE.TOLERANCE] = def.tolerance ?? 0.001;
  const socket = typeof def.tip === 'string' ? RIG.sockets![def.tip].position : undefined;
  const [tx, ty, tz] = Array.isArray(def.tip) ? def.tip : [socket?.x, socket?.y, socket?.z];
  solve[IK_SOLVE.TIP_X] = tx ?? 0;
  solve[IK_SOLVE.TIP_Y] = ty ?? 0;
  solve[IK_SOLVE.TIP_Z] = tz ?? 0;
  return {
    path: Int16Array.from(path),
    chain: Int16Array.from([...chain, ...path]),
    limits,
    solve,
  };
};

/** Rotates (x, y, z) by the quaternion at `mesh[o..]` */
const rotate = (mesh: Float64Array, o: number, x: number, y: number, z: number) => {
  const qx = mesh[o + MESH.QX];
  const qy = mesh[o + MESH.QY];
  const qz = mesh[o + MESH.QZ];
  const qw = mesh[o + MESH.QW];
  const tx = 2 * (qy * z - qz * y);
  const ty = 2 * (qz * x - qx * z);
  const tz = 2 * (qx * y - qy * x);
  return [
    x + qw * tx + (qy * tz - qz * ty),
    y + qw * ty + (qz * tx - qx * tz),
    z + qw * tz + (qx * ty - qy * tx),
  ];
};

describe('the robot arm graph', () => {
  let rig: IkSpikeRig;
  beforeAll(async () => {
    rig = await readArmRigAsync();
  });

  it('compiles', () => {
    expect(() => compileAnimGraph(GRAPH)).not.toThrow();
  });

  it('puts the claw on a point all round the arm, pointing down, pinching across the reach', () => {
    const parents = Int16Array.from(rig.parents);
    const rest = Float32Array.from(rig.restTRS);
    const start = Float32Array.from(rig.startTRS);
    const pose = new Float32Array(start);
    const mesh = new Float64Array(rig.names.length * MESH_FLOATS);
    const chains = (GRAPH.modifiers ?? []).map((def) => {
      expect(def.type).toBe('CHAIN_IK');
      return createChain(rig, def as AnimChainIkDef, parents);
    });
    const target = new Float64Array(3);
    const wrist = rig.names.indexOf('wrist');
    const all = Int16Array.from(rig.names.map((_, i) => i));
    let worstMiss = 0;
    let worstDown = 0;
    let worstPinch = 0;
    let iterations = 0;
    for (const y of HEIGHTS) {
      for (const r of RADII) {
        for (const a of ANGLES) {
          const x = r * Math.sin(a);
          const z = r * Math.cos(a);
          pose.set(start);
          chains.forEach((chain, c) => {
            // The turret's and the arm's target is the wrist's pivot over the point, the claw's
            // the point
            target[0] = x;
            target[1] = c < chains.length - 1 ? y + GRIP : y;
            target[2] = z;
            writeChainMesh(pose, parents, chain.chain, mesh);
            solveCcd(pose, parents, rest, mesh, chain.path, chain.limits, target, 0, chain.solve);
            iterations += chain.solve[IK_SOLVE.ITERATIONS_USED];
          });
          writeChainMesh(pose, parents, all, mesh);
          const o = wrist * MESH_FLOATS;
          const [gx, gy, gz] = rotate(mesh, o, 0, GRIP * mesh[o + MESH.SCALE], 0);
          const miss = Math.hypot(
            mesh[o + MESH.X] + gx - x,
            mesh[o + MESH.Y] + gy - y,
            mesh[o + MESH.Z] + gz - z
          );
          const along = rotate(mesh, o, 0, 1, 0);
          const pinch = rotate(mesh, o, 1, 0, 0);
          worstMiss = Math.max(worstMiss, miss);
          worstDown = Math.max(worstDown, Math.acos(Math.min(1, -along[1])));
          // The pinch axis square to the reach (x, z)
          worstPinch = Math.max(worstPinch, Math.abs((pinch[0] * x + pinch[2] * z) / r));
        }
      }
    }
    // Measured (2026-12-28): 480 points, the worst miss 0.85 mm, the claw 0.52° off down, the
    // pinch exact, 11.5 iterations a solve of the three chains on average
    expect(worstMiss).toBeLessThan(0.001);
    expect((worstDown * 180) / Math.PI).toBeLessThan(1);
    expect(worstPinch).toBeLessThan(1e-4);
    expect(iterations / (HEIGHTS.length * RADII.length * ANGLES.length)).toBeLessThan(20);
  });
});
