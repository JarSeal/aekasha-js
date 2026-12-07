import { Document, Logger, type Accessor, type Primitive } from '@gltf-transform/core';
import { quantize } from '@gltf-transform/functions';
import {
  WEIGHT_TOLERANCE,
  describeWeightQuantization,
  type WeightQuantizationCheck,
} from './gltfWeightsOptions';

/**
 * A skinned GLB's weights step (p381 Phase 1), right before `quantize()` (also run by
 * `meshopt()`): each vertex's weights are rounded to the weight bits first, so they sum to exactly
 * one, and checked against the source.
 *
 * The rounding works around gltf-transform 4.5.1's renormalization, which adds the rounding's
 * leftover to a vertex's smallest weight and wraps it in its integer array when it goes below 0
 * (`docs/issues/i265_gltf-transform-weight-renormalization-wrap.md`). Weights already on the bits'
 * steps and summing to one leave it nothing to add: `quantize()` keeps them as they are.
 *
 * The check quantizes a scratch copy of each skinned primitive's positions, joints and weights:
 * the encode itself compacts and reorders the vertices, so its output can't be compared by index.
 */

const copyAccessor = (scratch: Document, accessor: Accessor) =>
  scratch
    .createAccessor()
    .setType(accessor.getType())
    .setNormalized(accessor.getNormalized())
    .setArray(accessor.getArray()!.slice());

const listSetIndices = (prim: Primitive) => {
  const indices: number[] = [];
  for (let i = 0; prim.getAttribute(`WEIGHTS_${i}`) && prim.getAttribute(`JOINTS_${i}`); i++) {
    indices.push(i);
  }
  return indices;
};

/** The skinned primitives `quantize()` will quantize at `bits`: weights wider than that */
const listQuantizedSkins = (doc: Document, bits: number) =>
  doc
    .getRoot()
    .listMeshes()
    .flatMap((mesh, index) =>
      mesh.listPrimitives().map((prim) => ({ mesh: mesh.getName() || `mesh ${index}`, prim }))
    )
    .filter(({ prim }) => {
      const weights = prim.getAttribute('WEIGHTS_0');
      return !!prim.getAttribute('POSITION') && !!weights && weights.getComponentSize() > bits / 8;
    });

/**
 * Rounds each vertex's weights to multiples of 1 / (2^bits − 1) summing to exactly one, by the
 * largest remainder: each normalized weight rounded down, the missing steps to the largest
 * remainders (a tie to the larger weight, then the earlier one). Each weight moves less than one
 * step. A vertex without weights is left as it is; a negative weight is 0.
 */
export const roundSkinWeights = (prim: Primitive, bits: number) => {
  const sets = listSetIndices(prim);
  const steps = 2 ** bits - 1;
  const attributes = sets.map((set) => prim.getAttribute(`WEIGHTS_${set}`)!);
  const count = attributes[0]?.getCount() ?? 0;
  const element: number[] = [];
  const weights = new Array<number>(sets.length * 4);
  const units = new Array<number>(sets.length * 4);
  const order = Array.from({ length: sets.length * 4 }, (_, i) => i);
  for (let vertex = 0; vertex < count; vertex++) {
    let sum = 0;
    attributes.forEach((attribute, set) => {
      attribute.getElement(vertex, element);
      for (let i = 0; i < 4; i++) {
        weights[set * 4 + i] = Math.max(0, element[i]);
        sum += weights[set * 4 + i];
      }
    });
    if (!(sum > 0)) continue;
    let missing = steps;
    for (let i = 0; i < weights.length; i++) {
      weights[i] = (weights[i] / sum) * steps;
      units[i] = Math.floor(weights[i]);
      missing -= units[i];
    }
    order.sort(
      (a, b) => weights[b] - units[b] - (weights[a] - units[a]) || weights[b] - weights[a] || a - b
    );
    for (let i = 0; i < missing; i++) units[order[i]]++;
    attributes.forEach((attribute, set) => {
      attribute.setElement(
        vertex,
        units.slice(set * 4, set * 4 + 4).map((unit) => unit / steps)
      );
    });
  }
};

