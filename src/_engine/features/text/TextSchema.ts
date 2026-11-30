import { z } from 'zod';
import type { FeatureSchemaPart } from '../../schemas/FeatureSchemas';
import {
  ColorJSONSchema,
  CoreEntityOptsSchema,
  Vector3Schema,
  Vector4Schema,
} from '../../schemas/_HelperSchemas';
import {
  TEXT_ALIGNS,
  TEXT_ANCHORS,
  TEXT_BLENDS,
  TEXT_ORIENTATIONS,
  TEXT_SIZINGS,
} from './TextTypes';

// p392 D2: a scene's texts. No `*.text.json` asset: a text is scene content, not a reusable one.
/**
 * A text in a scene JSON's `texts`: `createTextEntity`'s props with its entity's options, made
 * in the scene load after the scene's JSON lights and meshes (so `entityOpts.parent` can name
 * one). The gather appends its `font` to the scene's `fonts`.
 */
export const TextEntitySchema = z
  .object({
    /** The text's id and its entity's app id (`getText`, `getEntityIdByAppId`); unique in the
     * scene's `texts`. A scene's save entry finds the text by it. */
    id: z
      .string({ error: "A scene's text needs an 'id': its text id and its entity's app id." })
      .min(1)
      .describe("The text's id and its entity's app id; unique in the scene's texts."),
    /** A name for debugging. Defaults to the id. */
    name: z.string().optional().describe('A name for debugging. Defaults to the id.'),
    /** The string drawn. `\n` breaks a line. Default `''`. */
    text: z.string().optional().describe("The string drawn. \\n breaks a line. Default ''."),
    /** A font's id (`*.font.json`): the gather adds it to the scene's `fonts`. */
    font: z
      .string({ error: "A scene's text needs a 'font': a *.font.json id." })
      .min(1)
      .describe("A font id (*.font.json); the gather adds it to the scene's fonts."),
    /** The em's size: metres (`WORLD`) or CSS pixels (`SCREEN`). Default 1 (`WORLD`), 16
     * (`SCREEN`). */
    size: z
      .number()
      .positive()
      .optional()
      .describe('The em: metres (WORLD) or CSS pixels (SCREEN). Default 1 (WORLD), 16 (SCREEN).'),
    /** What `size` measures. Default `WORLD`. */
    sizing: z
      .enum(TEXT_SIZINGS)
      .optional()
      .describe('WORLD: metres; SCREEN: CSS pixels at any distance. Default WORLD.'),
    /** How the text faces. Default `PLANE`. */
    orientation: z
      .enum(TEXT_ORIENTATIONS)
      .optional()
      .describe(
        'PLANE: its own XY plane; BILLBOARD: the camera; BILLBOARD_Y: turns about world Y. Default PLANE.'
      ),
    /** Default white. */
    color: ColorJSONSchema.optional(),
    /** 0..1, default 1. */
    opacity: z.number().min(0).max(1).optional().describe('0..1, default 1.'),
    /** Each line's place in the box. Default `CENTER`. */
    align: z.enum(TEXT_ALIGNS).optional().describe("Each line's place in the box. Default CENTER."),
    /** The box's point at the text's origin. Default `MIDDLE_CENTER`. */
    anchor: z
      .enum(TEXT_ANCHORS)
      .optional()
      .describe("The text box's point at its origin. Default MIDDLE_CENTER."),
    /** The widest a line gets before it wraps, in `size`'s unit. Default (or null, a save
     * entry's way back to it): no wrapping. */
    maxWidth: z
      .number()
      .min(0)
      .nullable()
      .optional()
      .describe(
        "The widest a line gets before it wraps, in size's unit. Default (or null): no wrapping."
      ),
    /** Baseline to baseline, in em. Default (or null): the font's own. */
    lineHeight: z
      .number()
      .positive()
      .nullable()
      .optional()
      .describe("Baseline to baseline, in em. Default (or null): the font's own."),
    /** Added between a line's glyphs, in em (negative tightens). Default 0. */
    letterSpacing: z
      .number()
      .optional()
      .describe("Added between a line's glyphs, in em (negative tightens). Default 0."),
    /** Default true. False draws the text over whatever would hide it. */
    depthTest: z.boolean().optional().describe('Default true. False draws it over everything.'),
    /** Draw order among transparent objects. Default 0. */
    renderOrder: z.number().optional().describe('Draw order among transparent objects. Default 0.'),
    /** How its edge meets what's behind it. Default `AUTO`. */
    blend: z
      .enum(TEXT_BLENDS)
      .optional()
      .describe("How its edge meets what's behind it. Default AUTO (blended)."),
    /** Default true. */
    visible: z.boolean().optional().describe('Default true.'),
    /** The entity's start position, relative to `entityOpts.parent` when given. */
    position: Vector3Schema.optional().describe(
      "The entity's start position (relative to entityOpts.parent when given)."
    ),
    /** Euler angles in radians (XYZ order); `quaternion` wins over it. */
    rotation: Vector3Schema.optional().describe(
      'Euler angles in radians (XYZ); quaternion wins over it.'
    ),
    /** A rotation quaternion. */
    quaternion: Vector4Schema.optional().describe('A rotation quaternion.'),
    /** A factor per axis on top of `size`. */
    scale: Vector3Schema.optional().describe('A factor per axis on top of size.'),
    /** The text entity's options. */
    entityOpts: CoreEntityOptsSchema.pick({
      disabled: true,
      persistent: true,
      userData: true,
      debugData: true,
    })
      .extend({
        /** The app id of an entity whose Object3D holds the text's (a JSON mesh, or one the
         * scene code made): the text moves with it. Not with `persistent`. */
        parent: z
          .string()
          .min(1)
          .optional()
          .describe(
            "The app id of an entity whose Object3D holds the text's: the text moves with it. Not with persistent."
          ),
      })
      .refine((opts) => !(opts.persistent && opts.parent), {
        message:
          "A persistent text can't have a parent: the parent's scene would take it down with it.",
        path: ['parent'],
      })
      .optional()
      .describe("The text entity's options: disabled, persistent, its data and its parent."),
  })
  .describe("A text entity the scene load makes after the scene's JSON lights and meshes.");

