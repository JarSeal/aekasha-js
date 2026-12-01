// p398 D3: the decal bake's graph and render (a lazy chunk, `BakeMaterialDecals.ts`' `import()`):
// the material decal layer's paints composited over a transparent base
// (`buildMaterialDecalBakeNodes`), rendered by the kernel's texture baker in the mesh's UV set.
// The layer's uniforms and a text decal's glyph grid store are kept on a material standing for
// the bake (never drawn), disposed with the bake's textures.
import * as THREE from 'three/webgpu';
import { getInputTexture } from '../../kernel/assets/MaterialTsl';
import { doesTextureExist, getTexture } from '../../kernel/assets/Texture';
import { bakeTexture, type BakedTexture, type BakeOutput } from '../../kernel/render/TextureBaker';
import type { BakedMaterialDecals, BakeMaterialDecalsOpts } from './BakeMaterialDecals';
import type { MaterialBakedDecalSource, MaterialDecal } from './DecalTypes';
import { buildMaterialDecalBakeNodes, getMaterialTypeDecalSockets } from './MaterialDecalLayer';

/** A decal bake's options, the defaults filled in */
type ResolvedBakeOpts = BakeMaterialDecalsOpts &
  Required<Pick<BakeMaterialDecalsOpts, 'type' | 'uvSet' | 'size'>>;

/**
 * Builds and renders a decal bake (the options checked and the decals' needs loaded:
 * `bakeMaterialDecalsAsync`).
 * @internal
 */
export const createMaterialDecalBakeAsync = async (
  opts: ResolvedBakeOpts
): Promise<BakedMaterialDecals> => {
  const where = 'bakeMaterialDecalsAsync';
  const { id, uvSet } = opts;
  if (doesTextureExist(`${id}.albedo`)) {
    throw new Error(`${where}: "${id}" is baked already (dispose its bake first).`);
  }
  const owner = new THREE.Material();
  owner.name = `decalBake:${id}`;
  const sockets = getMaterialTypeDecalSockets(opts.type, opts.decals);
  const ctx = {
    materialId: id,
    getTexture: (textureId: string) => getInputTexture(textureId, where, id),
  };
  const nodes = buildMaterialDecalBakeNodes(owner, opts.decals, ctx, sockets, uvSet);
  if (!nodes) {
    owner.dispose();
    throw new Error(`${where}: none of "${id}"'s decals could be built (see the warnings).`);
  }
  const outputs: BakeOutput[] = [{ name: 'albedo', node: nodes.albedo, colorSpace: 'SRGB' }];
  if (nodes.normalRough) outputs.push({ name: 'normalRough', node: nodes.normalRough });
  if (nodes.emissive) outputs.push({ name: 'emissive', node: nodes.emissive, type: 'HALF_FLOAT' });

  let ready: Promise<BakedTexture>;
  try {
    ready = bakeTexture({
      id,
      size: opts.size,
      outputs,
      // The decal samples its 0..1, the UV square: no wrap past it
      wrap: 'CLAMP',
      isPersistent: opts.isPersistent,
      mesh: { geometry: opts.geometry, matrixWorld: opts.matrixWorld, uvSet },
    });
  } catch (error) {
    owner.dispose();
    throw error;
  }
  // The textures are registered before the bake's first await: the owner goes with them (the
  // bake's dispose, the scene's release, a failed compile)
  getTexture(`${id}.albedo`)?.addEventListener('dispose', () => owner.dispose());
  const bake = await ready;

  const source: MaterialBakedDecalSource = {
    kind: 'BAKED',
    albedo: `${id}.albedo`,
    ...(nodes.normalRough ? { normalRough: `${id}.normalRough` } : {}),
    ...(nodes.emissive ? { emissive: `${id}.emissive` } : {}),
  };
  const decal: MaterialDecal = {
    source,
    uv: { ...(uvSet ? { set: uvSet } : {}), center: [0.5, 0.5], size: [1, 1] },
  };
  return { bake, decal };
};
