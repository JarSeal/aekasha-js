import { Document, Logger, type Primitive } from '@gltf-transform/core';
import { meshopt, quantize } from '@gltf-transform/functions';
import { MeshoptEncoder } from 'meshoptimizer';
import { describe, expect, it } from 'vitest';
import {
  checkWeightQuantizationAsync,
  prepareSkinWeightsAsync,
  roundSkinWeights,
} from './gltfWeights';
import { describeWeightQuantization } from './gltfWeightsOptions';

// p381 Phase 1: skinned primitives of random weights, `influences` per vertex over consecutive
// joints, normalized

/** A seeded LCG in [0, 1) */
const createRandom = (seed: number) => {
  let state = seed;
  return () => (state = (state * 1664525 + 1013904223) >>> 0) / 2 ** 32;
};

const createSkinned = (
  doc: Document,
  opts: { name?: string; vertices: number; influences: number; seed?: number }
) => {
  const random = createRandom(opts.seed ?? 7);
  const sets = Math.ceil(opts.influences / 4);
  const weights = Array.from({ length: sets }, () => new Float32Array(opts.vertices * 4));
  const joints = Array.from({ length: sets }, () => new Uint16Array(opts.vertices * 4));
  for (let vertex = 0; vertex < opts.vertices; vertex++) {
    const raw = Array.from({ length: opts.influences }, random);
    const sum = raw.reduce((a, b) => a + b, 0);
    raw.forEach((value, i) => {
      weights[i >> 2][vertex * 4 + (i % 4)] = value / sum;
      joints[i >> 2][vertex * 4 + (i % 4)] = i;
    });
  }
  const prim = doc.createPrimitive().setAttribute(
    'POSITION',
    doc
      .createAccessor()
      .setType('VEC3')
      .setArray(new Float32Array(opts.vertices * 3).map((_, i) => i % 7))
  );
  for (let set = 0; set < sets; set++) {
    prim
      .setAttribute(`WEIGHTS_${set}`, doc.createAccessor().setType('VEC4').setArray(weights[set]))
      .setAttribute(`JOINTS_${set}`, doc.createAccessor().setType('VEC4').setArray(joints[set]));
  }
  doc.createMesh(opts.name ?? '').addPrimitive(prim);
  return prim;
};

const createDoc = () => new Document().setLogger(new Logger(Logger.Verbosity.SILENT));

/** Each vertex's weights as stored, summed over its sets */
const sumStoredWeights = (prim: Primitive) => {
  const sets = [0, 1, 2].filter((set) => prim.getAttribute(`WEIGHTS_${set}`));
  const count = prim.getAttribute('WEIGHTS_0')!.getCount();
  return Array.from({ length: count }, (_, vertex) =>
    sets.reduce((sum, set) => {
      const array = prim.getAttribute(`WEIGHTS_${set}`)!.getArray()!;
      return (
        sum +
        Number(array[vertex * 4]) +
        Number(array[vertex * 4 + 1]) +
        Number(array[vertex * 4 + 2]) +
        Number(array[vertex * 4 + 3])
      );
    }, 0)
  );
};

const STEP = 1 / 255;

describe('checkWeightQuantizationAsync', () => {
  it('keeps every influence within one 8-bit step with 4 influences, and leaves the source as it is', async () => {
    const doc = createDoc();
    const prim = createSkinned(doc, { name: 'Mannequin', vertices: 2000, influences: 4 });
    const source = prim.getAttribute('WEIGHTS_0')!.getArray()!.slice();
    const [check] = await checkWeightQuantizationAsync(doc, 8);
    expect(check).toMatchObject({ mesh: 'Mannequin', vertices: 2000, over: 0, unnormalized: 0 });
    expect(check.max).toBeGreaterThan(0);
    expect(check.max).toBeLessThanOrEqual(STEP + 1e-6);
    expect(prim.getAttribute('WEIGHTS_0')!.getArray()).toEqual(source);
  });

  it("finds the vertices gltf-transform's own rounding wraps, and none once rounded (i265)", async () => {
    // These seeded weights hold two vertices (825 and 989) whose smallest 8-bit weight wraps. When
    // this stops finding them, gltf-transform is fixed: remove the workaround (i265)
    const doc = createDoc();
    createSkinned(doc, { vertices: 1000, influences: 8 });
    const [raw] = await checkWeightQuantizationAsync(doc, 8, { round: false });
    expect(raw.mesh).toBe('mesh 0');
    expect(raw.unnormalized).toBeGreaterThanOrEqual(2);
    expect(raw.over).toBeGreaterThanOrEqual(raw.unnormalized);
    expect(raw.max).toBeGreaterThan(0.4);
    expect(describeWeightQuantization(raw, 8)).toMatch(
      /^mesh "mesh 0": 8-bit skin weights move \d+ of 1000 vertices' influences by more than 0\.01 \(at most 0\.\d{3}, \d+ of them no longer summing to 1 .*"weightBits": 16/
    );
    const [rounded] = await checkWeightQuantizationAsync(doc, 8);
    expect(rounded).toMatchObject({ over: 0, unnormalized: 0 });
    expect(rounded.max).toBeLessThanOrEqual(STEP + 1e-6);
    const [wide] = await checkWeightQuantizationAsync(doc, 16);
    expect(wide).toMatchObject({ over: 0, unnormalized: 0 });
    expect(wide.max).toBeLessThan(1e-4);
  });

  it('compares with the source normalized, and sums a joint listed twice', async () => {
    const doc = createDoc();
    const prim = createSkinned(doc, { name: 'arm', vertices: 2, influences: 4 });
    // Sums to 2, joint 3 twice: 0.25, 0.25 and 0.5 once normalized
    prim
      .getAttribute('WEIGHTS_0')!
      .setArray(new Float32Array([0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5]));
    prim.getAttribute('JOINTS_0')!.setArray(new Uint16Array([1, 2, 3, 3, 1, 2, 3, 3]));
    const [check] = await checkWeightQuantizationAsync(doc, 8);
    expect(check).toMatchObject({ over: 0, unnormalized: 0 });
    expect(check.max).toBeLessThan(STEP);
  });

  it('skips a mesh without a skin and weights already as small', async () => {
    const doc = createDoc();
    doc
      .createMesh('rock')
      .addPrimitive(
        doc
          .createPrimitive()
          .setAttribute(
            'POSITION',
            doc.createAccessor().setType('VEC3').setArray(new Float32Array(9))
          )
      );
    const prim = createSkinned(doc, { name: 'quantized', vertices: 4, influences: 4 });
    const weights = prim.getAttribute('WEIGHTS_0')!;
    weights.setArray(new Uint8Array(16).fill(64)).setNormalized(true);
    expect(await checkWeightQuantizationAsync(doc, 8)).toEqual([]);
    // quantize() never widens weights: 8-bit ones stay as they are at 16 bits too
    expect(await checkWeightQuantizationAsync(doc, 16)).toEqual([]);
  });
});

