import path from 'path';
import type { GeneratedAssetFields, TextureCodec } from '../../src/_engine/schemas';
import {
  getFontAssetKey,
  getMergeMaterialSlotAssetKey,
  getPipelineAssetKey,
  getTextureArrayAssetKey,
  getTextureAtlasSlotAssetKey,
  resolveAssetUse,
  type PipelineAssetType,
} from './assets';
import type { PipelineRun, PipelineRunResult } from './run';
import type { AssetSource, PackSource } from './sources';
import type { CubeSource } from './textureCubes';
import { PUBLIC_DIR, SRC_DIR } from '../paths';
import type { EncodedTexture } from './textures';

/**
 * What the gatherer writes into an asset's generated data from a pipeline run (p300 §5): the
 * output to load, the source for the dev-only "Load source files" override (DD8 level 3), and
 * the download and VRAM figures before and after, a GLB's LOD chains, and its animation manifest
 * in development data (`GeneratedAssetFieldsSchema`).
 */

/** Every generated key: a scene entry drops the asset's own before it gets its file's. */
export const GENERATED_FIELD_KEYS = [
  '__url',
  '__sourceUrl',
  '__sourceUrls',
  '__bytes',
  '__vramBytes',
  '__codec',
  '__averageColor',
  '__lodChain',
  '__animation',
] as const satisfies readonly (keyof GeneratedAssetFields)[];

const toUrl = (base: string, file: string) =>
  `/${path.relative(base, file).split(path.sep).join('/')}`;

/** A source's URL on the dev server; undefined for a remote file, a pack and a cube texture,
 * which have no single source to load instead (its faces, p311 D1) */
export const getSourceUrl = (source: AssetSource | PackSource | CubeSource) => {
  if (source.kind === 'relative') return toUrl(SRC_DIR, source.file);
  if (source.kind === 'public') return toUrl(PUBLIC_DIR, source.file);
  return undefined;
};

/**
 * A texture's levels: `blockSize`² pixels per block of `blockBytes` (RGBA8 is 1 px, 4 B), at most
 * `levelCount` of them
 */
const getLevelsBytes = (
  width: number,
  height: number,
  blockSize: number,
  blockBytes: number,
  mipmaps: boolean,
  levelCount = Infinity
) => {
  let total = 0;
  let w = width;
  let h = height;
  for (let level = 1; ; level++) {
    total += Math.ceil(w / blockSize) * Math.ceil(h / blockSize) * blockBytes;
    if (!mipmaps || (w === 1 && h === 1) || level >= levelCount) return total;
    w = Math.max(1, w >> 1);
    h = Math.max(1, h >> 1);
  }
};

/**
 * Phase 1's estimate (1c), which equals three's figure on every backend it was run on (1e). A
 * PNG (`none`) is RGBA8 with the mips the runtime generates. KTX2 is counted at 1 B/px (BC7, ASTC
 * 4×4, RGBA ETC2): the most it takes on any device. ETC1S without alpha takes half of that on an
 * ETC2 device (phones). Phase 4's budgets use the same figure (§11 question 3).
 * @param levelCount A KTX2's mip levels when its chain is shorter (an atlas slot's, p299 D3)
 */
export const estimateVramBytes = (
  width: number,
  height: number,
  codec: TextureCodec,
  mipmaps: boolean,
  levelCount?: number
) =>
  codec === 'none'
    ? getLevelsBytes(width, height, 1, 4, true)
    : getLevelsBytes(width, height, 4, 16, mipmaps, levelCount);

/** The images a texture holds: an array's layers (p299 D2), a cube's six faces (p311 D1), or 1 */
export const getTextureImageCount = (texture: EncodedTexture) =>
  texture.layers ?? (texture.isCube ? 6 : 1);

/**
 * An array's (p299 D2) is every layer's, a cube's (p311 D1) every face's: `in` as the runtime
 * would assemble its sources (RGBA8). An atlas slot's (p299 D3) counts its shortened chain; its
 * `in` is the layout as one RGBA8 image.
 */
