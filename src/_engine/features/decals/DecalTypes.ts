// A placed decal's component data (p396 Phase 3, the kernel's `DECAL` key, which names this type
// with `import type`): what `createDecalEntityAsync` placed, in its target's space. And a
// material's decals (p396 D2, `MatProps.decals`, named by the kernel alike).
import type * as THREE from 'three/webgpu';
import type { ColorJSON } from '../../schemas/_HelperSchemas';
import type { DecalPool } from './DecalPools';
import type { DecalSource } from './DecalSources';
import type { TextDecalSource } from './TextDecalSource';

/** A direction or a point as plain numbers. */
export type DecalVector = { readonly x: number; readonly y: number; readonly z: number };

/**
 * A placed decal (the `DECAL` component, `createDecalEntityAsync`): its pool, its target and its
 * placement in the target's space, its source and look. Read it; change it with
 * `updateDecalEntity` (a write here rebuilds nothing).
 */
export type DecalData = {
  /** The pool drawing it: its entity is one of the pool's places, held. */
  readonly pool: DecalPool;
  /** The entity it's placed on: its patch follows that entity's surface. */
  readonly target: number;
  /** Its centre, in the target's space. */
  readonly position: DecalVector;
  /** The unit normal of its plane, in the target's space. */
  readonly normal: DecalVector;
  /** The direction its v (the source's top) points along, projected onto its plane, in the target's space. */
  readonly up: DecalVector;
  /** Radians around the normal after `up`, counter-clockwise seen from its tip. */
  readonly rotation: number;
  /** Its size in metres along u and v, or its width with the source's aspect; undefined: the source's size. */
  readonly size: number | readonly [number, number] | undefined;
  /** How far a mesh's projection reaches along the normal, metres, half each side of the centre (undefined: the decal's larger side). */
  readonly depth: number | undefined;
  /** What it shows (a list's cell drawn once, at its creation). */
  readonly source: DecalSource;
  /** Multiplied into the material's colour. */
  readonly color: THREE.ColorRepresentation;
  /** Its opacity, 0..1. */
  readonly opacity: number;
  /** Whether its patch is drawn: false while it misses its target's surface. */
  readonly isDrawn: boolean;
};

/** What a material decal shows: a cell of a `DECAL` atlas. */
export type MaterialAtlasDecalSource = {
  readonly kind: 'ATLAS';
  /** The atlas (a `*.textureAtlas.json` id in the `DECAL` packing). */
  readonly atlas: string;
  /** The cell. */
  readonly cell: string;
};

/**
 * A font's text as a material decal: a text decal's source (`TextDecalSource`) laid out in the
 * decal's UV rect, without `blend` (it's mixed into the material's own colour) and with its
 * `fontSize` in UV units. Its paint's roughness and metalness, and its `emissive`, are the
 * decal's: the decal's own `roughness` and `emissive` are an `ATLAS` decal's. The font is loaded
 * with the material (the gather lists it in the scenes using it).
 */
export type MaterialTextDecalSource = Omit<TextDecalSource, 'blend' | 'fontSize'> & {
  /** UV units per em: the text's size with `fit: 'NONE'` (default 0.1). */
  readonly fontSize?: number;
};

/**
 * A material's decals baked into textures in its mesh's UV space (`bakeMaterialDecalsAsync`, the
 * material editor's export): one decal over the whole UV square (`uv` centred, size 1) drawing
 * every baked decal with one fetch per texture. Each field is a registered texture's id.
 */
export type MaterialBakedDecalSource = {
  readonly kind: 'BAKED';
  /** The colour (sRGB) premultiplied by the decals' coverage, and in A the coverage. */
  readonly albedo: string;
  /** RG the normal's XY in the UV set's tangent space, B roughness, A metalness, each premultiplied
   * by the coverage (none: the material's normal, roughness and metalness show through). */
  readonly normalRough?: string;
  /** The light the decals emit, premultiplied by their coverage, × `emissiveScale` (none: they
   * cover the material's emissive by their coverage). */
  readonly emissive?: string;
  /** × the emissive texture (an 8-bit texture's range scaled to its brightest texel). Default 1. */
  readonly emissiveScale?: number;
};

/** What a material decal shows: a cell of a `DECAL` atlas, a font's text, or baked decals. */
export type MaterialDecalSource =
  | MaterialAtlasDecalSource
  | MaterialTextDecalSource
  | MaterialBakedDecalSource;

/** Where a material decal is, in its meshes' UV space. */
export type MaterialDecalPlacement = {
  /** The mesh's UV set (0 `uv`, 1 `uv1`, …). Default 0. */
  readonly set?: number;
  /** Its centre in UV units. */
  readonly center: readonly [number, number];
  /** Its width and height in UV units. */
  readonly size: readonly [number, number];
  /** Radians, counter-clockwise in the UV space (u right, v up). Default 0. */
  readonly rotation?: number;
};

/**
 * A material's decal (`MatProps.decals`, a material JSON's `decals`): a cell of a `DECAL` atlas
 * or a font's text, placed in the UV space of every mesh drawn with the material, over its
 * colour, normal, roughness, metalness and emissive, where the material type has them.
 */
export type MaterialDecal = {
  /** What it shows. */
  readonly source: MaterialDecalSource;
  /** Where it is in the mesh's UV space. */
  readonly uv: MaterialDecalPlacement;
  /** × its cell's opacity, 0..1. Default 1. */
  readonly opacity?: number;
  /** × its cell's albedo (a text's colours). Default white. */
  readonly color?: THREE.ColorRepresentation | ColorJSON;
  /** × its cell's normal XY (a text's paint bevel; 0: the surface's normal shows through).
   * Default 1. */
  readonly normalStrength?: number;
  /** Its roughness, 0..1; null or undefined: its cell's. Not for a `TEXT` source (its
   * `paint.roughness`) or a `BAKED` one (its `normalRough`). */
  readonly roughness?: number | null;
  /** The colour it emits; null or undefined: none, covering the material's emissive by its
   * opacity. Not for a `TEXT` source (its `emissive`) or a `BAKED` one. */
  readonly emissive?: THREE.ColorRepresentation | ColorJSON | null;
};
