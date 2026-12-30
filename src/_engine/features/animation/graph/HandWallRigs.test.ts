// p404 Phase 4's measurement: what a hand on a wall needs of the three toolkit humanoids (each GLB
// read in Node and extracted as the import does, as `HandIkHolds.test.ts` reads them: the reader a
// copy, since no engine module outside a test imports `node:`), in the rig's rest pose:
// - the palm sockets `palmL` / `palmR`, printed as the rig JSON's: +y along the fingers (the
//   hand's origin → `MIDDLE_1`), +z out of the palm (across the knuckles, `INDEX_1` − `PINKY_1`,
//   × the fingers, on the side the grip socket `weaponR` / `weaponL` sits), at the palm's skin:
//   the farthest along +z of the hand's own vertices (on its bone or one under it but the digits')
//   over the palm (from the wrist to the knuckles, within the knuckles' span from the middle
//   finger's line), skinned at the rest pose as the bounds are (`SkinnedBounds.ts`); its place
//   halfway from the wrist to the knuckles;
// - each arm: its length (the upper arm's and the forearm's), and the shoulder's height over the
//   feet (the upper arm's origin in the rig's space), for the wall's reach.
// It runs on `AEK_HAND_IK_RIGS=1`, as the other sweeps: `AEK_HAND_IK_RIGS=1 npx vitest run
// src/_engine/features/animation/graph/HandWallRigs.test.ts --silent=false`.
import { readFileSync } from 'node:fs';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { describe, expect, test } from 'vitest';
import { extractPrimitives } from '../../../kernel/assets/import/GLTFExtract';
import { extractGLTFAnimationAsync } from '../AnimationGLTF';
import type { RigSocketDef } from '../AnimationTypes';
import { computeRigWorldMatrices, computeSkinMatrices, skinPositions } from '../RigMatrices';
import type { BoneRole, BoneRoleMap } from './AnimGraphTypes';

const TOOLKIT = new URL('../../../../toolkit/', import.meta.url);
const readJson = <T>(file: string) => JSON.parse(readFileSync(new URL(file, TOOLKIT), 'utf8')) as T;
const RIGS = ['ualMannequin', 'aekashaMannequin', 'mpfbHuman'] as const;
const isSwept = Boolean(process.env.AEK_HAND_IK_RIGS);
const DEGREES = Math.PI / 180;
/** The palm's middle: this share of the wrist → `MIDDLE_1` vector from the wrist */
const PALM_MIDDLE = 0.5;
/** The digits whose vertices aren't the palm's */
const FINGERS = ['THUMB', 'INDEX', 'MIDDLE', 'RING', 'PINKY'] as const;

/** A GLB extracted as the import does, its textures and meshopt left out (Node has no images) */
const readRigGlbAsync = async (id: string) => {
  await MeshoptDecoder.ready;
  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
  const doc = await io.read(new URL(`models/characters/${id}/${id}.glb`, TOOLKIT).pathname);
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
  return { extracted, animation };
};

/** An attribute's values as floats, a normalized one denormalized */
const readFloats = (attribute: THREE.BufferAttribute | THREE.InterleavedBufferAttribute) => {
  const { count, itemSize } = attribute;
  const out = new Float32Array(count * itemSize);
  for (let i = 0; i < count; i++) {
    for (let c = 0; c < itemSize; c++) out[i * itemSize + c] = attribute.getComponent(i, c);
  }
  return out;
};

/** A socket's offset as a matrix in its bone's space */
const socketMatrix = (socket: RigSocketDef) => {
  const at = socket.position ?? { x: 0, y: 0, z: 0 };
  const angles = socket.rotation ?? { x: 0, y: 0, z: 0 };
  return new THREE.Matrix4().compose(
    new THREE.Vector3(at.x, at.y, at.z),
    new THREE.Quaternion().setFromEuler(
      new THREE.Euler(angles.x * DEGREES, angles.y * DEGREES, angles.z * DEGREES)
    ),
    new THREE.Vector3().setScalar(socket.scale ?? 1)
  );
};

const position = (m: THREE.Matrix4) => new THREE.Vector3().setFromMatrixPosition(m);
const rotation = (m: THREE.Matrix4) =>
  new THREE.Quaternion().setFromRotationMatrix(m.clone().extractRotation(m));
const round = (v: number, digits: number) => Number(v.toFixed(digits)) + 0;