export const estimateTextureVramBytes = (texture: EncodedTexture) => {
  const layers = getTextureImageCount(texture);
  const { width, height, codec, mipmaps, levels } = texture;
  return {
    in: estimateVramBytes(texture.source.width, texture.source.height, 'none', true) * layers,
    out: estimateVramBytes(width, height, codec, mipmaps, levels) * layers,
  };
};

/**
 * A result's download figure (`__bytes`) and, for an optimized one, its VRAM estimate
 * (`__vramBytes`). A GLB's VRAM is its textures (none when they were dropped) plus its geometry.
 * Null for a result without an output.
 */
export const getResultFigures = (result: PipelineRunResult) => {
  if (result.status !== 'optimized' && result.status !== 'passThrough') return null;
  const extraBytes =
    result.status === 'optimized'
      ? (result.extraOutputs ?? []).reduce((sum, output) => sum + output.bytes, 0)
      : 0;
  const outBytes = result.output.bytes + extraBytes;
  const bytes = { in: result.sourceBytes ?? outBytes, out: outBytes };
  if (result.status === 'passThrough') return { bytes };
  const vramBytes = { in: result.geometryBytes?.in ?? 0, out: result.geometryBytes?.out ?? 0 };
  if (result.font) {
    // A font's atlas (p391 D3): uncompressed, one level; it has no unoptimized form to compare
    const { width, height, channels } = result.font.atlas;
    vramBytes.in += width * height * channels;
    vramBytes.out += width * height * channels;
  }
  for (const texture of result.textures) {
    const textureVram = estimateTextureVramBytes(texture);
    vramBytes.in += textureVram.in;
    vramBytes.out += textureVram.out;
  }
  return { bytes, vramBytes };
};

/**
 * The run's result for an asset's data (the JSON, or merged with a scene's latest entry), for the
 * production gather's checks of what shipped scenes use. Null for data the run has no result for.
 * @param jsonFile The asset JSON, absolute or relative to the repo root
 */
export const getAssetResult = (
  run: PipelineRun,
  type: PipelineAssetType,
  jsonFile: string,
  data: Parameters<typeof resolveAssetUse>[1]
) => {
  const use = resolveAssetUse(jsonFile, data);
  if (!use || 'error' in use) return null;
  return run.results.get(getPipelineAssetKey(type, jsonFile, use)) ?? null;
};

/**
 * The run's result for a texture array (p299 D2), for the production gather's checks. Null when
 * the run has none (its layers don't resolve: the gatherer reports that).
 * @param jsonFile The array's JSON, absolute or relative to the repo root
 */
export const getTextureArrayResult = (run: PipelineRun, jsonFile: string) =>
  run.results.get(getTextureArrayAssetKey(jsonFile)) ?? null;

/**
 * The run's result for a texture atlas slot (p299 D3), for the production gather's checks. Null
 * when the run has none (the atlas's cells don't resolve or fit: the gatherer reports that).
 * @param jsonFile The atlas's JSON, absolute or relative to the repo root
 */
export const getTextureAtlasSlotResult = (run: PipelineRun, jsonFile: string, slot: string) =>
  run.results.get(getTextureAtlasSlotAssetKey(jsonFile, slot)) ?? null;

/**
 * The run's result for a merge material palette slot (p374 D2), for the production gather's
 * checks. Null when the run has none (its palette's class or layers fail: the gatherer reports
 * that).
 * @param jsonFile The palette's JSON, absolute or relative to the repo root
 */
export const getMergeMaterialSlotResult = (run: PipelineRun, jsonFile: string, slot: string) =>
  run.results.get(getMergeMaterialSlotAssetKey(jsonFile, slot)) ?? null;

/**
 * The run's result for a font (p391), for the production gather's checks. Null when the run has
 * none (its font file is missing: the gatherer reports that).
 * @param jsonFile The font's JSON, absolute or relative to the repo root
 */
