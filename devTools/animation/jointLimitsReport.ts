/* eslint-disable no-console -- a command's own output */
/**
 * p401 Phase 2's joint limits report: how far a toolkit rig's resolved joint limits (the engine's
 * `HUMANOID_JOINT_LIMITS` under its `*.rig.json`'s `limits`; the robotic arm's its own, by bone
 * name) move its clips' keys, per bone, for tuning the defaults and a rig's own. A limit should leave a clip's pose alone: a solver starts
 * from it, and a joint it turns snaps into its limit.
 *
 *   npx tsx devTools/animation/jointLimitsReport.ts
 *     [--rigs ualMannequin,aekashaMannequin,mpfbHuman,roboticArm]
 *     [--threshold 2] [--all]
 *
 * For each bone with a limit, over every rotation key of the rig's clip libraries (the keys as
 * they are, not sampled between): `moved`, the angle the limit turns a key (p50, p99, the largest)
 * and the share of keys it turns more than `--threshold` degrees. A hinge drops a key's turns off
 * its axis (`off axis`, the clips' own: the UAL clips' calves and forearms carry the limb's twist)
 * and clamps its angle (`range`, what the hinge's range alone moves): its `moved` is both. A
 * swing-twist joint's keys are split as its limit splits them: the swing about its two swing axes
 * and the twist, each `p1..p99` (what to set its `swing` and `twist` from). The
 * bones whose share over the threshold is above 1 % (or every bone, `--all`) are printed, then
 * each rig's sum.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import {
  createRigJointLimits,
  resolveRigJointLimits,
  type JointLimitRig,
} from '../../src/_engine/features/animation/graph/JointLimits';
import {
  JOINT_KIND,
  JOINT_LIMIT,
  JOINT_LIMIT_FLOATS,
  applyHingeLimit,
  applySwingTwistLimit,
} from '../../src/_engine/features/animation/graph/PoseIK';
import type { RigAsset } from '../../src/_engine/schemas';
import { SRC_DIR } from '../paths';

const TOOLKIT = path.join(SRC_DIR, 'toolkit');
const UAL_CLIPS = ['ualHumanoid/ualHumanoid.glb', 'ualHumanoid/ualHumanoid_gapClips.glb'].map(
  (file) => path.join(TOOLKIT, 'animations', file)
);
const MPFB = path.join(TOOLKIT, 'models/characters/mpfbHuman');
const ARM = path.join(TOOLKIT, 'models/machines/roboticArm');

/** The toolkit's rigs with limits: each rig JSON, its GLB and the clip GLBs it plays (the robotic
 * arm's its own) */
const RIGS: Record<string, { rig: string; glb: string; clips: string[] }> = {
  ualMannequin: {
    rig: path.join(TOOLKIT, 'models/characters/ualMannequin/ualMannequin.rig.json'),
    glb: path.join(TOOLKIT, 'models/characters/ualMannequin/ualMannequin.glb'),
    clips: UAL_CLIPS,
  },
  aekashaMannequin: {
    rig: path.join(TOOLKIT, 'models/characters/aekashaMannequin/aekashaMannequin.rig.json'),
    glb: path.join(TOOLKIT, 'models/characters/aekashaMannequin/aekashaMannequin.glb'),
    clips: UAL_CLIPS,
  },
  mpfbHuman: {
    rig: path.join(MPFB, 'mpfbHuman.rig.json'),
    glb: path.join(MPFB, 'mpfbHuman.glb'),
    clips: [path.join(MPFB, 'mpfbHumanClips.glb'), path.join(MPFB, 'mpfbHumanGapClips.glb')],
  },
  roboticArm: {
    rig: path.join(ARM, 'roboticArm.rig.json'),
    glb: path.join(ARM, 'roboticArm.glb'),
    clips: [path.join(ARM, 'roboticArm.glb')],
  },
};

/** A bone's figures over the clips' keys, degrees */
type BoneFigures = {
  name: string;
  key: string;
  kind: number;
  moved: number[];
  range: number[];
  offAxis: number[];
  /** A swing-twist joint's swing about its first and second swing axes, and its twist */
  swing1: number[];
  swing2: number[];
  twist: number[];
};

/**
 * A key's change from the rest split as `applySwingTwistLimit` splits it: its swing about the
 * record's two swing axes and its twist about the axis, degrees, pushed onto the bone's figures
 */