/** A matrix as a rig socket's offset, rounded as the rig JSONs are (0.1 mm, 0.1°) */
const offsetOf = (m: THREE.Matrix4) => {
  const at = position(m);
  const angles = new THREE.Euler().setFromQuaternion(rotation(m));
  return {
    position: { x: round(at.x, 4), y: round(at.y, 4), z: round(at.z, 4) },
    rotation: {
      x: round(angles.x / DEGREES, 1),
      y: round(angles.y / DEGREES, 1),
      z: round(angles.z / DEGREES, 1),
    },
  };
};

type RigJson = { roles: BoneRoleMap; sockets: Record<string, RigSocketDef> };

/** A rig's rest pose (each bone's world matrix in the rig's space), its skinned vertices with each
 * one's heaviest bone, and its roles' bones */
const readRestAsync = async (id: string) => {
  const { extracted, animation } = await readRigGlbAsync(id);
  const rigJson = readJson<RigJson>(`models/characters/${id}/${id}.rig.json`);
  const { rig, skins } = animation;
  const count = rig.parents.length;
  const worldMatrices = new Float32Array(count * 16);
  computeRigWorldMatrices(rig.parents, rig.restTRS, worldMatrices);
  const rest = Array.from({ length: count }, (_, b) =>
    new THREE.Matrix4().fromArray(worldMatrices, b * 16)
  );
  const vertices: { at: THREE.Vector3; bone: number }[] = [];
  for (const skin of skins) {
    const skinMatrices = new Float32Array(skin.joints.length * 16);
    computeSkinMatrices(worldMatrices, skin.joints, skin.inverseBindMatrices, skinMatrices);
    for (const p of skin.primitives) {
      const { geometry } = extracted.primitives[p];
      const positions = geometry.getAttribute('position');
      const skinIndex = readFloats(geometry.getAttribute('skinIndex'));
      const skinWeight = readFloats(geometry.getAttribute('skinWeight'));
      const skinned = new Float32Array(positions.count * 3);
      skinPositions(readFloats(positions), skinIndex, skinWeight, skinMatrices, skinned);
      for (let v = 0; v < positions.count; v++) {
        let heaviest = 0;
        for (let k = 1; k < 4; k++) {
          if (skinWeight[v * 4 + k] > skinWeight[v * 4 + heaviest]) heaviest = k;
        }
        vertices.push({
          at: new THREE.Vector3().fromArray(skinned, v * 3),
          bone: skin.joints[skinIndex[v * 4 + heaviest]],
        });
      }
    }
  }
  const boneOf = (role: BoneRole) => {
    const bone = rig.names.indexOf(rigJson.roles[role]!);
    expect(bone, `${id} ${role}`).toBeGreaterThanOrEqual(0);
    return bone;
  };
  /** Whether `bone` is `of` or below it */
  const isUnder = (bone: number, of: number) => {
    for (let b = bone; b >= 0; b = rig.parents[b]) if (b === of) return true;
    return false;
  };
  return { rigJson, rest, vertices, boneOf, isUnder };
};
type Rest = Awaited<ReturnType<typeof readRestAsync>>;

/** A side's palm in the rig's space (its frame, the skin's depth over the palm's middle) and as
 * its hand's socket */
const measurePalm = (rest: Rest, side: 'LEFT' | 'RIGHT') => {
  const hand = rest.boneOf(`${side}_HAND`);
  const at = (role: BoneRole) => position(rest.rest[rest.boneOf(role)]);
  const wrist = position(rest.rest[hand]);
  const knuckles = at(`${side}_MIDDLE_1`).sub(wrist);
  const fingers = knuckles.clone().normalize();
  const across = at(`${side}_INDEX_1`).sub(at(`${side}_PINKY_1`));
  const normal = new THREE.Vector3().crossVectors(fingers, across).normalize();
  // The palm's side: where the hand's grip socket sits
  const grip = position(
    rest.rest[hand]
      .clone()
      .multiply(socketMatrix(rest.rigJson.sockets[side === 'LEFT' ? 'weaponL' : 'weaponR']))
  );
  if (grip.clone().sub(wrist).dot(normal) < 0) normal.negate();
  const middle = wrist.clone().addScaledVector(knuckles, PALM_MIDDLE);
  const sideways = new THREE.Vector3().crossVectors(fingers, normal);
  const span = across.length();
  // The hand's own vertices: on its bone or one under it (MPFB's metacarpals), not a finger's
  const digits = FINGERS.map((finger) => rest.boneOf(`${side}_${finger}_1`));
  let depth = -Infinity;
  let back = Infinity;
  let counted = 0;
  for (const { at: v, bone } of rest.vertices) {
    if (!rest.isUnder(bone, hand) || digits.some((digit) => rest.isUnder(bone, digit))) continue;
    const offset = v.clone().sub(middle);
    const along = offset.dot(normal);
    const length = offset.dot(fingers) / knuckles.length();
    if (Math.abs(length) > PALM_MIDDLE || Math.abs(offset.dot(sideways)) > span) continue;
    counted++;
    if (along > depth) depth = along;
    if (along < back) back = along;
  }
  const palm = middle.clone().addScaledVector(normal, depth);
  const frame = new THREE.Matrix4().makeBasis(sideways, fingers, normal).setPosition(palm);
  const socket = rest.rest[hand].clone().invert().multiply(frame);
  return { frame, socket, depth, back, counted, knuckles: knuckles.length(), hand };
};