export const getFontResult = (run: PipelineRun, jsonFile: string) =>
  run.results.get(getFontAssetKey(jsonFile)) ?? null;

/** A texture array (p299 D2, a palette slot's too), an atlas slot (D3) or a font (p391): only ever
 * a KTX2 output, never passed through */
export const isKtxOnlyAsset = (result: PipelineRunResult) =>
  result.asset.type === 'textureArray' ||
  result.asset.type === 'textureAtlas' ||
  result.asset.type === 'font' ||
  result.asset.source.kind === 'cube';

/**
 * A result a production build can't ship (Phase 3 step 4): its source is local, but the run has
 * no output for it (`encoderMissing`, `error`), and production data has no `__sourceUrl` to fall
 * back to. A relative source or a pack wouldn't load at all, and a public one would load
 * unoptimized. A remote file, or a public file that doesn't exist, ships as it did before the
 * pipeline (`skipped`). A texture array, an atlas slot (p299) or a cube texture (p311) is its
 * output alone, so a `skipped` one (its textures side off) has nothing to ship either.
 */
export const isMissingOutput = (result: PipelineRunResult) =>
  result.status === 'encoderMissing' ||
  result.status === 'error' ||
  (result.status === 'skipped' && isKtxOnlyAsset(result));

/** An output's fields: none for a result without one */
const getOutputFields = (
  type: PipelineAssetType,
  result: PipelineRunResult | undefined
): GeneratedAssetFields => {
  const figures = result && getResultFigures(result);
  if (!result || !figures || (result.status !== 'optimized' && result.status !== 'passThrough')) {
    return {};
  }
  const fields: GeneratedAssetFields = { __url: result.output.url, __bytes: figures.bytes };
  if (result.status === 'passThrough') return fields;
  fields.__vramBytes = figures.vramBytes;
  if (type !== 'importedAsset' && result.textures[0]) fields.__codec = result.textures[0].codec;
  if (result.lodChains?.length) fields.__lodChain = result.lodChains;
  return fields;
};

/**
 * The generated fields of an asset's data (the JSON, or merged with a scene's latest entry)
 * from a run. None without a run, but a cube texture's `__sourceUrls` (p311 D2, development data);
 * only the source's URL (a cube's faces') for data the run didn't optimize or pass through.
 * @param jsonFile The asset JSON, absolute or relative to the repo root
 */
export const getGeneratedFields = (
  run: PipelineRun | undefined,
  type: PipelineAssetType,
  jsonFile: string,
  data: Parameters<typeof resolveAssetUse>[1],
  opts: { isProduction: boolean }
): GeneratedAssetFields => {
  // A cube texture's faces (p311 D2) even without a run: it has no fileName to load instead
  if (!run && !data.faces) return {};
  const use = resolveAssetUse(jsonFile, data);
  if (!use || 'error' in use) return {};
  const sourceUrl = opts.isProduction ? undefined : getSourceUrl(use.source);
  const sourceUrls =
    !opts.isProduction && use.source.kind === 'cube'
      ? use.source.faces.map((face) => getSourceUrl(face) as string)
      : undefined;
  if (!run) return sourceUrls ? { __sourceUrls: sourceUrls } : {};
  const result = run.results.get(getPipelineAssetKey(type, jsonFile, use));
  // Development data only (p381 Phase 1): the tools' until the runtime reads it (p382)
  const animationManifest =
    !opts.isProduction && type === 'importedAsset' && result?.status === 'optimized'
      ? result.animationManifest
      : undefined;
  // Development data only (p303 D1): a texture set takes its albedo's into its own data
  const averageColor =
    !opts.isProduction && type === 'texture' && result?.status === 'optimized'
      ? result.textures[0]?.averageColor
      : undefined;
  return {
    ...(sourceUrl ? { __sourceUrl: sourceUrl } : {}),
    ...(sourceUrls ? { __sourceUrls: sourceUrls } : {}),
    ...getOutputFields(type, result),
    ...(averageColor ? { __averageColor: averageColor } : {}),
    ...(animationManifest ? { __animation: animationManifest } : {}),
  };
};