/**
 * A text in a scene JSON's `texts` (`TextEntitySchema`): `createTextEntity`'s props, its colour
 * a JSON colour, and its entity's options with `parent`, an entity's app id.
 */
export type TextEntityDef = z.infer<typeof TextEntitySchema>;

/** A scene's texts, each id once */
const SceneTextsSchema = z
  .array(TextEntitySchema)
  .superRefine((entries, ctx) => {
    const seen = new Set<string>();
    for (let i = 0; i < entries.length; i++) {
      const id = entries[i].id;
      if (seen.has(id)) {
        ctx.addIssue({
          code: 'custom',
          path: [i, 'id'],
          message: `The text '${id}' is listed more than once.`,
        });
      }
      seen.add(id);
    }
  })
  .describe(
    "Text entities the scene load makes after its JSON lights and meshes, each id once; their fonts are added to the scene's fonts."
  );

// p391 D6, p392 D2
/** The text feature's scene fields: `fonts`, the ids of the `*.font.json` fonts the scene loads,
 * and `texts`, the text entities its load makes. The font asset's schema is `FontSchema.ts`. */
export const textSchemaPart = {
  feature: 'text',
  scene: {
    /** Font ids (`*.font.json`) the scene loads with its assets, for its code's texts. */
    fonts: z
      .array(z.string().min(1))
      .optional()
      .describe("Font ids (*.font.json) the scene loads with its assets, for its code's texts."),
    /** Text entities the scene load makes after its JSON lights and meshes, each id once (a save
     * entry's text is merged over the scene's with its id). */
    texts: SceneTextsSchema.optional(),
  },
} satisfies FeatureSchemaPart;