/** A side's arm: its length and its shoulder's height, in the rig's space */
const measureArm = (rest: Rest, side: 'LEFT' | 'RIGHT') => {
  const shoulder = position(rest.rest[rest.boneOf(`${side}_UPPER_ARM`)]);
  const elbow = position(rest.rest[rest.boneOf(`${side}_LOWER_ARM`)]);
  const wrist = position(rest.rest[rest.boneOf(`${side}_HAND`)]);
  return {
    length: shoulder.distanceTo(elbow) + elbow.distanceTo(wrist),
    shoulder,
  };
};

describe.skipIf(!isSwept)('the palms and the arms on the toolkit rigs', () => {
  test.each(RIGS)(
    '%s',
    async (id) => {
      const rest = await readRestAsync(id);
      const sockets: Record<string, RigSocketDef> = {};
      const palms = { LEFT: measurePalm(rest, 'LEFT'), RIGHT: measurePalm(rest, 'RIGHT') };
      for (const side of ['LEFT', 'RIGHT'] as const) {
        const palm = palms[side];
        // The palm's skin over the bone line, and enough of the hand's vertices to find it
        expect(palm.depth, `${side} depth`).toBeGreaterThan(0);
        expect(palm.counted, `${side} vertices`).toBeGreaterThan(4);
        const socket: RigSocketDef = { role: `${side}_HAND`, ...offsetOf(palm.socket) };
        sockets[side === 'LEFT' ? 'palmL' : 'palmR'] = socket;
        // Its rounding within the JSON's (the Euler's y is near ±90°, where x and z share a turn)
        const rounded = socketMatrix(socket);
        expect(position(rounded).distanceTo(position(palm.socket)) * 100).toBeLessThan(0.01);
        expect(rotation(rounded).angleTo(rotation(palm.socket)) / DEGREES).toBeLessThan(0.1);
        // The rig JSON's (p404 Phase 4 section 4) is the one printed
        const name = side === 'LEFT' ? 'palmL' : 'palmR';
        expect(rest.rigJson.sockets[name], `${id}'s ${name}`).toEqual(socket);
      }
      // The rest pose is symmetric (p404 Phase 3): each palm the other's mirror through the rig's x,
      // its frame conjugated by the mirror so it stays right-handed
      const mirror = new THREE.Matrix4().makeScale(-1, 1, 1);
      const mirrored = mirror.clone().multiply(palms.RIGHT.frame).multiply(mirror);
      const cm = position(palms.LEFT.frame).distanceTo(position(mirrored)) * 100;
      const degrees = rotation(palms.LEFT.frame).angleTo(rotation(mirrored)) / DEGREES;
      const arms = { LEFT: measureArm(rest, 'LEFT'), RIGHT: measureArm(rest, 'RIGHT') };
      const lines = [
        `\n${id}: the palm sockets (rig JSON), the left palm ${cm.toFixed(3)} cm ${degrees.toFixed(3)}° from the right one's mirror`,
        JSON.stringify(sockets, null, 2),
      ];
      for (const side of ['LEFT', 'RIGHT'] as const) {
        const { length, shoulder } = arms[side];
        const palm = palms[side];
        lines.push(
          `${side}: arm ${(length * 100).toFixed(1)} cm, shoulder ${(shoulder.y * 100).toFixed(1)} cm up, ${(shoulder.x * 100).toFixed(1)} cm out; the palm's skin ${(palm.depth * 100).toFixed(2)} cm over its middle and the back's ${(-palm.back * 100).toFixed(2)} under it (${palm.counted} vertices), wrist to knuckles ${(palm.knuckles * 100).toFixed(1)} cm`
        );
      }
      // eslint-disable-next-line no-console -- the measurement's figures, run only by hand
      console.log(lines.join('\n'));
      expect(cm).toBeLessThan(0.05);
      expect(degrees).toBeLessThan(0.5);
    },
    30_000
  );
});
