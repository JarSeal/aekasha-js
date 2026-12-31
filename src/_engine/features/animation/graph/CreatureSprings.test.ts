// p405 Phase 3: the toolkit's creature graphs on their real rigs (each GLB read in Node and
// extracted as the import does, as `HandIkHolds.test.ts` reads them: the reader is a copy, since no
// engine module outside a test imports `node:`), through the animation system at 60 Hz frames, as
// a game runs them. The tentacle (`tentacle.animGraph.json`): its spring standing on the idle's
// sway, after a strike, carried side to side, in the wind, kept out of its sac, and its reach.
// `AEK_SPRING_FIGURES=1 npx vitest run src/_engine/features/animation/graph/CreatureSprings.test.ts
// --silent=false` prints the figures.
import { readFileSync } from 'node:fs';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { beforeAll, describe, expect, test } from 'vitest';
import { DEFAULT_ECS_WORLD_ID, ECSWorld } from '../../../kernel/ecs/ECS';
import { extractPrimitives } from '../../../kernel/assets/import/GLTFExtract';
import { extractGLTFAnimationAsync } from '../AnimationGLTF';
import { animationSystem, getAnimationInstances, setAnimationRuntime } from '../AnimationSystem';
import type { AnimationData } from '../AnimationTypes';
import { requestAnimationAction, setAnimationFact, setAnimationGraphAsync } from './AnimGraphApi';
import { MODIFIER_VALUE } from './AnimGraphSeam';
import type { AnimGraphDef, AnimSpringChainDef, ClipSetDef } from './AnimGraphTypes';
import {
  createGraphTestInstance,
  graphTestRuntime,
  registerGraphTestImport,
} from './AnimGraphTestRig';
import { setAnimationTarget } from './AnimTargetApi';
import { clearClipSetMetadata } from './ClipSets';
import { POINT_FLOATS, SPRING_POINT, SPRING_STATE } from './SpringChain';

const TOOLKIT = new URL('../../../../toolkit/', import.meta.url);
const readJson = <T>(file: string) => JSON.parse(readFileSync(new URL(file, TOOLKIT), 'utf8')) as T;
const isPrinting = Boolean(process.env.AEK_SPRING_FIGURES);
const FPS = 60;

/** A GLB extracted as the import does, its textures and meshopt left out (Node has no images) */
const readImportAsync = async (importId: string, file: string) => {
  await MeshoptDecoder.ready;
  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
  const doc = await io.read(new URL(file, TOOLKIT).pathname);
  for (const texture of doc.getRoot().listTextures()) texture.dispose();
  for (const used of doc.getRoot().listExtensionsUsed()) {
    if (used.extensionName === 'EXT_meshopt_compression') used.dispose();
  }
  const glb = await io.writeBinary(doc);
  const gltf = await new GLTFLoader().parseAsync(glb.slice().buffer, '');
  const extracted = extractPrimitives(gltf, { importId });
  if (extracted.error !== undefined) throw new Error(extracted.error);
  const animation = await extractGLTFAnimationAsync(gltf, extracted);
  if (!animation) throw new Error(`${importId} has no animation`);
  registerGraphTestImport(importId, animation);
};

const print = (line: string) => {
  // eslint-disable-next-line no-console -- the measurement's figures, run only by hand
  if (isPrinting) console.info(line);
};
const cm = (metres: number) => `${(metres * 100).toFixed(1)} cm`;

const world = new ECSWorld({ id: DEFAULT_ECS_WORLD_ID, maxEntities: 8 });

