// The material layers (p396 D2, Phase 1): a key of a material's props that a registered layer
// builds into the node material once its params and TSL graph are set, before the first compile
// (decals() registers `decals`). The kernel imports no layer's code: a feature registers its own
// from its install, as an input resolver does (MaterialInputResolvers.ts). Without the key a
// layer never runs, so the material's graph is the one it has without layers. A layer's code can
// load on demand: its `loadAsync` is awaited before such a material is created.
import type * as THREE from 'three/webgpu';
import type { MaterialInputDependency } from './MaterialInputRefs';
import { getInputTexture } from './MaterialTsl';
import { lerror, lwarn } from '../../utils/Logger';
import { IS_DEBUG_ENV } from '../config/Config';

/** What a layer's `apply` gets besides the material and the value. */
export type MaterialLayerContext = {
  /** The material's id. */
  materialId: string | undefined;
  /** The registered texture of an id; one shared white texel when there's none, warned, as for a
   * TSL input's missing texture. */
  getTexture: (id: string) => THREE.Texture;
};

/** The material's props a layer's `dependencies` reads besides its value. */
export type MaterialLayerProps = {
  /** The material's id. */
  readonly id?: string;
  /** The material's type (`STANDARD`, `BASICNODEMATERIAL`, …). */
  readonly type?: string;
};

/**
 * A material layer: what a key of a material's props (`createMaterial`'s, a `*.material.json`'s)
 * builds into the node material, after its `params` and its TSL graph and before its first
 * compile. Registered with {@link registerMaterialLayer}.
 * @template T the key's value
 */
export type MaterialLayer<T = unknown> = {
  /** The props key it reads (unique; not one of the material's own keys: `params`, `inputs`, …). */
  key: string;
  /** Builds the value into the material: wraps or sets its sockets (`colorNode`, …), reading what
   * they hold. Synchronous: `dependencies` names the assets and `loadAsync` loads the code that
   * must be loaded first. Throws for a value it can't build. */
  apply(material: THREE.NodeMaterial, value: T, ctx: MaterialLayerContext): void;
  /** The assets the value needs loaded before the material is created (the textures it names),
   * for a material of these props. `ensureMaterialDependencies` asks once `loadAsync` resolved, so
   * it can be the loaded code's (none before). */
  dependencies?(value: T, props: MaterialLayerProps): MaterialInputDependency[];
  /** Loads the code `apply` needs (an `import()` kept out of the first download), awaited before
   * the material is created: by a scene load for its JSON materials (a streaming cell's listed
   * ones too) and by `ensureMaterialDependencies`. Called for each such material: return the same
   * promise once it's loading. */
  loadAsync?(value: T): Promise<void>;
};

/** The material's own keys, which no layer may take */
const MATERIAL_KEYS = new Set([
  'id',
  'type',
  'params',
  'isPersistent',
  'debugData',
  'userData',
  'tslFile',
  'tslMaterialId',
  'inputs',
  'nodes',
  'staticDefines',
]);

/** The registered layers, in registration order */
const layers: MaterialLayer[] = [];

/** Whether two registrations of a key hold the same functions */
const isSameLayer = (a: MaterialLayer, b: MaterialLayer) =>
  a === b ||
  (a.apply === b.apply && a.dependencies === b.dependencies && a.loadAsync === b.loadAsync);

