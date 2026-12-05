/**
 * Fonts in the gather (p391 D5, D6): pass 1 registers each `*.font.json` in its own id space; the
 * scene pass writes each font a scene's `fonts` lists into its data (the layout's `__url` from the
 * run); and the characters the scenes' texts write with a font that collects them
 * (`collectFromScenes`) go into the generated charset file the encode reads. The gather never
 * encodes: a font whose atlas lacks a collected character is stale, a warning naming the command
 * (an error in a production build when a shipped scene writes the character).
 */
import fs from 'fs';
import path from 'path';
import { isControlCodePoint } from '../../src/_engine/features/text/FontCharsets';
import { FontAssetSchema, type SceneFontDef } from '../../src/_engine/schemas';
import { getFontAssetKey } from '../assetPipeline/assets';
import { resolveRequestedCharset } from '../assetPipeline/fonts/charset';
import {
  FONT_CHARSETS_FILE,
  createFontSource,
  type FontSource,
  type ResolvedFont,
} from '../assetPipeline/fonts/fontSource';
import { getFontGeneratedFields } from '../assetPipeline/generated';
import { writeFileIfChanged } from '../files';
import {
  claimIds,
  readAssetJsons,
  type GatherContext,
  type Registries,
  type TakenIds,
} from './context';
import type { EngineSceneAsset } from './engineSchemas';
import { getIdFromFileName } from './gatheredJson';
import { applySceneSaveEntry } from './saveEntries';
import type { SceneRun } from './sceneAssets';
import { listSceneMaterialTextDecals } from './sceneDecals';

/** A font pass 1 registered */
export type RegisteredFont = {
  id: string;
  name?: string;
  /** The font JSON, absolute */
  jsonFile: string;
  /** From the repo root: the development data's `__sourcePath` */
  sourcePath: string;
  /** The font file, absolute (the dev index's preview, p843 D7) */
  file: string;
  font: ResolvedFont;
};

/** The generated charset file's name in the gather's output folder ({@link FONT_CHARSETS_FILE}) */
export const FONT_CHARSETS_FILENAME = path.basename(FONT_CHARSETS_FILE);

/** Pass 1: every `*.font.json` registered by its id (the JSON's, else its file name) */
export const readFonts = (ctx: GatherContext, reg: Registries, taken: TakenIds) =>
  readAssetJsons(ctx, 'font', FontAssetSchema, (data, { file, fullPath, sourcePath }) => {
    const id = data.id || getIdFromFileName(file, 'font');
    if (!claimIds(ctx, taken.fonts, 'font', file, id)) return;
    // Its font file and charset files: the pipeline leaves a font without them out
    const source = createFontSource(fullPath, data);
    if ('error' in source) {
      ctx.log.error(`The font ${file}: ${source.error}`);
      return;
    }
    reg.fonts[id] = {
      id,
      name: data.name,
      jsonFile: fullPath,
      sourcePath,
      file: source.file,
      font: source.font,
    };
  });

/**
 * A font as scenes' data holds it: the development data also names it and its file. A dynamic
 * font's (p395) `dynamic` holds its pages and its subset's and kerning file's URLs.
 */
export const toSceneFont = (ctx: GatherContext, font: RegisteredFont): SceneFontDef => {
  const { __subsetUrl, __kerningUrl, ...fields } = getFontGeneratedFields(
    ctx.pipeline,
    font.jsonFile
  );
  const { dynamic } = font.font;
  return {
    id: font.id,
    type: font.font.type,
    ...(ctx.isProduction
      ? {}
      : { ...(font.name ? { name: font.name } : {}), __sourcePath: font.sourcePath }),
    ...fields,
    ...(dynamic
      ? {
          dynamic: {
            maxPages: dynamic.maxPages,
            ...(__subsetUrl ? { __subsetUrl } : {}),
            ...(__kerningUrl ? { __kerningUrl } : {}),
          },
        }
      : {}),
  };
};

/**
 * The scene pass, before the fonts (p392 D2): the scene's texts (their entries as they are, a
 * production build's without their entity's debug data), and each text's font appended to the
 * scene's `fonts` unless listed, so the scene loads it.
 */
export const resolveTexts = ({ ctx, scene }: SceneRun) => {
  if (!scene.texts?.length) return;
  const fonts = (scene.fonts ??= []);
  for (const text of scene.texts) {
    if (!fonts.includes(text.font)) fonts.push(text.font);
    if (ctx.isProduction && text.entityOpts) delete text.entityOpts.debugData;
  }
};

/**
 * The scene pass: each font the scene's `fonts` lists (its texts' fonts appended by
 * {@link resolveTexts}), once, in place of its id (a production
 * build checks it has an output). An id no font has fails the gather.
 */
export const resolveFonts = ({ ctx, reg, ship, sceneId, scene, reportUnknownId }: SceneRun) => {
  if (!Array.isArray(scene.fonts)) return;
  const defs: SceneFontDef[] = [];
  for (const fontId of new Set(scene.fonts)) {
    const font = reg.fonts[fontId];
    if (!font) {
      reportUnknownId('font', fontId);
      continue;
    }
    ship.checkFont(font.jsonFile, sceneId);
    defs.push(toSceneFont(ctx, font));
  }
  // The generated data's shape: the definitions in place of the ids
  scene.fonts = defs as unknown as string[];
};

/** A text a scene writes with a font */
export type FontText = { font: string; text: string };