/** A run's instance of `importId` on `graph` with `set`, and what the measurement reads of it */
const createRunAsync = async (importId: string, graph: AnimGraphDef, set: ClipSetDef) => {
  const { id: entityId, instance, root } = createGraphTestInstance(world, undefined, importId);
  const data = instance as AnimationData;
  expect(await setAnimationGraphAsync(entityId, graph, { clipSets: { own: set } })).toBe(true);
  const names = data.rig.names;
  const modifier = (index: number) => data.graph!.modifiers[index];
  const rootMatrix = () => {
    root.updateWorldMatrix(true, false);
    return root.matrixWorld;
  };
  /** A point in a bone's frame, in the world */
  const boneAt = (name: string, y = 0) =>
    new THREE.Vector3(0, y, 0)
      .applyMatrix4(new THREE.Matrix4().fromArray(data.worldMatrices, names.indexOf(name) * 16))
      .applyMatrix4(rootMatrix());
  /** A spring's point in its state: `SPRING_POINT.X` the last step's, `POSE_X` the pose's */
  const springPoint = (index: number, point: number, at: number = SPRING_POINT.POSE_X) =>
    new THREE.Vector3().fromArray(
      modifier(index).state!,
      SPRING_STATE.POINTS + point * POINT_FLOATS + at
    );
  /** Frames over `seconds`, `each` first with the time since the run's start */
  let time = 0;
  const run = (seconds: number, each?: (t: number) => void) => {
    const frames = Math.round(seconds * FPS);
    for (let i = 0; i < frames; i++) {
      time += 1 / FPS;
      each?.(time);
      animationSystem(world, 1 / FPS);
    }
  };
  const dispose = () => {
    world.deleteEntity(entityId);
    getAnimationInstances(world).entityIds.length = 0;
    getAnimationInstances(world).data.length = 0;
  };
  return { entityId, data, root, modifier, boneAt, springPoint, run, dispose };
};