/** A vertex's weight per joint (a joint listed twice summed), scaled to sum to 1, and the sum */
const readInfluences = (prim: Primitive, sets: number[], vertex: number) => {
  const influences = new Map<number, number>();
  const joints: number[] = [];
  const weights: number[] = [];
  let sum = 0;
  for (const set of sets) {
    prim.getAttribute(`JOINTS_${set}`)!.getElement(vertex, joints);
    prim.getAttribute(`WEIGHTS_${set}`)!.getElement(vertex, weights);
    for (let i = 0; i < weights.length; i++) {
      if (!weights[i]) continue;
      influences.set(joints[i], (influences.get(joints[i]) ?? 0) + weights[i]);
      sum += weights[i];
    }
  }
  if (sum > 0) for (const [joint, weight] of influences) influences.set(joint, weight / sum);
  return { influences, sum };
};

const getLargestChange = (before: Map<number, number>, after: Map<number, number>) => {
  let largest = 0;
  for (const joint of new Set([...before.keys(), ...after.keys()])) {
    largest = Math.max(largest, Math.abs((before.get(joint) ?? 0) - (after.get(joint) ?? 0)));
  }
  return largest;
};

/**
 * Rounds (`roundSkinWeights`) and quantizes a copy of every skinned primitive's weights to `bits`
 * as the encode will, and returns, per mesh `quantize()` quantizes, how far its vertices'
 * influences moved: each vertex's largest change of one joint's share, the source's weights
 * normalized first (the encode normalizes them too). The document isn't changed.
 * @param opts.round false: gltf-transform's rounding alone, as before the step (its tests)
 */
export const checkWeightQuantizationAsync = async (
  doc: Document,
  bits: number,
  opts: { round?: boolean } = {}
): Promise<WeightQuantizationCheck[]> => {
  const scratch = new Document().setLogger(new Logger(Logger.Verbosity.SILENT));
  const copies = listQuantizedSkins(doc, bits).map(({ mesh, prim }) => {
    const sets = listSetIndices(prim);
    const copy = scratch
      .createPrimitive()
      .setAttribute('POSITION', copyAccessor(scratch, prim.getAttribute('POSITION')!));
    for (const set of sets) {
      copy
        .setAttribute(`JOINTS_${set}`, copyAccessor(scratch, prim.getAttribute(`JOINTS_${set}`)!))
        .setAttribute(
          `WEIGHTS_${set}`,
          copyAccessor(scratch, prim.getAttribute(`WEIGHTS_${set}`)!)
        );
    }
    if (opts.round !== false) roundSkinWeights(copy, bits);
    scratch.createMesh().addPrimitive(copy);
    return { mesh, source: prim, copy, sets };
  });
  if (!copies.length) return [];
  await scratch.transform(
    quantize({ pattern: /^WEIGHTS_\d+$/, quantizeWeight: bits, cleanup: false })
  );

  const byMesh = new Map<string, WeightQuantizationCheck>();
  for (const { mesh, source, copy, sets } of copies) {
    const check = byMesh.get(mesh) ?? { mesh, vertices: 0, over: 0, unnormalized: 0, max: 0 };
    byMesh.set(mesh, check);
    const count = source.getAttribute('POSITION')!.getCount();
    for (let vertex = 0; vertex < count; vertex++) {
      const before = readInfluences(source, sets, vertex);
      const after = readInfluences(copy, sets, vertex);
      const change = getLargestChange(before.influences, after.influences);
      check.vertices++;
      check.max = Math.max(check.max, change);
      if (change <= WEIGHT_TOLERANCE) continue;
      check.over++;
      if (before.sum > 0 && Math.abs(after.sum - 1) > WEIGHT_TOLERANCE) check.unnormalized++;
    }
  }
  return [...byMesh.values()];
};

/**
 * The step: checks the skinned primitives' weights at `bits` (warning for each mesh past
 * {@link WEIGHT_TOLERANCE}), then rounds them (`roundSkinWeights`). Run right before the
 * quantizing transform.
 */
export const prepareSkinWeightsAsync = async (
  doc: Document,
  bits: number,
  warn: (message: string) => void
) => {
  for (const check of await checkWeightQuantizationAsync(doc, bits)) {
    if (check.over) warn(describeWeightQuantization(check, bits));
  }
  for (const { prim } of listQuantizedSkins(doc, bits)) roundSkinWeights(prim, bits);
};