/**
 * A texture array's generated fields (p299 D2): its output's `__url`, `__bytes`, `__vramBytes`
 * (every layer) and `__codec`. No `__sourceUrl`: its layers have no single file to load instead.
 * None without a run, or for an array the run has no output for.
 * @param jsonFile The array's JSON, absolute or relative to the repo root
 */
export const getTextureArrayGeneratedFields = (
  run: PipelineRun | undefined,
  jsonFile: string
): GeneratedAssetFields =>
  run ? getOutputFields('textureArray', run.results.get(getTextureArrayAssetKey(jsonFile))) : {};

/**
 * A texture atlas slot's generated fields (p299 D3): its output's `__url`, `__bytes`,
 * `__vramBytes` (its stored levels) and `__codec`. No `__sourceUrl`, like an array's. None
 * without a run, or for a slot the run has no output for.
 * @param jsonFile The atlas's JSON, absolute or relative to the repo root
 */
export const getTextureAtlasSlotGeneratedFields = (
  run: PipelineRun | undefined,
  jsonFile: string,
  slot: string
): GeneratedAssetFields =>
  run
    ? getOutputFields('textureAtlas', run.results.get(getTextureAtlasSlotAssetKey(jsonFile, slot)))
    : {};

/**
 * A merge material palette slot's generated fields (p374 D2), an array's: its output's `__url`,
 * `__bytes`, `__vramBytes` (every layer) and `__codec`. None without a run, or for a slot the run
 * has no output for.
 * @param jsonFile The palette's JSON, absolute or relative to the repo root
 */
export const getMergeMaterialSlotGeneratedFields = (
  run: PipelineRun | undefined,
  jsonFile: string,
  slot: string
): GeneratedAssetFields =>
  run
    ? getOutputFields('textureArray', run.results.get(getMergeMaterialSlotAssetKey(jsonFile, slot)))
    : {};

/**
 * A font's generated fields (p391 D6): its layout's `__url`, its atlas's `__atlasUrl` (the
 * layout names it too; the data names it so the load starts both at once and a build's copy,
 * `collectUrls`, keeps it), `__bytes` (every output) and `__vramBytes` (the atlas); a dynamic
 * font's (p395) subset's `__subsetUrl` and kerning file's `__kerningUrl` too, which the gather
 * puts in the entry's `dynamic`. The extra outputs are told by their extension (`.ktx2`, `.ttf`,
 * `.json`). None without a run, or for a font the run has no output for.
 * @param jsonFile The font's JSON, absolute or relative to the repo root
 */
export const getFontGeneratedFields = (
  run: PipelineRun | undefined,
  jsonFile: string
): Pick<GeneratedAssetFields, '__url' | '__bytes' | '__vramBytes'> & {
  __atlasUrl?: string;
  __subsetUrl?: string;
  __kerningUrl?: string;
} => {
  if (!run) return {};
  const result = run.results.get(getFontAssetKey(jsonFile));
  const { __url, __bytes, __vramBytes } = getOutputFields('font', result);
  const extras = __url && result?.status === 'optimized' ? result.extraOutputs ?? [] : [];
  const findUrl = (extension: string) =>
    extras.find((output) => output.url.endsWith(extension))?.url;
  const __atlasUrl = findUrl('.ktx2');
  const __subsetUrl = findUrl('.ttf');
  const __kerningUrl = findUrl('.json');
  return {
    ...(__url ? { __url } : {}),
    ...(__atlasUrl ? { __atlasUrl } : {}),
    ...(__subsetUrl ? { __subsetUrl } : {}),
    ...(__kerningUrl ? { __kerningUrl } : {}),
    ...(__bytes ? { __bytes } : {}),
    ...(__vramBytes ? { __vramBytes } : {}),
  };
};