/**
 * Registers a material layer: a material whose props have its `key` (not undefined) is built as a
 * node material (a plain mesh type, `STANDARD`, … as its node class, `MeshStandardNodeMaterial`,
 * …), and once its `params` and TSL graph are set the layer's `apply` builds the value into it.
 * The layers apply in registration order. A material without the key builds as it would without
 * the layer. A layer's code can stay out of the first download: its `loadAsync` loads it, awaited
 * before such a material is created (a scene load, `ensureMaterialDependencies`). Register from a feature's `install` (its context's `registerMaterialLayer`), never at
 * a module's load: a scene's JSON materials are created before its scene code runs. A key
 * registered again with the same functions does nothing; with other functions the first stay (the
 * debug env warns).
 * @param layer its key, `apply` and `dependencies`
 * @throws for a key that's one of the material's own (`params`, `inputs`, …)
 * @example
 * ```ts
 * import { registerMaterialLayer, type EngineFeature, type MaterialLayer } from 'aekasha';
 * import { float, materialColor, mix, positionWorld, smoothstep, uniform, vec4 } from 'three/tsl';
 * import type { Node } from 'three/webgpu';
 *
 * // `"myGame.dust": 0.6` on a material: its colour greyed towards the top, by that much
 * const dustLayer: MaterialLayer<number> = {
 *   key: 'myGame.dust',
 *   apply: (material, amount) => {
 *     // The colour it has: its TSL graph's, else its params' (map × color), as a vec4 the way
 *     // three's build reads it (a graph's vec3 colour gets alpha 1)
 *     const base = vec4((material.colorNode ?? materialColor) as Node<'vec4'>);
 *     const dust = smoothstep(0, 2, positionWorld.y).mul(uniform(amount));
 *     material.colorNode = vec4(mix(base.rgb, float(0.6), dust), base.a);
 *   },
 * };
 *
 * export const dust = (): EngineFeature => ({
 *   id: 'dust',
 *   install: (ctx) => ctx.registerMaterialLayer(dustLayer),
 * });
 * ```
 */
export const registerMaterialLayer = <T>(layer: MaterialLayer<T>) => {
  if (MATERIAL_KEYS.has(layer.key)) {
    throw new Error(
      `registerMaterialLayer: "${layer.key}" is one of a material's own keys: give the layer another.`
    );
  }
  const registered = layers.find((l) => l.key === layer.key);
  if (!registered) {
    layers.push(layer as MaterialLayer);
    return;
  }
  if (IS_DEBUG_ENV && !isSameLayer(registered, layer as MaterialLayer)) {
    lwarn(
      `registerMaterialLayer: the key "${layer.key}" is registered already with other functions, which stay (register these under another key).`
    );
  }
};

/** A layer's value in the props: undefined when the key isn't there */
const getLayerValue = (props: object, layer: MaterialLayer): unknown =>
  (props as Record<string, unknown>)[layer.key];

/**
 * Whether a material's props have a registered layer's key: `createMaterial` then builds it as a
 * node material.
 * @internal
 */
export const hasMaterialLayers = (props: object) =>
  layers.some((layer) => getLayerValue(props, layer) !== undefined);

/**
 * Builds the registered layers whose keys the props have into a node material, in registration
 * order, after its `params` and TSL graph.
 * @internal
 */
export const applyMaterialLayers = (mat: THREE.NodeMaterial, props: object) => {
  const materialId = (props as { id?: string }).id;
  for (const layer of layers) {
    const value = getLayerValue(props, layer);
    if (value === undefined) continue;
    const where = `layer "${layer.key}"`;
    layer.apply(mat, value, {
      materialId,
      getTexture: (textureId) => getInputTexture(textureId, where, materialId),
    });
  }
};

/**
 * The assets the registered layers whose keys the props have need loaded, each layer's
 * `dependencies`.
 * @internal
 */
export const getMaterialLayerDependencies = (props: object): MaterialInputDependency[] => {
  const dependencies: MaterialInputDependency[] = [];
  for (const layer of layers) {
    const value = getLayerValue(props, layer);
    if (value === undefined || !layer.dependencies) continue;
    dependencies.push(...layer.dependencies(value, props as MaterialLayerProps));
  }
  return dependencies;
};

/**
 * Loads the code of the registered layers whose keys the props have (each layer's `loadAsync`),
 * before the material is created. A failed load is logged, naming the layer.
 * @internal
 * @returns whether every load succeeded
 */
export const loadMaterialLayersAsync = async (props: object): Promise<boolean> => {
  const loads: Promise<boolean>[] = [];
  for (const layer of layers) {
    const value = getLayerValue(props, layer);
    if (value === undefined || !layer.loadAsync) continue;
    loads.push(
      layer.loadAsync(value).then(
        () => true,
        (err: unknown) => {
          lerror(`Material layer "${layer.key}": its code didn't load.`, err);
          return false;
        }
      )
    );
  }
  if (!loads.length) return true;
  return (await Promise.all(loads)).every(Boolean);
};