/**
 * The texts a scene's data writes with fonts, for the collection (D5): its `texts` (p392 D2), its
 * `TEXT` decals' (p397 D5), then its materials' `TEXT` decals' (p397 Phase 4; its listed materials
 * and meshes through pass 1's registries with their save entries for the scene,
 * `listSceneMaterialTextDecals`).
 * @param registries pass 1's materials and meshes (none: only the scene's inline ones)
 * @param sceneId the scene: its listed materials' and meshes' save entries are applied
 */
export const listSceneFontTexts = (
  scene: EngineSceneAsset,
  registries?: Pick<Registries, 'materials' | 'meshes'>,
  sceneId?: string
): FontText[] => {
  const texts = (scene.texts ?? []).map(({ font, text }) => ({ font, text: text ?? '' }));
  for (const { source } of scene.decals ?? []) {
    if (source.kind === 'TEXT') texts.push({ font: source.font, text: source.text });
  }
  for (const { font, text } of listSceneMaterialTextDecals(scene, registries, sceneId)) {
    texts.push({ font, text });
  }
  return texts;
};

/** The characters collected for a font: each code point with the scenes writing it */
export type CollectedFontChars = Map<number, Set<string>>;

/**
 * The characters every scene's texts write with each font that collects them, by font id (each a
 * code point → its scenes, ascending): the debug scenes' too, so a production gather writes the
 * same file. A collecting font no text names has none. A text naming a font that doesn't collect,
 * or no font, adds nothing.
 * @param listTexts A scene's texts ({@link listSceneFontTexts}; a test's own)
 */
export const collectFontChars = (
  reg: Registries,
  listTexts: (scene: EngineSceneAsset, sceneId: string) => FontText[] = (scene, sceneId) =>
    listSceneFontTexts(scene, reg, sceneId)
): Map<string, CollectedFontChars> => {
  const collected = new Map<string, CollectedFontChars>();
  for (const font of Object.values(reg.fonts)) {
    if (font.font.charset.collectFromScenes) collected.set(font.id, new Map());
  }
  if (!collected.size) return collected;
  for (const { id: sceneId, data } of reg.scenes) {
    for (const { font, text } of listTexts(applySceneSaveEntry(data, sceneId), sceneId)) {
      const chars = collected.get(font);
      if (!chars) continue;
      for (const character of text) {
        const codePoint = character.codePointAt(0) as number;
        if (isControlCodePoint(codePoint)) continue;
        let scenes = chars.get(codePoint);
        if (!scenes) chars.set(codePoint, (scenes = new Set()));
        scenes.add(sceneId);
      }
    }
  }
  for (const [id, chars] of collected) {
    collected.set(id, new Map([...chars].sort(([a], [b]) => a - b)));
  }
  return collected;
};

/**
 * Writes the generated charset file the encode reads (`{ "<fontId>": "<characters>" }`, by id),
 * or removes it when no font collects. Its changes reload no page (nothing the app loads).
 */
export const writeFontCharsets = (outDir: string, collected: Map<string, CollectedFontChars>) => {
  const file = path.join(outDir, FONT_CHARSETS_FILENAME);
  if (!collected.size) {
    if (fs.existsSync(file)) fs.rmSync(file);
    return;
  }
  const json = Object.fromEntries(
    [...collected]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([id, chars]) => [id, String.fromCodePoint(...chars.keys())])
  );
  fs.mkdirSync(outDir, { recursive: true });
  writeFileIfChanged(file, `${JSON.stringify(json, null, 2)}\n`);
};

/** How many characters a staleness message names */
const NAMED_MAX = 20;

const formatChars = (codePoints: readonly number[]) => {
  const named = codePoints
    .slice(0, NAMED_MAX)
    .map(
      (cp) => `"${String.fromCodePoint(cp)}" U+${cp.toString(16).toUpperCase().padStart(4, '0')}`
    )
    .join(', ');
  return codePoints.length > NAMED_MAX
    ? `${named} and ${codePoints.length - NAMED_MAX} more`
    : named;
};

/**
 * Reports each collecting font whose encoded atlas lacks a collected character (D5): the run's
 * output was encoded with an older collection. A warning, but in a production build an error for
 * the characters a shipped scene writes. Nothing without a run, or for a font the run has no
 * output for (the ship checks report that).
 */
export const reportStaleFonts = (
  ctx: GatherContext,
  reg: Registries,
  collected: Map<string, CollectedFontChars>
) => {
  if (!ctx.pipeline) return;
  const debugScenes = new Set(
    reg.scenes.filter(({ data }) => data.isDebugScene).map(({ id }) => id)
  );
  for (const [id, chars] of collected) {
    const result = ctx.pipeline.results.get(getFontAssetKey(reg.fonts[id].jsonFile));
    if (result?.status !== 'optimized') continue;
    const source = result.asset.source as FontSource;
    const encoded = new Set(
      resolveRequestedCharset(source, { collected: source.collected }).codePoints
    );
    const stale = [...chars.keys()].filter((codePoint) => !encoded.has(codePoint));
    if (!stale.length) continue;
    // The scenes writing them, in the walk's order
    const writing = new Set(stale.flatMap((codePoint) => [...(chars.get(codePoint) ?? [])]));
    const scenes = reg.scenes
      .map(({ id: sceneId }) => sceneId)
      .filter((sceneId) => writing.has(sceneId));
    const shipped = scenes.filter((sceneId) => !debugScenes.has(sceneId));
    const message = `The font "${id}" is stale: its atlas lacks ${stale.length} character(s) the scenes' texts write (${formatChars(stale)}; ${scenes.join(', ')}). Encode it: yarn assets --only ${id}`;
    if (ctx.isProduction && shipped.length) ctx.log.error(message);
    else
      ctx.log.warn(
        `${message}${ctx.isProduction ? '' : ' (until then they draw its fallback glyph)'}`
      );
  }
};