describe('the toolkit tentacle graph', () => {
  const dir = 'models/creatures/tentacle/';
  const graph = readJson<AnimGraphDef>(`${dir}tentacle.animGraph.json`);
  // A sweep's settings over the spring's (`AEK_SPRING_TUNE='{"stiffness":0.5}'`, the figures'
  // bounds then not checked)
  const tune = process.env.AEK_SPRING_TUNE;
  if (tune)
    Object.assign(graph.modifiers!.find((m) => m.type === 'SPRING_CHAIN')!, JSON.parse(tune));
  const check = (isTrue: boolean) => {
    if (!tune) expect(isTrue).toBe(true);
  };
  const set = readJson<ClipSetDef>(`${dir}tentacle.clipSet.json`);
  const spring = graph.modifiers!.find((m) => m.type === 'SPRING_CHAIN') as AnimSpringChainDef;
  const sac = spring.colliders![0];
  /** The spring's tip: its 13th point (the 12 bones' origins, then the tip) */
  const TIP = 12;

  beforeAll(async () => {
    setAnimationRuntime(graphTestRuntime);
    clearClipSetMetadata();
    await readImportAsync('tentacle', `${dir}tentacle.glb`);
  });

  const createAsync = () => createRunAsync('tentacle', graph, set);
  type Run = Awaited<ReturnType<typeof createAsync>>;

  /** Each frame's spring offset (m, `SPRING_OFFSET`), its hits, the deepest any shown bone origin
   * but the first reaches into the sac's sphere (m, positive inside; its radius + the chain's),
   * the shown tip and the pose's */
  const watch = (r: Run) => {
    const record = {
      offsets: [] as number[],
      deepest: -Infinity,
      hits: 0,
      tips: [] as THREE.Vector3[],
      poseTips: [] as THREE.Vector3[],
    };
    const centre = new THREE.Vector3();
    const offset = sac.offset ?? [0, 0, 0];
    return {
      record,
      frame: () => {
        const values = r.modifier(0).values;
        record.offsets.push(values[MODIFIER_VALUE.SPRING_OFFSET]);
        record.hits = Math.max(record.hits, values[MODIFIER_VALUE.SPRING_HITS]);
        centre.set(offset[0], offset[1], offset[2]).add(r.boneAt('root'));
        for (let b = 2; b <= 12; b++) {
          const name = `tentacle_${String(b).padStart(2, '0')}`;
          const depth = sac.radius + spring.radius! - r.boneAt(name).distanceTo(centre);
          record.deepest = Math.max(record.deepest, depth);
        }
        record.tips.push(r.boneAt('tentacle_12', 0.125));
        record.poseTips.push(r.springPoint(0, TIP));
      },
    };
  };
  const mean = (series: number[]) => series.reduce((a, b) => a + b, 0) / series.length;
  /** The largest move a frame of a point's places */
  const largestMove = (places: THREE.Vector3[]) => {
    let largest = 0;
    for (let i = 1; i < places.length; i++) {
      largest = Math.max(largest, places[i].distanceTo(places[i - 1]));
    }
    return largest;
  };

  /** One idle loop after 2 s */
  const standAsync = async () => {
    const r = await createAsync();
    r.run(2);
    const w = watch(r);
    r.run(4, w.frame);
    r.dispose();
    return w.record;
  };

  test('standing on its sway: the shown tip near the clip’s, out of its sac', async () => {
    const record = await standAsync();
    const max = Math.max(...record.offsets);
    print(
      `standing: the tip ${cm(mean(record.offsets))} off the clip's on average, ${cm(max)} at most, its largest move a frame ${cm(largestMove(record.tips))}; the sac ${cm(-record.deepest)} clear, hits ${record.hits}`
    );
    check(max < 0.05);
    check(record.deepest < 0 && record.hits === 0);
  });

  test('a strike: the lash lags the clip’s and settles', async () => {
    const standing = Math.max(...(await standAsync()).offsets);
    const r = await createAsync();
    r.run(2);
    const w = watch(r);
    expect(requestAnimationAction(r.entityId, 'strike')).toBe(true);
    r.run(4, w.frame);
    r.dispose();
    const { offsets, deepest, hits } = w.record;
    const peak = Math.max(...offsets);
    // Settled: back within 2 cm of the standing's largest offset
    let settle = 0;
    offsets.forEach((value, i) => {
      if (value > standing + 0.02) settle = (i + 1) / FPS;
    });
    print(
      `strike: the tip ${cm(peak)} off the clip's at most, within 2 cm of the standing's from ${settle.toFixed(2)} s after the request (the clip 2 s); the sac ${cm(-deepest)} clear, hits ${hits}`
    );
    check(peak > 0.3 && peak < 0.8);
    check(settle < 1.8);
    check(deepest < 0);
  });

  test('carried side to side: it trails', async () => {
    const r = await createAsync();
    r.run(2);
    const w = watch(r);
    // From rest out 1.2 m and back over 2.4 s, twice: 1.57 m/s through the middle, 4.1 m/s² at the
    // ends
    r.run(4.8, (t) => {
      r.root.position.x = 0.6 * (1 - Math.cos((2 * Math.PI * (t - 2)) / 2.4));
      w.frame();
    });
    r.dispose();
    const { offsets, deepest } = w.record;
    const max = Math.max(...offsets);
    print(
      `carried: the tip ${cm(mean(offsets))} off on average, ${cm(max)} at most; the sac ${cm(-deepest)} clear`
    );
    check(max > 0.08 && max < 0.3);
    check(deepest < 0);
  });

  test('the wind: its Facts lean it with the wind', async () => {
    const r = await createAsync();
    r.run(2);
    setAnimationFact(r.entityId, 'windX', 10);
    r.run(3);
    const w = watch(r);
    r.run(4, w.frame);
    r.dispose();
    const { tips, poseTips } = w.record;
    const lean = mean(tips.map((tip, i) => tip.x - poseTips[i].x));
    print(`wind 10 m/s² along x: the tip ${cm(lean)} along x from the clip's on average`);
    check(lean > 0.05);
  });

  test('the reach: on its target at full weight, eased in and out', async () => {
    const r = await createAsync();
    const target = new THREE.Vector3(0.45, 0.9, 0.5);
    expect(setAnimationTarget(r.entityId, 'reach', { position: target })).toBe(true);
    // A target alone does nothing
    r.run(2);
    expect(r.modifier(1).values[MODIFIER_VALUE.WEIGHT]).toBe(0);
    const w = watch(r);
    r.run(3, (t) => {
      setAnimationFact(r.entityId, 'reaching', t < 4);
      w.frame();
    });
    r.dispose();
    const { tips } = w.record;
    // At 3.9 s: 1.9 s on
    const miss = tips[Math.round(1.9 * FPS) - 1].distanceTo(target);
    const move = largestMove(tips);
    print(
      `reach: the tip ${cm(miss)} from its target at full weight; its largest move a frame ${cm(move)}`
    );
    check(miss < 0.01);
    check(move < 0.07);
  });
});
