import { z } from 'zod';
import type { FeatureSchemaPart } from '../../schemas/FeatureSchemas';
import { ColorJSONSchema, CoreEntityOptsSchema, Vector3Schema } from '../../schemas/_HelperSchemas';
import { TEXT_ALIGNS } from '../text/TextTypes';
import { MAX_MATERIAL_DECALS } from './MaterialDecalRefs';
import { TEXT_DECAL_BLENDS, TEXT_DECAL_FITS } from './TextDecalSource';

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

// p397 D1: a font's text, its material the font's (no `material`)
/** A font's text, as a scene's decal names it (`TextDecalSource` at runtime). */
export const TextDecalSourceSchema = z
  .object({
    /** `TEXT`: a font's text. */
    kind: z.literal('TEXT').describe("TEXT: a font's text."),
    /** The text (a line feed breaks a line). */
    text: z.string().describe('The text (a line feed breaks a line).'),
    /** The font's id (a `*.font.json`): the gather adds it to the scene's `fonts`. */
    font: z
      .string()
      .min(1)
      .describe("The font's id (a *.font.json); the gather adds it to the scene's fonts."),
    /** Each line's place across the box. Default `CENTER`. */
    align: z
      .enum(TEXT_ALIGNS)
      .optional()
      .describe("Each line's place across the box. Default CENTER."),
    /** How the text fits the decal's box: `CONTAIN` both ways, `WIDTH` across, `NONE` at its
     * `fontSize`. Default `CONTAIN`. */
    fit: z
      .enum(TEXT_DECAL_FITS)
      .optional()
      .describe(
        "How the text fits the decal's box: CONTAIN both ways, WIDTH across, NONE at its fontSize. Default CONTAIN."
      ),
    /** Metres per em: the size with `fit: 'NONE'` and the decal's default size. Default 0.1. */
    fontSize: z
      .number()
      .positive()
      .optional()
      .describe("Metres per em: the size with fit NONE and the decal's default size. Default 0.1."),
    /** Baseline to baseline, em. Default the font's. */
    lineHeight: z
      .number()
      .positive()
      .optional()
      .describe("Baseline to baseline, em. Default the font's."),
    /** Between a line's glyphs, em. Default 0. */
    letterSpacing: z.number().optional().describe("Between a line's glyphs, em. Default 0."),
    /** The paint's colour. Default white. */
    color: ColorJSONSchema.optional(),
    /** An outline around the glyphs; null or left out: none. */
    outline: z
      .object({
        /** Its width outwards, em (at most the font's reach). Default 0.05. */
        width: z
          .number()
          .min(0)
          .optional()
          .describe("Its width outwards, em (at most the font's reach). Default 0.05."),
        /** Its colour. Default black. */
        color: ColorJSONSchema.optional(),
      })
      .strict()
      .nullable()
      .optional()
      .describe('An outline around the glyphs; null or left out: none.'),
    /** Worn paint: a seeded noise eats the glyphs from their edges in; null or left out: none. */
    wear: z
      .object({
        /** How much is worn away, 0..1. Default 0.4. */
        amount: z
          .number()
          .min(0)
          .max(1)
          .optional()
          .describe('How much is worn away, 0..1. Default 0.4.'),
        /** The noise's cells per em. Default 6. */
        scale: z.number().positive().optional().describe("The noise's cells per em. Default 6."),
        /** How much the wear keeps to the edges, 0..1 (0 even, 1 only from the edges). Default 0.6. */
        edge: z
          .number()
          .min(0)
          .max(1)
          .optional()
          .describe(
            'How much the wear keeps to the edges, 0..1 (0 even, 1 only from the edges). Default 0.6.'
          ),
        /** The noise's seed, an integer. Default 0. */
        seed: z.number().int().optional().describe("The noise's seed, an integer. Default 0."),
      })
      .strict()
      .nullable()
      .optional()
      .describe(
        'Worn paint: a seeded noise eats the glyphs from their edges in; null or left out: none.'
      ),
    /** The paint's thickness, roughness and metalness. Default flat, 0.6 and 0. */
    paint: z
      .object({
        /** The paint's raised edge, its bevel's slope (0 flat, 1 at 45°). Default none. */
        thickness: z
          .number()
          .min(0)
          .optional()
          .describe("The paint's raised edge, its bevel's slope (0 flat, 1 at 45°). Default none."),
        /** Its roughness, 0..1. Default 0.6. */
        roughness: z
          .number()
          .min(0)
          .max(1)
          .optional()
          .describe('Its roughness, 0..1. Default 0.6.'),
        /** Its metalness, 0..1. Default 0. */
        metalness: z.number().min(0).max(1).optional().describe('Its metalness, 0..1. Default 0.'),
      })
      .strict()
      .nullable()
      .optional()
      .describe("The paint's thickness, roughness and metalness. Default flat, 0.6 and 0."),
    /** Stencil gaps across the text at intervals along its width; null or left out: none. */
    stencil: z
      .object({
        /** A gap's width, em. Default 0.08. */
        width: z.number().min(0).optional().describe("A gap's width, em. Default 0.08."),
        /** From a gap to the next, em (more than the width). Default 0.6. */
        spacing: z
          .number()
          .positive()
          .optional()
          .describe('From a gap to the next, em (more than the width). Default 0.6.'),
        /** The first gap's centre from the box's left edge, em. Default 0. */
        offset: z
          .number()
          .optional()
          .describe("The first gap's centre from the box's left edge, em. Default 0."),
      })
      .strict()
      .nullable()
      .optional()
      .describe(
        'Stencil gaps across the text at intervals along its width; null or left out: none.'
      ),
    /** A glowing fill; null or left out: none. */
    emissive: z
      .object({
        /** How bright, 0 or more (past 1 for bloom). Default 1. */
        intensity: z
          .number()
          .min(0)
          .optional()
          .describe('How bright, 0 or more (past 1 for bloom). Default 1.'),
        /** Its colour. Default the fill's. */
        color: ColorJSONSchema.optional(),
      })
      .strict()
      .nullable()
      .optional()
      .describe('A glowing fill; null or left out: none.'),
    /** How it's drawn: `BLEND` alpha-blended, `CUTOUT` alpha-tested. Default `BLEND`. */
    blend: z
      .enum(TEXT_DECAL_BLENDS)
      .optional()
      .describe("How it's drawn: BLEND alpha-blended, CUTOUT alpha-tested. Default BLEND."),
  })
  .strict()
  .describe("A font's text: the decal's material is its font's.");

