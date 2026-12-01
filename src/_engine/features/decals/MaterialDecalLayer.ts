// The material decal layer (p396 D2): a material's `decals` composed into its sockets by one TSL
// graph, a block per decal (a TSL loop can't index textures, and two decals may sample two
// atlases). The decal count and sources are build-time; each decal's placement and values are its
// own uniforms (`userData.uniforms.decal<i>_<name>`), so moving one rebuilds nothing. Over each
// socket as three's build reads it when it's empty: `colorNode ?? materialColor` as a vec4,
// `normalNode ?? materialNormal` (view space), `roughnessNode ?? materialRoughness`,
// `metalnessNode ?? materialMetalness`, `emissiveNode ?? materialEmissive`. A lazy chunk: the
// install's layer (`MaterialDecalLayerEntry.ts`) loads it with the first material that has decals.
import {
  clamp,
  cos,
  dFdx,
  dFdy,
  float,
  mat3,
  materialColor,
  materialEmissive,
  materialMetalness,
  materialNormal,
  materialRoughness,
  max,
  mix,
  normalView,
  positionView,
  sin,
  step,
  TBNViewMatrix,
  texture,
  uniform,
  uv,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import * as THREE from 'three/webgpu';
import type { MaterialLayerContext } from '../../kernel/assets/MaterialLayers';
import { getAtlasSlotTextureId } from '../../kernel/assets/MaterialInputRefs';
import { doesTextureExist } from '../../kernel/assets/Texture';
import { getAtlasCell, getTextureAtlasInfo } from '../../kernel/assets/TextureAtlas';
import { toThreeColor } from '../../kernel/render/ThreeMath';
import { lwarn } from '../../utils/Logger';
import type {
  MaterialAtlasDecalSource,
  MaterialBakedDecalSource,
  MaterialDecal,
  MaterialDecalPlacement,
} from './DecalTypes';
import { decalState } from './DecalState';
import { DECAL_ATLAS_SLOTS, MAX_MATERIAL_DECALS } from './MaterialDecalRefs';

// The layer's dependencies, asked once this chunk is loaded (the install's part stays small)
export { getMaterialDecalDependencies } from './MaterialDecalRefs';

type N<T extends string> = THREE.Node<T>;

/** A UV set's attribute (three's `uv(index)`, whose index the local typings leave out) */
const uvSet = uv as unknown as (index: number) => N<'vec2'>;

/** The sockets a material's decals write: colour always, the rest where the type has them */
type DecalSockets = { normal: boolean; surface: boolean; emissive: boolean };

/** A decal's uniforms (its placement and values), kept in `userData.uniforms.decal<i>_<name>`. */
export type MaterialDecalUniforms = {
  center: THREE.UniformNode<'vec2', THREE.Vector2>;
  size: THREE.UniformNode<'vec2', THREE.Vector2>;
  rotation: THREE.UniformNode<'float', number>;
  /** An `ATLAS` decal's cell rect in its atlas. */
  rect?: THREE.UniformNode<'vec4', THREE.Vector4>;
  color: THREE.UniformNode<'color', THREE.Color>;
  opacity: THREE.UniformNode<'float', number>;
  normalStrength: THREE.UniformNode<'float', number>;
  roughness?: THREE.UniformNode<'float', number>;
  emissive?: THREE.UniformNode<'color', THREE.Color>;
};

/**
 * Where a point of the mesh's UV space is in a decal: 0..1 over it (u right, v up from its
 * centre's rotation), outside it past those. What the layer's graph computes per pixel; a tool
 * picking a decal reads it.
 * @internal
 * @param u the point's u
 * @param v the point's v
 * @param out written and returned (default a new pair)
 */
export const getMaterialDecalLocalUv = (
  u: number,
  v: number,
  placement: MaterialDecalPlacement,
  out: [number, number] = [0, 0]
): [number, number] => {
  const rotation = placement.rotation ?? 0;
  const c = Math.cos(rotation);
  const s = Math.sin(rotation);
  const du = u - placement.center[0];
  const dv = v - placement.center[1];
  // The point turned by −rotation into the decal's frame
  out[0] = (du * c + dv * s) / placement.size[0] + 0.5;
  out[1] = (dv * c - du * s) / placement.size[1] + 0.5;
  return out;
};

/** The sockets the material's type reads (basic: no normal, its shader's is the geometry's), and
 * the emissive only when the material has one or a decal sets one, an `ATLAS` decal's `emissive`,
 * a `TEXT` decal's glowing fill or a `BAKED` decal's emissive texture (setting it adds a term) */
const getDecalSockets = (material: THREE.NodeMaterial, decals: readonly MaterialDecal[]) => {
  const flags = material as Partial<Record<string, unknown>>;
  return {
    normal: !flags.isMeshBasicMaterial,
    surface: Boolean(flags.isMeshStandardMaterial),
    emissive:
      Boolean(flags.emissive) ||
      decals.some(
        (decal) =>
          decal.emissive != null ||
          ((decal.source.kind === 'TEXT' || decal.source.kind === 'BAKED') &&
            Boolean(decal.source.emissive))
      ),
  } satisfies DecalSockets;
};

/**
 * The view-space frame of a UV set: three's TBN for set 0 (the normal map's, its tangents or its
 * derivative frame), else the same derivative frame of that set. A decal's tangent-space normal
 * (turned by its rotation into the UV's axes) goes through it.
 * @internal
 */
export const getMaterialDecalUvFrame = (set: number) => {
  if (set === 0) return TBNViewMatrix as unknown as N<'mat3'>;
  const st = uvSet(set);
  const q0 = dFdx(positionView) as unknown as N<'vec3'>;
  const q1 = dFdy(positionView) as unknown as N<'vec3'>;
  const st0 = dFdx(st) as unknown as N<'vec2'>;
  const st1 = dFdy(st) as unknown as N<'vec2'>;
  const n = normalView as unknown as N<'vec3'>;
  const q1perp = q1.cross(n);
  const q0perp = n.cross(q0);
  const t = q1perp.mul(st0.x).add(q0perp.mul(st1.x));
  const b = q1perp.mul(st0.y).add(q0perp.mul(st1.y));
  const scale = max(t.dot(t), b.dot(b)).inverseSqrt();
  return mat3(t.mul(scale), b.mul(scale), n) as unknown as N<'mat3'>;
};

/** A decal's uniforms from its values */
const createDecalUniforms = (
  decal: MaterialDecal,
  rect: readonly number[] | undefined,
  sockets: DecalSockets
): MaterialDecalUniforms => {
  const { center, size, rotation = 0 } = decal.uv;
  const uniforms: MaterialDecalUniforms = {
    center: uniform(new THREE.Vector2(center[0], center[1])),
    size: uniform(new THREE.Vector2(size[0], size[1])),
    rotation: uniform(rotation),
    ...(rect ? { rect: uniform(new THREE.Vector4(rect[0], rect[1], rect[2], rect[3])) } : {}),
    color: uniform(new THREE.Color(toThreeColor(decal.color ?? '#ffffff'))),
    opacity: uniform(decal.opacity ?? 1),
    normalStrength: uniform(decal.normalStrength ?? 1),
  };
  if (sockets.surface && decal.roughness != null) uniforms.roughness = uniform(decal.roughness);
  if (sockets.emissive && decal.emissive != null) {
    uniforms.emissive = uniform(new THREE.Color(toThreeColor(decal.emissive)));
  }
  return uniforms;
};

/** The material's sockets as the decals compose them, each read as three's build reads it */
type SocketNodes = {
  color: N<'vec4'>;
  normal?: N<'vec3'>;
  roughness?: N<'float'>;
  metalness?: N<'float'>;
  emissive?: N<'vec3'>;
};

const readSockets = (material: THREE.NodeMaterial, sockets: DecalSockets): SocketNodes => {
  const mat = material as THREE.MeshStandardNodeMaterial;
  const hasEmissive = Boolean((mat as { emissive?: unknown }).emissive);
  return {
    // A TSL graph's colour may be a vec3: alpha 1
    color: vec4((mat.colorNode ?? materialColor) as N<'vec4'>) as N<'vec4'>,
    ...(sockets.normal ? { normal: (mat.normalNode ?? materialNormal) as N<'vec3'> } : {}),
    ...(sockets.surface
      ? {
          roughness: (mat.roughnessNode ?? materialRoughness) as N<'float'>,
          metalness: (mat.metalnessNode ?? materialMetalness) as N<'float'>,
        }
      : {}),
    ...(sockets.emissive
      ? {
          emissive: (mat.emissiveNode ??
            (hasEmissive ? materialEmissive : vec3(0, 0, 0))) as N<'vec3'>,
        }
      : {}),
  };
};

/**
 * Where a decal is under the pixel, for its source's part of the graph: 0..1 over it, whether the
 * pixel is in it, its rotation's cosine and sine, its uniforms shared by every source, its UV set,
 * and the sockets the material has.
 * @internal
 */
export type MaterialDecalPlace = {
  local: N<'vec2'>;
  inside: N<'float'>;
  cos: N<'float'>;
  sin: N<'float'>;
  color: THREE.UniformNode<'color', THREE.Color>;
  opacity: THREE.UniformNode<'float', number>;
  normalStrength: THREE.UniformNode<'float', number>;
  set: number;
  /** Whether the material reads a normal (not basic): a source's normal is built only then. */
  hasNormal: boolean;
  /** Whether the material has an emissive socket the decals write. */
  hasEmissive: boolean;
};

/**
 * What a decal's source paints over the sockets: its albedo by its alpha (its opacity and the
 * rect's in it), and where it has them its normal (view space), roughness and metalness, and
 * emissive (none: the material's covered by its alpha).
 * @internal
 */
export type MaterialDecalLayerPaint = {
  albedo: N<'vec3'>;
  alpha: N<'float'>;
  normal?: N<'vec3'>;
  roughness?: N<'float'>;
  metalness?: N<'float'>;
  emissive?: N<'vec3'>;
  /** Light added over the emissive after it's covered (a text's glowing fill, its alpha in it). */
  glow?: N<'vec3'>;
};

/** The text decals' chunk (`MaterialTextDecals.ts`), when it's loaded */
type MaterialTextDecalsModule = typeof import('./MaterialTextDecals');

let textModule: MaterialTextDecalsModule | undefined;
let textLoading: Promise<MaterialTextDecalsModule> | undefined;

/**
 * For decals with a `TEXT` source, when `text()` is installed (the `TEXT` source's loader is set
 * then): loads the text decals' chunk (once; a failed load is tried again by the next
 * material's) and the fonts they name, in `scope`. Nothing for other decals. Here, not in the
 * layer's entry: the check and the build's preload list of the chunk stay out of the first
 * download.
 * @internal
 * @param scope `getAssetOwnerScope()` when the material's load started
 */
export const loadMaterialTextDecalsAsync = async (
  decals: readonly MaterialDecal[],
  scope: string | null | undefined
) => {
  if (!decalState.sourceLoaders.has('TEXT')) return;
  if (!decals.some((decal) => decal.source.kind === 'TEXT')) return;
  const module = await (textLoading ??= import('./MaterialTextDecals').then(
    (loaded) => (textModule = loaded),
    (error: unknown) => {
      textLoading = undefined;
      throw error;
    }
  ));
  await module.loadMaterialTextDecalFontsAsync(decals, scope);
};

/** A tangent-space normal's XY as a texture stores it (0..1), × `strength` (Z from the stored XY,
 * so 0 is flat), turned by the decal's rotation into the UV's axes, through the UV set's frame
 * into view space */
const decodeDecalNormal = (
  stored: N<'vec2'>,
  strength: N<'float'>,
  place: MaterialDecalPlace
): N<'vec3'> => {
  const xy = stored.mul(2).sub(1) as N<'vec2'>;
  // Z of a unit normal; the max keeps a filtered texel past the unit circle from going NaN
  const z = max(float(0), float(1).sub(xy.dot(xy))).sqrt();
  const scaled = xy.mul(strength) as N<'vec2'>;
  const { cos: c, sin: s } = place;
  // The decal's frame turned back by its rotation into the UV's
  const turned = vec3(
    scaled.x.mul(c).sub(scaled.y.mul(s)),
    scaled.x.mul(s).add(scaled.y.mul(c)),
    z
  );
  return getMaterialDecalUvFrame(place.set).mul(turned).normalize() as N<'vec3'>;
};

/** An `ATLAS` decal's paint: its cell's albedo and opacity, its normal and roughness, no metal */
const paintAtlasDecal = (
  decal: MaterialDecal & { source: MaterialAtlasDecalSource },
  u: MaterialDecalUniforms & { rect: NonNullable<MaterialDecalUniforms['rect']> },
  place: MaterialDecalPlace,
  atlasSize: { width: number; height: number },
  nodes: SocketNodes,
  sampleSlot: (atlas: string, slot: string, cellUv: N<'vec2'>) => N<'vec4'>
): MaterialDecalLayerPaint => {
  const { atlas } = decal.source;
  const { local, inside } = place;
  // Into the cell, kept half a texel inside it (no bilinear tap past its edge texels)
  const half = vec2(0.5 / atlasSize.width, 0.5 / atlasSize.height);
  const lo = u.rect.xy as N<'vec2'>;
  const hi = u.rect.zw as N<'vec2'>;
  const cellUv = clamp(mix(lo, hi, local), lo.add(half), hi.sub(half)) as N<'vec2'>;

  const albedoAlpha = sampleSlot(atlas, DECAL_ATLAS_SLOTS.albedoAlpha, cellUv);
  const paint: MaterialDecalLayerPaint = {
    albedo: albedoAlpha.rgb.mul(u.color) as N<'vec3'>,
    alpha: albedoAlpha.a.mul(u.opacity).mul(inside) as N<'float'>,
  };
  if (nodes.normal || nodes.roughness) {
    const data = sampleSlot(atlas, DECAL_ATLAS_SLOTS.normalRough, cellUv);
    if (nodes.normal)
      paint.normal = decodeDecalNormal(data.rg as N<'vec2'>, u.normalStrength, place);
    // A decal is paint or grime: no metal
    paint.roughness = (u.roughness ?? data.b) as N<'float'>;
    paint.metalness = float(0) as unknown as N<'float'>;
  }
  if (u.emissive) paint.emissive = u.emissive as unknown as N<'vec3'>;
  return paint;
};

/**
 * A `BAKED` decal's paint: its textures sampled at its 0..1 (the UV square, placed whole): the
 * albedo (× `color`) by its coverage (× `opacity`); the normal (× `normalStrength`), roughness and
 * metalness from `normalRough`; the emissive added as a glow (premultiplied: the material's own is
 * covered by the coverage). Composited as one decal, it gives what the decals it was baked from
 * gave (their paints over a transparent base).
 */
const paintBakedDecal = (
  source: MaterialBakedDecalSource,
  u: MaterialDecalUniforms,
  place: MaterialDecalPlace,
  nodes: SocketNodes,
  sampleTexture: (id: string, at: N<'vec2'>) => N<'vec4'>
): MaterialDecalLayerPaint => {
  const { local, inside } = place;
  const albedo = sampleTexture(source.albedo, local);
  const paint: MaterialDecalLayerPaint = {
    albedo: albedo.rgb.mul(u.color) as N<'vec3'>,
    alpha: albedo.a.mul(u.opacity).mul(inside) as N<'float'>,
  };
  if (source.normalRough && (nodes.normal || nodes.roughness)) {
    const data = sampleTexture(source.normalRough, local);
    if (nodes.normal)
      paint.normal = decodeDecalNormal(data.rg as N<'vec2'>, u.normalStrength, place);
    paint.roughness = data.b as N<'float'>;
    paint.metalness = data.a as N<'float'>;
  }
  if (source.emissive && nodes.emissive) {
    paint.glow = sampleTexture(source.emissive, local)
      .rgb.mul(source.emissiveScale ?? 1)
      .mul(u.opacity)
      .mul(inside) as N<'vec3'>;
  }
  return paint;
};

/** The textures a `BAKED` decal samples on these sockets that aren't registered (it's left out
 * then: a missing one would be a white texel over the whole mesh) */
const getMissingBakedTextures = (source: MaterialBakedDecalSource, nodes: SocketNodes) =>
  [
    source.albedo,
    nodes.normal || nodes.roughness ? source.normalRough : undefined,
    nodes.emissive ? source.emissive : undefined,
  ].filter((id): id is string => Boolean(id) && !doesTextureExist(id as string));

/**
 * Builds a material's decals into its sockets (`decals()`' material layer): each decal's source
 * painted where its UV rect covers the mesh, in order, each by its alpha (× its opacity). An
 * `ATLAS` decal's cell: its albedo (× `color`) over the colour, its normal (× `normalStrength`,
 * turned by its rotation, through the mesh's tangent frame into view space) over the normal, its
 * roughness (its cell's, or `roughness`) and metalness 0 over a standard or physical material's,
 * its `emissive` (or none, covering the material's) over the emissive. A `TEXT` decal's text
 * (`MaterialTextDecals.ts`): its fill and outline (× `color`) over the colour, worn and cut by its
 * `wear` and `stencil`, its paint's bevel (`paint.thickness`, × `normalStrength`) over the normal,
 * its paint's roughness and metalness, covering the emissive, its `emissive` glow added. A
 * `BAKED` decal's textures (`paintBakedDecal`): the decals baked into them, as one decal. A decal
 * whose atlas, cell or baked textures aren't loaded, whose font or text code isn't
 * (`loadMaterialTextDecalsAsync`), is left out, warned; past `MAX_MATERIAL_DECALS` the rest,
 * warned; a terrain material's all (a decal set is its route).
 * @internal
 */
export const applyMaterialDecals = (
  material: THREE.NodeMaterial,
  decals: readonly MaterialDecal[],
  ctx: MaterialLayerContext
) => {
  const text = textModule;
  if (!decals.length) return;
  const where = `Material "${ctx.materialId}"`;
  if (material.userData.terrainDefine) {
    lwarn(`${where} is a terrain material: its decals are left out (use a decal set).`);
    return;
  }
  if (decals.length > MAX_MATERIAL_DECALS) {
    lwarn(`${where} has ${decals.length} decals: only the first ${MAX_MATERIAL_DECALS} are built.`);
  }
  const sockets = getDecalSockets(material, decals);
  const nodes = readSockets(material, sockets);
  const uniforms = (material.userData.uniforms ??= {}) as Record<string, unknown>;
  // One texture node per texture (an atlas slot, a baked output), its samples `.sample()`s of it:
  // one binding each
  const textureNodes = new Map<string, THREE.TextureNode>();
  const sampleTexture = (id: string, at: N<'vec2'>) => {
    let base = textureNodes.get(id);
    if (!base) {
      base = texture(ctx.getTexture(id)) as unknown as THREE.TextureNode;
      textureNodes.set(id, base);
      // Where a release looks for the textures a material holds
      uniforms[`decals_${id}`] = base;
    }
    return base.sample(at) as unknown as N<'vec4'>;
  };
  const sampleSlot = (atlas: string, slot: string, cellUv: N<'vec2'>) =>
    sampleTexture(getAtlasSlotTextureId(atlas, slot), cellUv);
  let texts: ReturnType<MaterialTextDecalsModule['createMaterialTextDecals']> | undefined;

  let built = 0;
  decals.slice(0, MAX_MATERIAL_DECALS).forEach((decal, index) => {
    const { source } = decal;
    let rect: readonly number[] | undefined;
    let atlasSize: { width: number; height: number } | undefined;
    if (source.kind === 'ATLAS') {
      const info = getAtlasCell(source.atlas, source.cell);
      const slotTexture =
        info && ctx.getTexture(getAtlasSlotTextureId(source.atlas, DECAL_ATLAS_SLOTS.albedoAlpha));
      atlasSize = (slotTexture && getTextureAtlasInfo(slotTexture)) || undefined;
      if (!info || !atlasSize) {
        lwarn(
          `${where}'s decal ${index}: the atlas "${source.atlas}" has no cell "${source.cell}", or its slots aren't loaded: the decal is left out.`
        );
        return;
      }
      rect = info.uv;
    } else if (source.kind === 'BAKED') {
      const missing = getMissingBakedTextures(source, nodes);
      if (missing.length) {
        lwarn(
          `${where}'s decal ${index}: its baked texture${missing.length > 1 ? 's' : ''} ${missing.map((id) => `"${id}"`).join(', ')} ${missing.length > 1 ? "aren't" : "isn't"} loaded: the decal is left out.`
        );
        return;
      }
    } else if (!text) {
      lwarn(
        `${where}'s decal ${index}: its text decal's code isn't loaded (the text() feature, listed before decals(); ensureMaterialDependencies for a material made in code): the decal is left out.`
      );
      return;
    }
    const u = createDecalUniforms(decal, rect, sockets);

    // The pixel in the decal's frame: 0..1 over it (getMaterialDecalLocalUv's maths)
    const c = cos(u.rotation);
    const s = sin(u.rotation);
    const set = decal.uv.set ?? 0;
    const d = uvSet(set).sub(u.center);
    const local = vec2(d.x.mul(c).add(d.y.mul(s)), d.y.mul(c).sub(d.x.mul(s)))
      .div(u.size)
      .add(0.5) as N<'vec2'>;
    const inside = step(0, local.x)
      .mul(step(local.x, 1))
      .mul(step(0, local.y))
      .mul(step(local.y, 1)) as N<'float'>;
    const place: MaterialDecalPlace = {
      local,
      inside,
      cos: c as N<'float'>,
      sin: s as N<'float'>,
      color: u.color,
      opacity: u.opacity,
      normalStrength: u.normalStrength,
      set,
      hasNormal: Boolean(nodes.normal),
      hasEmissive: Boolean(nodes.emissive),
    };
    let paint: MaterialDecalLayerPaint | null;
    if (source.kind === 'ATLAS') {
      paint = paintAtlasDecal(
        { ...decal, source },
        u as MaterialDecalUniforms & { rect: NonNullable<MaterialDecalUniforms['rect']> },
        place,
        atlasSize as { width: number; height: number },
        nodes,
        sampleSlot
      );
    } else if (source.kind === 'BAKED') {
      paint = paintBakedDecal(source, u, place, nodes, sampleTexture);
    } else {
      texts ??= (text as MaterialTextDecalsModule).createMaterialTextDecals(
        material,
        uniforms,
        where
      );
      paint = texts.build({ ...decal, source }, index, place);
    }
    if (!paint) return;
    built++;
    for (const [name, node] of Object.entries(u)) uniforms[`decal${index}_${name}`] = node;

    const { alpha } = paint;
    nodes.color = vec4(mix(nodes.color.rgb, paint.albedo, alpha), nodes.color.a) as N<'vec4'>;
    if (nodes.normal && paint.normal) {
      nodes.normal = mix(nodes.normal, paint.normal, alpha).normalize() as N<'vec3'>;
    }
    if (nodes.roughness && nodes.metalness && paint.roughness && paint.metalness) {
      nodes.roughness = mix(nodes.roughness, paint.roughness, alpha) as N<'float'>;
      nodes.metalness = mix(nodes.metalness, paint.metalness, alpha) as N<'float'>;
    }
    if (nodes.emissive) {
      const covered = mix(nodes.emissive, paint.emissive ?? vec3(0, 0, 0), alpha) as N<'vec3'>;
      nodes.emissive = (paint.glow ? covered.add(paint.glow) : covered) as N<'vec3'>;
    }
  });

  // None built: the sockets stay as they were
  if (!built) return;
  const mat = material as THREE.MeshStandardNodeMaterial;
  mat.colorNode = nodes.color;
  if (nodes.normal) mat.normalNode = nodes.normal;
  if (nodes.roughness) mat.roughnessNode = nodes.roughness;
  if (nodes.metalness) mat.metalnessNode = nodes.metalness;
  if (nodes.emissive) mat.emissiveNode = nodes.emissive;
};