describe('roundSkinWeights', () => {
  it('rounds each vertex to steps summing to one, each within a step, and is stable', () => {
    const doc = createDoc();
    const prim = createSkinned(doc, { vertices: 500, influences: 8 });
    const before = [0, 1].map((set) =>
      Array.from(prim.getAttribute(`WEIGHTS_${set}`)!.getArray() as ArrayLike<number>)
    );
    roundSkinWeights(prim, 8);
    const after = [0, 1].map((set) =>
      Array.from(prim.getAttribute(`WEIGHTS_${set}`)!.getArray() as ArrayLike<number>)
    );
    for (let set = 0; set < 2; set++) {
      after[set].forEach((weight, i) => {
        expect(Math.abs(weight * 255 - Math.round(weight * 255))).toBeLessThan(1e-4);
        expect(Math.abs(weight - before[set][i])).toBeLessThan(STEP);
      });
    }
    for (const sum of sumStoredWeights(prim)) expect(sum).toBeCloseTo(1, 5);
    roundSkinWeights(prim, 8);
    expect(
      [0, 1].map((set) =>
        Array.from(prim.getAttribute(`WEIGHTS_${set}`)!.getArray() as ArrayLike<number>)
      )
    ).toEqual(after);
  });

  it('rounds normalized 16-bit weights to 8-bit steps in place, and leaves an empty vertex', () => {
    const doc = createDoc();
    const prim = createSkinned(doc, { vertices: 2, influences: 4 });
    prim
      .getAttribute('WEIGHTS_0')!
      .setNormalized(true)
      .setArray(new Uint16Array([30000, 20000, 15535, 0, 0, 0, 0, 0]));
    roundSkinWeights(prim, 8);
    const weights = Array.from(prim.getAttribute('WEIGHTS_0')!.getArray()! as Uint16Array);
    expect(weights.slice(0, 4).every((weight) => weight % 257 === 0)).toBe(true);
    expect(weights.slice(0, 4).reduce((a, b) => a + b, 0)).toBe(65535);
    expect(weights.slice(4)).toEqual([0, 0, 0, 0]);
  });
});

describe('prepareSkinWeightsAsync', () => {
  it('leaves quantize() nothing to wrap: every vertex sums to 255, without a warning', async () => {
    const doc = createDoc();
    const prim = createSkinned(doc, { vertices: 1000, influences: 8 });
    const warnings: string[] = [];
    await prepareSkinWeightsAsync(doc, 8, (message) => warnings.push(message));
    expect(warnings).toEqual([]);
    await doc.transform(quantize({ quantizeWeight: 8 }));
    expect(prim.getAttribute('WEIGHTS_0')!.getArray()).toBeInstanceOf(Uint8Array);
    expect(new Set(sumStoredWeights(prim))).toEqual(new Set([255]));
  });
});

describe('weightBits', () => {
  it("reaches quantize() through meshopt()'s options", async () => {
    await MeshoptEncoder.ready;
    for (const bits of [8, 16]) {
      const doc = createDoc();
      doc.createBuffer();
      const prim = createSkinned(doc, { vertices: 4, influences: 4 });
      await doc.transform(meshopt({ encoder: MeshoptEncoder, quantizeWeight: bits }));
      expect(prim.getAttribute('WEIGHTS_0')!.getArray()).toBeInstanceOf(
        bits === 8 ? Uint8Array : Uint16Array
      );
    }
  });
});