const pushSwingTwist = (
  bf: BoneFigures,
  q: Float64Array,
  rest: Float32Array,
  bone: number,
  limits: Float64Array,
  l: number
) => {
  const p = bone * 10 + 3;
  const [rx, ry, rz, rw] = [rest[p], rest[p + 1], rest[p + 2], rest[p + 3]];
  const [qx, qy, qz, qw] = q;
  let dx = rw * qx - rx * qw - ry * qz + rz * qy;
  let dy = rw * qy + rx * qz - ry * qw - rz * qx;
  let dz = rw * qz - rx * qy + ry * qx - rz * qw;
  let dw = rw * qw + rx * qx + ry * qy + rz * qz;
  if (dw < 0) [dx, dy, dz, dw] = [-dx, -dy, -dz, -dw];
  const [tx, ty, tz] = [1, 2, 3].map((i) => limits[l + i]);
  const along = dx * tx + dy * ty + dz * tz;
  const n = Math.sqrt(along * along + dw * dw) || 1;
  const [ts, tc] = [along / n, dw / n];
  const [kx, ky, kz] = [-tx * ts, -ty * ts, -tz * ts];
  let sx = dw * kx + dx * tc + dy * kz - dz * ky;
  let sy = dw * ky - dx * kz + dy * tc + dz * kx;
  let sz = dw * kz + dx * ky - dy * kx + dz * tc;
  const sw = dw * tc - dx * kx - dy * ky - dz * kz;
  if (sw < 0) [sx, sy, sz] = [-sx, -sy, -sz];
  const [ax, ay, az] = [4, 5, 6].map((i) => limits[l + i]);
  const [bx, by, bz] = [ty * az - tz * ay, tz * ax - tx * az, tx * ay - ty * ax];
  const sinHalf = Math.sqrt(sx * sx + sy * sy + sz * sz);
  const k = sinHalf > 1e-12 ? (2 * Math.atan2(sinHalf, Math.abs(sw))) / sinHalf : 0;
  const toDegrees = 180 / Math.PI;
  bf.swing1.push(k * (sx * ax + sy * ay + sz * az) * toDegrees);
  bf.swing2.push(k * (sx * bx + sy * by + sz * bz) * toDegrees);
  bf.twist.push(2 * Math.atan2(ts, tc) * toDegrees);
};

/** The angle between two unit quaternions, degrees */
const angleBetween = (a: Float64Array, b: Float64Array) => {
  const dot = Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]);
  return (2 * Math.acos(Math.min(1, dot)) * 180) / Math.PI;
};

/** The value at a share of a sorted list */
const at = (sorted: number[], share: number) =>
  sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(share * (sorted.length - 1)))] : 0;

/** A list's `p1..p99` */
const spread = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  return `${at(sorted, 0.01).toFixed(0)}..${at(sorted, 0.99).toFixed(0)}`;
};

/** `p50 / p99 / max` of a list, and its share over the threshold */
const summarize = (values: number[], threshold: number) => {
  const sorted = [...values].sort((a, b) => a - b);
  const over = values.filter((v) => v > threshold).length / (values.length || 1);
  return {
    text: `${at(sorted, 0.5).toFixed(1)} / ${at(sorted, 0.99).toFixed(1)} / ${at(sorted, 1).toFixed(1)}`,
    over,
  };
};

/** A rig's bones from its GLB's first skin, as the limits read them */
const readRig = async (io: NodeIO, file: string): Promise<JointLimitRig> => {
  const joints = (await io.read(file)).getRoot().listSkins()[0].listJoints();
  return {
    names: joints.map((joint) => joint.getName()),
    parents: Int16Array.from(joints, (joint) => {
      const parent = joint.getParentNode();
      return parent ? joints.indexOf(parent) : -1;
    }),
    restTRS: Float32Array.from(
      joints.flatMap((joint) => [
        ...joint.getTranslation(),
        ...joint.getRotation(),
        ...joint.getScale(),
      ])
    ),
  };
};

