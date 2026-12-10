**Title:** `quantize()` can wrap a vertex's smallest 8-bit skin weight to 255 when it renormalizes the weights (the vertex's weights then sum to ~2)

Status: not filed yet
File at: https://github.com/donmccurdy/glTF-Transform/issues/new?template=bug_report.md
Category: Bug, Dependencies, Assets
Found: 2026-12-07, p381 Phase 1 step 2 (the asset pipeline's skin weights check), `@gltf-transform/functions` 4.5.1
Our workaround: the asset pipeline rounds each skinned vertex's weights to the weight bits' steps, summing to exactly one, before `quantize()` / `meshopt()` (`roundSkinWeights`, `devTools/assetPipeline/gltfWeights.ts`): `quantize()` then has no leftover to add. Remove it (and bump `GLTF_WEIGHTS_VERSION`) once a fixed release is in.

Also seen in 4.5.1, not filed: `AnimationSampler` names its defaults method `getDefaultAttributes` instead of `getDefaults`, so a sampler made with `createAnimationSampler()` has a `null` interpolation (the reader sets `LINEAR`, so files read from disk are fine) and `resample()` skips it; `devTools/assetPipeline/gltfAnimation.ts` sets `LINEAR` on such samplers.

Everything below the line is the issue body, in the repository's bug report template.

---

**Describe the bug**

With `normalizeWeights: true` (the default), `quantize()` (and so `meshopt()`) renormalizes each vertex's weights after rounding them (`normalizePrimitiveWeights`). When the rounded weights' sum still isn't 1, it adds the whole leftover, in integer steps, to the last non-zero weight, which after `sortPrimitiveWeights` is the smallest:

```js
for (let j = weights.length - 1; j >= 0; j--) if (weights[j] > 0) {
	const delta = 1 - weightsSum;
	weights[j] += Math.sign(delta) * MathUtils.encodeNormalizedInt(Math.abs(delta), componentType);
	break;
}
```

When that weight is smaller than a negative leftover (eg. a 1-step weight and a leftover of −2 steps), it goes below 0, and `weights` is a slice of the attribute's own `Uint8Array` (or `Uint16Array`), so it wraps to 255 (65535). The vertex's weights then sum to about 2, and the vertex is skinned far from where it should be.

It needs a leftover of at least 2 steps, so it shows with many influences: on 1,000 random normalized 8-influence vertices, 2 wrapped at 8 bits; none of 20,000 with 4 or 5 influences did. It can happen at 16 bits too, with a weight of one step (1.5e-5), which exporters do write.

**To Reproduce**

```js
import { Document } from '@gltf-transform/core';
import { quantize } from '@gltf-transform/functions';

const doc = new Document();
// One vertex, written twice (see the note below), 8 influences summing to 1
const w = [0.0027, 0.0218, 0.1865, 0.1343, 0.1955, 0.2261, 0.0661, 0.167];
const twice = (a) => [...a, ...a];
const prim = doc
	.createPrimitive()
	.setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(new Float32Array([0, 0, 0, 1, 1, 1])))
	.setAttribute('JOINTS_0', doc.createAccessor().setType('VEC4').setArray(new Uint16Array(twice([0, 1, 2, 3]))))
	.setAttribute('WEIGHTS_0', doc.createAccessor().setType('VEC4').setArray(new Float32Array(twice(w.slice(0, 4)))))
	.setAttribute('JOINTS_1', doc.createAccessor().setType('VEC4').setArray(new Uint16Array(twice([4, 5, 6, 7]))))
	.setAttribute('WEIGHTS_1', doc.createAccessor().setType('VEC4').setArray(new Float32Array(twice(w.slice(4)))));
doc.createMesh().addPrimitive(prim);

await doc.transform(quantize());

const w0 = prim.getAttribute('WEIGHTS_0').getArray().slice(0, 4);
const w1 = prim.getAttribute('WEIGHTS_1').getArray().slice(0, 4);
console.log([...w0, ...w1]); // [58, 50, 48, 43, 34, 17, 6, 255]: sums to 511, not 255
```

Rounded to 8 bits the weights are 1, 6, 48, 34, 50, 58, 17, 43 (sum 257); the renormalization scales them back to 255 and leaves −2 steps over, which go into the sorted-last weight, the 1.

**Expected behavior**

The quantized weights sum to 1 (255 steps) and each stays within about a step of its share. Possible fixes:

1. Distribute the leftover over the weights by largest remainder (round each scaled weight down, give the missing steps to the largest remainders): each weight within one step, the sum exact, nothing to wrap.
2. Or add the leftover to the largest weight instead of the smallest (it's always at least 1/n of the sum, so it can't go below 0), clamping to the type's range.

**Versions:**

- Version: `@gltf-transform/functions` 4.5.1
- Environment: Node.js 22.13.0, Linux (WSL2)

**Additional context**

The reproduction writes the vertex twice because of a second edge case in the same function: with a single vertex and two weight sets, `templateArray.slice(0, setCount * 4)` slices `WEIGHTS_0`'s 4-element array, so the scratch array has 4 elements, not 8, and the second set's weights are dropped (the same input as one vertex gives `[74, 64, 62, 55, 0, 0, 0, 0]`). Only a one-vertex primitive with more than one set is affected.
