import { z } from 'zod';
import type { FeatureSchemaPart } from '../../schemas/FeatureSchemas';
import { ColorJSONSchema, CoreEntityOptsSchema, Vector3Schema } from '../../schemas/_HelperSchemas';
import { MAX_MATERIAL_DECALS } from './MaterialDecalRefs';

// p396 Phase 3: a scene's placed decals. No `*.decal.json` asset: a placed decal is scene content,
// placed on one of the scene's entities.
/** A cell of a `DECAL` atlas, as a scene's decal names it (its atlas required: no pool gives one). */
export const AtlasDecalSourceSchema = z
  .object({
    /** `ATLAS`: a cell of a `DECAL` atlas. */
    kind: z.literal('ATLAS').describe('ATLAS: a cell of a DECAL atlas.'),
    /** The atlas (a `*.textureAtlas.json` id): the decal's material samples it. */
    atlas: z
      .string()
      .min(1)
      .describe("The atlas (a *.textureAtlas.json id): the decal's material samples it."),
    /** The cell, or a list to draw one from (once, at the load). */
    cell: z
      .union([z.string().min(1), z.array(z.string().min(1)).min(1)])
      .describe('The cell, or a list to draw one from (once, at the load).'),
  })
  .describe('A cell of a DECAL atlas.');

/**
 * A placed decal in a scene JSON's `decals`: `createDecalEntityAsync`'s props, its target an
 * entity's app id and its placement in the target's space, made in the scene load after the
 * scene's JSON lights and meshes (so its target can be one, or an entity the scene code made). The
 * gather appends its `material` to the scene's `materials`.
 */
export const DecalEntitySchema = z
  .object({
    /** The decal entity's app id; unique in the scene's `decals`. A scene's save entry finds the
     * decal by it. */
    id: z
      .string({ error: "A scene's decal needs an 'id': its entity's app id." })
      .min(1)
      .describe("The decal entity's app id; unique in the scene's decals."),
    /** The app id of the entity it's placed on: a JSON mesh, or an entity the scene code made. */
    target: z
      .string({ error: "A scene's decal needs a 'target': the app id of the entity it's on." })
      .min(1)
      .describe(
        "The app id of the entity it's placed on (a JSON mesh, or one the scene code made)."
      ),
    /** Its centre on the target's surface, in the target's space. */
    position: Vector3Schema.describe("Its centre on the target's surface, in the target's space."),
    /** The normal of its plane (the surface's at `position`), in the target's space. */
    normal: Vector3Schema.describe(
      "The normal of its plane (the surface's at position), in the target's space."
    ),
    /** The direction its top points along, projected onto its plane, in the target's space.
     * Default the target's +y. */
    up: Vector3Schema.optional().describe(
      "The direction its top points along, projected onto its plane, in the target's space. Default the target's +y."
    ),
    /** Radians around the normal after `up`, counter-clockwise seen from its tip. Default 0. */
    rotation: z
      .number()
      .optional()
      .describe(
        'Radians around the normal after up, counter-clockwise seen from its tip. Default 0.'
      ),
    /** What it shows. */
    source: AtlasDecalSourceSchema,
    /** Its size in metres along u and v, or its width with the source's aspect. Default the
     * cell's `physicalSize`. */
    size: z
      .union([z.number().positive(), z.tuple([z.number().positive(), z.number().positive()])])
      .optional()
      .describe(
        "Its size in metres along u and v, or its width with the cell's aspect. Default the cell's physicalSize."
      ),
    /** How far a mesh's projection reaches along the normal, metres, half each side. Default the
     * decal's larger side. */
    depth: z
      .number()
      .positive()
      .optional()
      .describe(
        "How far a mesh's projection reaches along the normal, metres, half each side. Default the decal's larger side."
      ),
    /** The material it's drawn with (a decal material, eg. the toolkit's
     * `decalsStructure_cutout`): the gather adds it to the scene's `materials`, and the scene's
     * pool for it draws the decal. */
    material: z
      .string({ error: "A scene's decal needs a 'material': the decal material it's drawn with." })
      .min(1)
      .describe("The decal material it's drawn with; the gather adds it to the scene's materials."),
    /** Multiplied into the material's colour. Default white. */
    color: ColorJSONSchema.optional(),
    /** 0..1, default 1. */
    opacity: z.number().min(0).max(1).optional().describe('0..1, default 1.'),
    /** The decal entity's options. */
    entityOpts: CoreEntityOptsSchema.pick({ disabled: true, userData: true, debugData: true })
      .optional()
      .describe("The decal entity's options: disabled and its data."),
  })
  .describe("A placed decal the scene load makes after the scene's JSON lights and meshes.");

/**
 * A placed decal in a scene JSON's `decals` (`DecalEntitySchema`): `createDecalEntityAsync`'s
 * props, its target an entity's app id, its colour a JSON colour.
 */
export type DecalEntityDef = z.infer<typeof DecalEntitySchema>;