/**
 * A placed decal in a scene JSON's `decals`: `createDecalEntityAsync`'s props, its target an
 * entity's app id and its placement in the target's space, made in the scene load after the
 * scene's JSON lights and meshes (so its target can be one, or an entity the scene code made). The
 * gather appends an `ATLAS` decal's `material` to the scene's `materials`, a `TEXT` decal's font to
 * its `fonts`.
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
     * Default (or null, so a save entry can undo a file's value) the target's +y. */
    up: Vector3Schema.nullable()
      .optional()
      .describe(
        "The direction its top points along, projected onto its plane, in the target's space. Default (or null) the target's +y."
      ),
    /** Radians around the normal after `up`, counter-clockwise seen from its tip. Default 0. */
    rotation: z
      .number()
      .optional()
      .describe(
        'Radians around the normal after up, counter-clockwise seen from its tip. Default 0.'
      ),
    /** What it shows: a cell of a `DECAL` atlas, or a font's text. */
    source: z
      .discriminatedUnion('kind', [AtlasDecalSourceSchema, TextDecalSourceSchema])
      .describe("What it shows: a cell of a DECAL atlas, or a font's text."),
    /** Its size in metres along u and v, or its width with the source's aspect. Default (or
     * null, so a save entry can undo a file's value) the cell's `physicalSize`, or a text's box at
     * its `fontSize`. */
    size: z
      .union([z.number().positive(), z.tuple([z.number().positive(), z.number().positive()])])
      .nullable()
      .optional()
      .describe(
        "Its size in metres along u and v, or its width with the source's aspect. Default (or null) the cell's physicalSize, or a text's box at its fontSize."
      ),
    /** How far a mesh's projection reaches along the normal, metres, half each side. Default (or
     * null) the decal's larger side. */
    depth: z
      .number()
      .positive()
      .nullable()
      .optional()
      .describe(
        "How far a mesh's projection reaches along the normal, metres, half each side. Default (or null) the decal's larger side."
      ),
    /** The material an `ATLAS` decal is drawn with (a decal material, eg. the toolkit's
     * `decalsStructure_cutout`): the gather adds it to the scene's `materials`, and the scene's
     * pool for it draws the decal. A `TEXT` decal has none (or null: a save entry's text decal
     * over a file's atlas decal): its font's draws it. */
    material: z
      .string()
      .min(1)
      .nullable()
      .optional()
      .describe(
        "The decal material an ATLAS decal is drawn with; the gather adds it to the scene's materials. A TEXT decal has none, or null (its font's)."
      ),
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
      const { id, source, material } = entries[i];
      if (seen.has(id)) {
        ctx.addIssue({
          code: 'custom',
          path: [i, 'id'],
          message: `The decal '${id}' is listed more than once.`,
        });
      }
      seen.add(id);
      if (source.kind === 'ATLAS' && material == null) {
        ctx.addIssue({
          code: 'custom',
          path: [i, 'material'],
          message: `The decal '${id}' needs a 'material': the decal material its atlas cell is drawn with.`,
        });
      } else if (source.kind === 'TEXT' && material != null) {
        ctx.addIssue({
          code: 'custom',
          path: [i, 'material'],
          message: `The text decal '${id}' takes no 'material': its font's draws it.`,
        });
      }
    }
  })
  .describe(
    "Placed decals the scene load makes after its JSON lights and meshes, each id once; their materials are added to the scene's materials."
  );

