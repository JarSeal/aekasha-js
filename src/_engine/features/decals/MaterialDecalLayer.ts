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
import { getAtlasCell, getTextureAtlasInfo } from '../../kernel/assets/TextureAtlas';
import { toThreeColor } from '../../kernel/render/ThreeMath';
import { lwarn } from '../../utils/Logger';
import type { MaterialDecal, MaterialDecalPlacement } from './DecalTypes';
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
  rect: THREE.UniformNode<'vec4', THREE.Vector4>;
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
 * the emissive only when the material has one or a decal sets one (setting it adds a term) */
const getDecalSockets = (material: THREE.NodeMaterial, decals: readonly MaterialDecal[]) => {
  const flags = material as Partial<Record<string, unknown>>;
  return {
    normal: !flags.isMeshBasicMaterial,
    surface: Boolean(flags.isMeshStandardMaterial),
    emissive: Boolean(flags.emissive) || decals.some((decal) => decal.emissive != null),
  } satisfies DecalSockets;
};

/** The view-space frame of a UV set: three's TBN for set 0 (the normal map's, its tangents or its
 * derivative frame), else the same derivative frame of that set */
const getUvFrame = (set: number) => {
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
  rect: readonly number[],
  sockets: DecalSockets
): MaterialDecalUniforms => {
  const { center, size, rotation = 0 } = decal.uv;
  const uniforms: MaterialDecalUniforms = {
    center: uniform(new THREE.Vector2(center[0], center[1])),
    size: uniform(new THREE.Vector2(size[0], size[1])),
    rotation: uniform(rotation),
    rect: uniform(new THREE.Vector4(rect[0], rect[1], rect[2], rect[3])),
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
 * Builds a material's decals into its sockets (`decals()`' material layer): each decal's cell
 * sampled where its UV rect covers the mesh, its albedo (× `color`) over the colour, its normal
 * (× `normalStrength`, turned by its rotation, through the mesh's tangent frame into view space)
 * over the normal, its roughness (its cell's, or `roughness`) and metalness 0 over a standard or
 * physical material's, its `emissive` (or none, covering the material's) over the emissive, each by
 * its opacity, in order. A decal whose atlas or cell isn't loaded is left out, warned; past
 * `MAX_MATERIAL_DECALS` the rest, warned; a terrain material's all (a decal set is its route).
 * @internal
 */
export const applyMaterialDecals = (
  material: THREE.NodeMaterial,
  decals: readonly MaterialDecal[],
  ctx: MaterialLayerContext
) => {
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
  // One texture node per atlas slot, its samples `.sample()`s of it: one binding each
  const slotNodes = new Map<string, THREE.TextureNode>();
  const sampleSlot = (atlas: string, slot: string, cellUv: N<'vec2'>) => {
    const id = getAtlasSlotTextureId(atlas, slot);
    let base = slotNodes.get(id);
    if (!base) {
      base = texture(ctx.getTexture(id)) as unknown as THREE.TextureNode;
      slotNodes.set(id, base);
      // Where a release looks for the textures a material holds
      uniforms[`decals_${id}`] = base;
    }
    return base.sample(cellUv) as unknown as N<'vec4'>;
  };

  let built = 0;
  decals.slice(0, MAX_MATERIAL_DECALS).forEach((decal, index) => {
    const { source } = decal;
    if (source.kind !== 'ATLAS') {
      lwarn(`${where}'s decal ${index}: a ${source.kind} decal isn't built yet: it's left out.`);
      return;
    }
    const { atlas, cell } = source;
    const info = getAtlasCell(atlas, cell);
    const slotTexture =
      info && ctx.getTexture(getAtlasSlotTextureId(atlas, DECAL_ATLAS_SLOTS.albedoAlpha));
    const atlasInfo = slotTexture && getTextureAtlasInfo(slotTexture);
    if (!info || !atlasInfo) {
      lwarn(
        `${where}'s decal ${index}: the atlas "${atlas}" has no cell "${cell}", or its slots aren't loaded: the decal is left out.`
      );
      return;
    }
    built++;
    const u = createDecalUniforms(decal, info.uv, sockets);
    for (const [name, node] of Object.entries(u)) uniforms[`decal${index}_${name}`] = node;

    // The pixel in the decal's frame: 0..1 over it (getMaterialDecalLocalUv's maths)
    const c = cos(u.rotation);
    const s = sin(u.rotation);
    const d = uvSet(decal.uv.set ?? 0).sub(u.center);
    const local = vec2(d.x.mul(c).add(d.y.mul(s)), d.y.mul(c).sub(d.x.mul(s)))
      .div(u.size)
      .add(0.5) as N<'vec2'>;
    const inside = step(0, local.x)
      .mul(step(local.x, 1))
      .mul(step(0, local.y))
      .mul(step(local.y, 1)) as N<'float'>;
    // Into the cell, kept half a texel inside it (no bilinear tap past its edge texels)
    const half = vec2(0.5 / atlasInfo.width, 0.5 / atlasInfo.height);
    const lo = u.rect.xy as N<'vec2'>;
    const hi = u.rect.zw as N<'vec2'>;
    const cellUv = clamp(mix(lo, hi, local), lo.add(half), hi.sub(half)) as N<'vec2'>;

    const albedoAlpha = sampleSlot(atlas, DECAL_ATLAS_SLOTS.albedoAlpha, cellUv);
    const alpha = albedoAlpha.a.mul(u.opacity).mul(inside) as N<'float'>;
    nodes.color = vec4(
      mix(nodes.color.rgb, albedoAlpha.rgb.mul(u.color), alpha),
      nodes.color.a
    ) as N<'vec4'>;

    if (nodes.normal || nodes.roughness) {
      const data = sampleSlot(atlas, DECAL_ATLAS_SLOTS.normalRough, cellUv);
      if (nodes.normal) {
        const xy = data.rg.mul(2).sub(1) as N<'vec2'>;
        // Z of a unit normal; the max keeps a filtered texel past the unit circle from going NaN
        const z = max(float(0), float(1).sub(xy.dot(xy))).sqrt();
        const scaled = xy.mul(u.normalStrength) as N<'vec2'>;
        // The decal's frame turned back by its rotation into the UV's
        const turned = vec3(
          scaled.x.mul(c).sub(scaled.y.mul(s)),
          scaled.x.mul(s).add(scaled.y.mul(c)),
          z
        );
        const normal = getUvFrame(decal.uv.set ?? 0)
          .mul(turned)
          .normalize() as N<'vec3'>;
        nodes.normal = mix(nodes.normal, normal, alpha).normalize() as N<'vec3'>;
      }
      if (nodes.roughness && nodes.metalness) {
        const roughness = (u.roughness ?? data.b) as N<'float'>;
        nodes.roughness = mix(nodes.roughness, roughness, alpha) as N<'float'>;
        // A decal is paint or grime: no metal
        nodes.metalness = mix(nodes.metalness, float(0), alpha) as N<'float'>;
      }
    }
    if (nodes.emissive) {
      nodes.emissive = mix(nodes.emissive, u.emissive ?? vec3(0, 0, 0), alpha) as N<'vec3'>;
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