/** A scene's decals, each id once */
const SceneDecalsSchema = z
  .array(DecalEntitySchema)
  .superRefine((entries, ctx) => {
    const seen = new Set<string>();
    for (let i = 0; i < entries.length; i++) {
      const id = entries[i].id;
      if (seen.has(id)) {
        ctx.addIssue({
          code: 'custom',
          path: [i, 'id'],
          message: `The decal '${id}' is listed more than once.`,
        });
      }
      seen.add(id);
    }
  })
  .describe(
    "Placed decals the scene load makes after its JSON lights and meshes, each id once; their materials are added to the scene's materials."
  );

// p396 D2: a material's decals, placed in its meshes' UV space
const UvPairSchema = z.tuple([z.number(), z.number()]);

/**
 * A material's decal (`MaterialDecal` at runtime), in its `decals`: a cell of a `DECAL` atlas
 * placed in the UV space of every mesh drawn with the material, over its colour, normal, roughness,
 * metalness and emissive.
 */
export const MaterialDecalSchema = z
  .object({
    /** What it shows: a cell of a `DECAL` atlas. */
    source: z
      .object({
        /** `ATLAS`: a cell of a `DECAL` atlas. */
        kind: z.literal('ATLAS').describe('ATLAS: a cell of a DECAL atlas.'),
        /** The atlas (a `*.textureAtlas.json` id in the `DECAL` packing). */
        atlas: z
          .string()
          .min(1)
          .describe('The atlas (a *.textureAtlas.json id in the DECAL packing).'),
        /** The atlas cell's id: what the decal shows. */
        cell: z.string().min(1).describe("The atlas cell's id: what the decal shows."),
      })
      .strict()
      .describe('A cell of a DECAL atlas.'),
    /** Where it is in the mesh's UV space. */
    uv: z
      .object({
        /** The mesh's UV set (0 `uv`, 1 `uv1`, …). Default 0. */
        set: z
          .number()
          .int()
          .min(0)
          .max(3)
          .optional()
          .describe("The mesh's UV set (0 uv, 1 uv1, …). Default 0."),
        /** Its centre in UV units. */
        center: UvPairSchema.describe('Its centre in UV units.'),
        /** Its width and height in UV units. */
        size: z
          .tuple([z.number().positive(), z.number().positive()])
          .describe('Its width and height in UV units.'),
        /** Radians, counter-clockwise in the UV space (u right, v up). Default 0. */
        rotation: z
          .number()
          .optional()
          .describe('Radians, counter-clockwise in the UV space (u right, v up). Default 0.'),
      })
      .strict()
      .describe("Where it is in the mesh's UV space."),
    /** × its cell's opacity, 0..1. Default 1. */
    opacity: z.number().min(0).max(1).optional().describe("× its cell's opacity, 0..1. Default 1."),
    /** × its cell's albedo. Default white. */
    color: ColorJSONSchema.optional(),
    /** × its cell's normal XY (0 flat: the surface's normal shows through). Default 1. */
    normalStrength: z
      .number()
      .min(0)
      .optional()
      .describe("× its cell's normal XY (0: the surface's normal shows through). Default 1."),
    /** Its roughness, 0..1; null (the default) its cell's. */
    roughness: z
      .number()
      .min(0)
      .max(1)
      .nullable()
      .optional()
      .describe("Its roughness, 0..1; null (the default) its cell's."),
    /** The colour it emits; null (the default) none, covering the material's emissive by its
     * opacity. */
    emissive: ColorJSONSchema.nullable()
      .optional()
      .describe(
        "The colour it emits; null (the default) none, covering the material's emissive by its opacity."
      ),
  })
  .strict()
  .describe("A decal placed in the material's meshes' UV space: a cell of a DECAL atlas.");

/** A material's decals in a material JSON's `decals` (`MaterialDecalSchema`). */
export type MaterialDecalDef = z.infer<typeof MaterialDecalSchema>;

/** The decals feature's fields: a scene's `decals`, the placed decals its load makes, and a
 * material's `decals`, placed in its meshes' UV space. */
export const decalsSchemaPart = {
  feature: 'decals',
  scene: {
    /** Placed decals the scene load makes after its JSON lights and meshes, each id once (a save
     * entry's decal is merged over the scene's with its id). */
    decals: SceneDecalsSchema.optional(),
  },
  material: {
    /** Decals placed in the UV space of every mesh drawn with the material, in order (a later one
     * over an earlier one), at most 8. A mesh or node material type takes them (not `LINEBASIC`,
     * `DEPTH`, …); the gather adds their atlases' slots to the scene's textures. */
    decals: z
      .array(MaterialDecalSchema)
      .max(MAX_MATERIAL_DECALS)
      .optional()
      .describe(
        `Decals placed in the UV space of every mesh drawn with the material, a later one over an earlier one, at most ${MAX_MATERIAL_DECALS}; a mesh or node material type takes them.`
      ),
  },
} satisfies FeatureSchemaPart;