// p396 D2: a material's decals, placed in its meshes' UV space
const UvPairSchema = z.tuple([z.number(), z.number()]);

// p397 Phase 4: a font's text in a material's decals: a placed text decal's source without
// `blend` (mixed into the material's colour), its `fontSize` in UV units
/** A font's text, as a material's decal names it (`MaterialTextDecalSource` at runtime). */
export const MaterialTextDecalSourceSchema = TextDecalSourceSchema.omit({ blend: true })
  .extend({
    /** UV units per em: the size with `fit: 'NONE'`. Default 0.1. */
    fontSize: z
      .number()
      .positive()
      .optional()
      .describe('UV units per em: the size with fit NONE. Default 0.1.'),
  })
  .strict()
  .describe(
    "A font's text laid out in the decal's UV rect (the gather adds its font to the scenes using the material)."
  );

// p398 D3: a material's decals baked into textures in its mesh's UV space
/** Baked decals, as a material's decal names them (`MaterialBakedDecalSource` at runtime). */
const MaterialBakedDecalSourceSchema = z
  .object({
    /** `BAKED`: a material's decals baked into textures in its mesh's UV space. */
    kind: z
      .literal('BAKED')
      .describe("BAKED: a material's decals baked into textures in its mesh's UV space."),
    /** The colour (sRGB) premultiplied by the decals' coverage, and in A the coverage: a
     * texture's id. */
    albedo: z
      .string()
      .min(1)
      .describe(
        "The colour (sRGB) premultiplied by the decals' coverage, and in A the coverage: a texture's id."
      ),
    /** RG the normal's XY in the UV set's tangent space, B roughness, A metalness, premultiplied
     * by the coverage: a texture's id (none: the material's show through). */
    normalRough: z
      .string()
      .min(1)
      .optional()
      .describe(
        "RG the normal's XY in the UV set's tangent space, B roughness, A metalness, premultiplied by the coverage: a texture's id (none: the material's show through)."
      ),
    /** The light the decals emit, premultiplied by their coverage: a texture's id (none: they
     * cover the material's emissive). */
    emissive: z
      .string()
      .min(1)
      .optional()
      .describe(
        "The light the decals emit, premultiplied by their coverage: a texture's id (none: they cover the material's emissive)."
      ),
    /** × the emissive texture (an 8-bit texture's range scaled to its brightest texel). Default 1. */
    emissiveScale: z
      .number()
      .positive()
      .optional()
      .describe(
        "× the emissive texture (an 8-bit texture's range scaled to its brightest texel). Default 1."
      ),
  })
  .strict()
  .describe(
    "A material's decals baked into textures in its mesh's UV space, placed over the whole UV square."
  );

/**
 * A material's decal (`MaterialDecal` at runtime), in its `decals`: a cell of a `DECAL` atlas, a
 * font's text or baked decals, placed in the UV space of every mesh drawn with the material, over
 * its colour, normal, roughness, metalness and emissive. A `TEXT` decal takes no `roughness` or
 * `emissive` of its own (its source's `paint.roughness` and `emissive`), a `BAKED` one neither
 * (its textures').
 */
export const MaterialDecalSchema = z
  .object({
    /** What it shows: a cell of a `DECAL` atlas, or a font's text. */
    source: z.discriminatedUnion('kind', [
      z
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
      MaterialTextDecalSourceSchema,
      MaterialBakedDecalSourceSchema,
    ]),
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
  .superRefine((decal, ctx) => {
    const { kind } = decal.source;
    if (kind === 'ATLAS') return;
    for (const key of ['roughness', 'emissive'] as const) {
      if (decal[key] === undefined) continue;
      ctx.addIssue({
        code: 'custom',
        path: [key],
        message:
          kind === 'TEXT'
            ? `A text decal takes no '${key}': its source's ${key === 'roughness' ? 'paint.roughness' : 'emissive'} sets it.`
            : `A baked decal takes no '${key}': its source's ${key === 'roughness' ? 'normalRough' : 'emissive'} texture sets it.`,
      });
    }
  })
  .describe(
    "A decal placed in the material's meshes' UV space: a cell of a DECAL atlas, a font's text, or baked decals."
  );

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
    /** The decals a `BAKED` decal in `decals` was baked from, kept so an editor can change and
     * bake them again. Not built: a production build drops it. */
    decalsSource: z
      .array(MaterialDecalSchema)
      .max(MAX_MATERIAL_DECALS)
      .optional()
      .describe(
        'The decals a BAKED decal in decals was baked from, kept so an editor can change and bake them again. Not built: a production build drops it.'
      ),
  },
} satisfies FeatureSchemaPart;