/** Each limited bone's figures over the clips' rotation keys */
const measureRigAsync = async (io: NodeIO, id: string) => {
  const files = RIGS[id];
  const asset = JSON.parse(fs.readFileSync(files.rig, 'utf8')) as RigAsset;
  const rig = await readRig(io, files.glb);
  const limits = createRigJointLimits(rig, asset.roles, asset.limits);
  // The hinges with their whole turn: what's off the axis alone
  const free = Float64Array.from(limits);
  const resolved = resolveRigJointLimits(rig, asset.roles, asset.limits);
  const figures = new Map<number, BoneFigures>();
  resolved.forEach((limit, bone) => {
    const l = bone * JOINT_LIMIT_FLOATS;
    if (!limit || limits[l + JOINT_LIMIT.KIND] === JOINT_KIND.FREE) return;
    free[l + JOINT_LIMIT.TWIST_MIN] = -Math.PI;
    free[l + JOINT_LIMIT.TWIST_MAX] = Math.PI;
    figures.set(bone, {
      name: rig.names[bone],
      key: limit.key,
      kind: limits[l + JOINT_LIMIT.KIND],
      moved: [],
      range: [],
      offAxis: [],
      swing1: [],
      swing2: [],
      twist: [],
    });
  });
  const indexOf = new Map(rig.names.map((name, i) => [name, i]));
  const key = new Float64Array(4);
  const limited = new Float64Array(4);
  const whole = new Float64Array(4);
  for (const clipFile of files.clips) {
    for (const animation of (await io.read(clipFile)).getRoot().listAnimations()) {
      for (const channel of animation.listChannels()) {
        if (channel.getTargetPath() !== 'rotation') continue;
        const bone = indexOf.get(channel.getTargetNode()?.getName() ?? '');
        const bf = bone === undefined ? undefined : figures.get(bone);
        if (bone === undefined || !bf) continue;
        const values = channel.getSampler()!.getOutput()!.getArray()!;
        const l = bone * JOINT_LIMIT_FLOATS;
        for (let i = 0; i + 3 < values.length; i += 4) {
          key.set(values.subarray(i, i + 4));
          limited.set(key);
          if (bf.kind === JOINT_KIND.HINGE) {
            whole.set(key);
            applyHingeLimit(limited, 0, rig.restTRS, bone, limits, l);
            applyHingeLimit(whole, 0, rig.restTRS, bone, free, l);
            bf.offAxis.push(angleBetween(key, whole));
            bf.range.push(angleBetween(whole, limited));
          } else {
            pushSwingTwist(bf, key, rig.restTRS, bone, limits, l);
            applySwingTwistLimit(limited, 0, rig.restTRS, bone, limits, l);
          }
          bf.moved.push(angleBetween(key, limited));
        }
      }
    }
  }
  return [...figures.values()];
};

/** The command line's `--name value` options */
const readOption = (args: string[], name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

const main = async () => {
  const args = process.argv.slice(2);
  const rigs = (readOption(args, '--rigs') ?? Object.keys(RIGS).join(',')).split(',');
  const threshold = Number(readOption(args, '--threshold') ?? 2);
  const isAll = args.includes('--all');
  const unknown = rigs.filter((id) => !RIGS[id]);
  if (unknown.length) throw new Error(`No toolkit rig ${unknown.join(', ')}`);
  await MeshoptDecoder.ready;
  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
  for (const id of rigs) {
    const figures = await measureRigAsync(io, id);
    console.log(`\n${id}: moved p50 / p99 / max (degrees), share of keys over ${threshold}°`);
    let keys = 0;
    let over = 0;
    for (const bf of figures) {
      const moved = summarize(bf.moved, threshold);
      keys += bf.moved.length;
      over += moved.over * bf.moved.length;
      if (!isAll && moved.over <= 0.01) continue;
      const hinge =
        bf.kind === JOINT_KIND.HINGE
          ? `  | range ${summarize(bf.range, threshold).text}, ${(summarize(bf.range, threshold).over * 100).toFixed(1)} % · off axis ${summarize(bf.offAxis, threshold).text}`
          : `  | swing ${spread(bf.swing1)}, ${spread(bf.swing2)} · twist ${spread(bf.twist)}`;
      console.log(
        `  ${bf.key.padEnd(22)} ${bf.name.padEnd(14)} ${bf.kind === JOINT_KIND.HINGE ? 'hinge' : 'swing'}  moved ${moved.text.padEnd(20)} ${(moved.over * 100).toFixed(1).padStart(5)} %${hinge}`
      );
    }
    console.log(
      `  ${figures.length} limited bones, ${keys} keys, ${((over / (keys || 1)) * 100).toFixed(1)} % moved over ${threshold}°`
    );
  }
};

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => {
    console.error(`✗ [jointLimitsReport] ${(error as Error).message}`);
    process.exitCode = 1;
  });
}
