// p398 D3: the Decals tab's "Export baked": the editor's decal bake written into the repo through
// the dev file server in one commit (so one gather and one reload, the "Confirm writes" dialog and
// the backups as any tool's): each output as a PNG with its `*.texture.json` (`yarn assets`
// encodes them as any texture), and the material with its `decals` a `BAKED` decal naming them
// and the decals baked kept as `decalsSource` (so "Edit the source decals" can change and bake
// them again). Into the material itself (`REPLACE`), or a new material `<id>Baked` beside it
// (`NEW`, the original kept as it is). The plan and the pixels are pure (`planDecalBakeExport`,
// `prepareBakedPixels`); `exportEditorDecalBakeAsync` reads, writes and ends the record's
// override the bake came from.
import {
  DevFilesError,
  encodePNG,
  readDevFile,
  writeDevFiles,
  type DevFilesConflicts,
  type DevFileWrite,
} from '../../../debug/DevFiles';
import type { MaterialEditorTabHost } from '../../../debug/editors/material/_dbg__MaterialEditorLayerTabs';
import {
  readBakedTexturePixelsAsync,
  type BakedTexturePixels,
} from '../../../kernel/render/debug/_dbg__TextureBaker';
import { getCurrentSceneId } from '../../../kernel/scene/Scene';
import type { MaterialBakedDecalSource, MaterialDecal } from '../DecalTypes';
import { padUvIslands, rasterizeUvCoverage, type UvCoverage } from './_dbg__DecalUvCoverage';
import type { EditorDecalBake } from './_dbg__MaterialDecalBake';
import { MATERIAL_DECALS_LAYER_KEY } from './_dbg__MaterialDecalEdits';

/** A decal bake's outputs, in the `BAKED` source's order. */
export const BAKED_DECAL_OUTPUTS = ['albedo', 'normalRough', 'emissive'] as const;

/** A decal bake's output. */
export type BakedDecalOutput = (typeof BAKED_DECAL_OUTPUTS)[number];

/** Where an export writes the material: into itself, or a new one beside it. */
export type DecalExportTarget = 'REPLACE' | 'NEW';

/** The texels padded round the UV islands (a 2048 bake's fourth mip still reads its island). */
export const DECAL_EXPORT_PAD_TEXELS = 8;

/** What `planDecalBakeExport` plans from. */
export type DecalExportInput = {
  materialId: string;
  /** The material JSON's repo path. */
  sourcePath: string;
  /** The material file as read (what `REPLACE` writes over). */
  file: Record<string, unknown>;
  /** The material as the current scene shows it, its latest save entry merged (`NEW`'s base). */
  resolved: Record<string, unknown>;
  /** The current scene: its latest save entry's `decals` give way to the bake. */
  sceneId: string | null;
  target: DecalExportTarget;
  /** The textures' folder (repo path); default the `textures/` folder beside the material. */
  dir?: string;
  /** The outputs the bake has. */
  outputs: readonly BakedDecalOutput[];
  /** × the emissive texture (`prepareBakedPixels`'). */
  emissiveScale?: number;
  /** The bake's UV set. */
  uvSet: number;
  /** The decals baked: the material's `decalsSource`. */
  decalsSource: readonly unknown[];
};

/** A texture an export writes: its PNG and JSON. */
export type DecalExportTexture = {
  output: BakedDecalOutput;
  id: string;
  pngPath: string;
  jsonPath: string;
  json: Record<string, unknown>;
};

/** What an export writes. */
export type DecalExportPlan = {
  /** The material written (the selected one, or the new one). */
  materialId: string;
  materialPath: string;
  materialJson: Record<string, unknown>;
  isNewMaterial: boolean;
  textures: DecalExportTexture[];
  /** The `BAKED` decal the material's `decals` holds. */
  decal: MaterialDecal;
};

const getFolder = (path: string) => path.slice(0, path.lastIndexOf('/'));

/** A gathered JSON's `$schema`, relative to its path (the repo root's `.schemas/`) */
const getSchemaRef = (path: string, type: string) =>
  `${'../'.repeat(path.split('/').length - 1)}.schemas/${type}.schema.json`;

/** Each output's texture settings: the colour ones sRGB (the emissive too: its 8 bits are finer
 * in the dark), `normalRough` data without RDO; clamped, as the bake is */
const TEXTURE_SETTINGS: Record<BakedDecalOutput, { srgb: boolean; optimize: object }> = {
  albedo: { srgb: true, optimize: { slot: 'baseColor' } },
  normalRough: {
    srgb: false,
    optimize: { slot: 'data', textures: { data: { codec: 'uastc', rdo: 0 } } },
  },
  emissive: { srgb: true, optimize: { slot: 'emissive' } },
};

const TEXTURE_DESCRIPTIONS: Record<BakedDecalOutput, string> = {
  albedo: 'RGB the colour premultiplied by the coverage, A the coverage',
  normalRough:
    "RG the normal's XY in the UV set's tangent space, B roughness, A metalness, each premultiplied by the coverage",
  emissive: 'RGB the light the decals emit, premultiplied, ÷ the material decal’s emissiveScale',
};

/** Why a repo folder can't take the export's files, or null */
const getDirError = (dir: string) => {
  if (!/^src\/(app|toolkit)\/[^.]/.test(dir) || dir.split('/').some((part) => part === '..')) {
    return `The folder "${dir}" isn't inside src/app/ or src/toolkit/.`;
  }
  return null;
};

/**
 * The `REPLACE` material: the file with its `decals` the baked decal and `decalsSource` the
 * decals, the current scene's latest save entry's `decals` dropped (they're what was baked, and
 * would hide the bake). Another scene's latest entry setting `decals` is an error: the bake isn't
 * its decals.
 */
const getReplacedMaterial = (input: DecalExportInput, decal: MaterialDecal) => {
  const json = structuredClone(input.file);
  json.decals = [decal];
  json.decalsSource = structuredClone(input.decalsSource);
  const saveData = json.__saveData as Record<string, Record<string, unknown>[]> | undefined;
  for (const [sceneId, entries] of Object.entries(saveData ?? {})) {
    const latest = entries?.[0];
    if (!latest || !('decals' in latest)) continue;
    if (sceneId !== input.sceneId) {
      return `The scene "${sceneId}"'s save entry sets this material's decals, which the bake would replace for it too: save or clear it first, or export as a new material.`;
    }
    delete latest.decals;
  }
  return json;
};

/** The `NEW` material: the material as the scene shows it, under `<id>Baked` beside it */
const getNewMaterial = (
  input: DecalExportInput,
  id: string,
  path: string,
  decal: MaterialDecal
) => {
  const { resolved } = input;
  if (resolved.tslFile) {
    return 'A TSL material can’t be copied under a new id (its graph is its file’s): export into the material itself.';
  }
  const rest = { ...resolved };
  for (const key of ['$schema', 'id', 'type', 'debugData', '__sourcePath', '__saveData']) {
    delete rest[key];
  }
  const debugData = (resolved.debugData ?? {}) as { name?: string; description?: string };
  return {
    $schema: getSchemaRef(path, 'material'),
    id,
    type: resolved.type,
    debugData: {
      name: `${debugData.name ?? input.materialId} (baked decals)`,
      description: `The material "${input.materialId}" with its decals baked into textures (the material editor's export).${debugData.description ? ` ${debugData.description}` : ''}`,
    },
    ...rest,
    decals: [decal],
    decalsSource: structuredClone(input.decalsSource),
  };
};

/**
 * What an export writes: the textures (`<material>_decals_<output>`, a PNG and its JSON each, in
 * `dir`), the `BAKED` decal naming them, and the material written with it. A string: why it
 * can't (a folder outside `src/app/` and `src/toolkit/`, another scene's save entry setting the
 * decals, a TSL material as `NEW`).
 */
export const planDecalBakeExport = (input: DecalExportInput): DecalExportPlan | string => {
  const isNew = input.target === 'NEW';
  const materialId = isNew ? `${input.materialId}Baked` : input.materialId;
  const folder = getFolder(input.sourcePath);
  const materialPath = isNew ? `${folder}/${materialId}.material.json` : input.sourcePath;
  const dir = (input.dir ?? `${folder}/textures`).replace(/\/+$/, '');
  const dirError = getDirError(dir);
  if (dirError) return dirError;
  const name = (input.resolved.debugData as { name?: string } | undefined)?.name ?? materialId;

  const textures = input.outputs.map((output): DecalExportTexture => {
    const id = `${materialId}_decals_${output}`;
    const jsonPath = `${dir}/${id}.texture.json`;
    const { srgb, optimize } = TEXTURE_SETTINGS[output];
    return {
      output,
      id,
      pngPath: `${dir}/${id}.png`,
      jsonPath,
      json: {
        $schema: getSchemaRef(jsonPath, 'texture'),
        id,
        fileName: `./${id}.png`,
        optimize,
        texOpts: {
          wrapS: 'CLAMP_TO_EDGE',
          wrapT: 'CLAMP_TO_EDGE',
          ...(srgb ? { colorSpace: 'srgb' } : {}),
        },
        debugData: {
          name: `${name}: baked decals (${output})`,
          description: `${TEXTURE_DESCRIPTIONS[output]}, in uv${input.uvSet || ''}: the material "${materialId}"'s decals, baked by the material editor (its decalsSource).`,
        },
      },
    };
  });
  const idOf = (output: BakedDecalOutput) => textures.find((t) => t.output === output)?.id;
  const albedo = idOf('albedo');
  if (!albedo) return 'The bake has no albedo.';
  const normalRough = idOf('normalRough');
  const emissive = idOf('emissive');
  const scale = input.emissiveScale ?? 1;
  const source: MaterialBakedDecalSource = {
    kind: 'BAKED',
    albedo,
    ...(normalRough ? { normalRough } : {}),
    ...(emissive ? { emissive } : {}),
    ...(emissive && scale !== 1 ? { emissiveScale: scale } : {}),
  };
  const decal: MaterialDecal = {
    source,
    uv: { ...(input.uvSet ? { set: input.uvSet } : {}), center: [0.5, 0.5], size: [1, 1] },
  };
  const materialJson = isNew
    ? getNewMaterial(input, materialId, materialPath, decal)
    : getReplacedMaterial(input, decal);
  if (typeof materialJson === 'string') return materialJson;
  return { materialId, materialPath, materialJson, isNewMaterial: isNew, textures, decal };
};

/** Linear 0..1 to sRGB 0..1 */
const toSrgb = (value: number) =>
  value <= 0.0031308 ? value * 12.92 : 1.055 * Math.pow(value, 1 / 2.4) - 0.055;

/**
 * A baked output's pixels as the PNG stores them (top row v = 0; the export flips them), padded
 * round the UV islands: bytes as they are, a `HALF_FLOAT` output's floats (the emissive, linear)
 * over their brightest value (at least 1: `emissiveScale`, rounded up to 3 decimals) and sRGB
 * encoded, A 1.
 * @param coverage the bake's UV set at its size, for the padding (null: none)
 */
export const prepareBakedPixels = (
  pixels: BakedTexturePixels,
  coverage: UvCoverage | null,
  padTexels = DECAL_EXPORT_PAD_TEXELS
): { data: Uint8ClampedArray; emissiveScale: number } => {
  let data: Uint8ClampedArray;
  let emissiveScale = 1;
  if (pixels.type === 'UNSIGNED_BYTE') {
    data = new Uint8ClampedArray(pixels.bytes);
  } else {
    const { floats } = pixels;
    let brightest = 0;
    for (let i = 0; i < floats.length; i += 4) {
      brightest = Math.max(brightest, floats[i], floats[i + 1], floats[i + 2]);
    }
    emissiveScale = brightest > 1 ? Math.ceil(brightest * 1000) / 1000 : 1;
    data = new Uint8ClampedArray(floats.length);
    for (let i = 0; i < floats.length; i += 4) {
      for (let c = 0; c < 3; c++) {
        data[i + c] = Math.round(
          toSrgb(Math.min(1, Math.max(0, floats[i + c] / emissiveScale))) * 255
        );
      }
      data[i + 3] = 255;
    }
  }
  if (coverage) padUvIslands(data, coverage, padTexels);
  return { data, emissiveScale };
};

/** What an export did. */
export type DecalExportResult =
  /** `changed`: the paths whose bytes changed (none: the files had the bake already, and no
   * gather or reload follows). */
  | { status: 'WRITTEN'; plan: DecalExportPlan; paths: string[]; changed: string[] }
  /** Files an earlier export wrote are there, and `overwrite` is off: nothing written. */
  | { status: 'EXISTS'; paths: string[] }
  | { status: 'REFUSED'; reason: string };

/**
 * Exports the editor's bake (`getEditorDecalBake`) of the selected material: its outputs read
 * back, padded and encoded, and the plan's files written in one commit: the material over the
 * file as read (`expectedHash`), a texture or the new material only when it isn't there, unless
 * `overwrite` (an earlier export's: `EXISTS`, nothing written). After a `REPLACE`, the record's `decals` override ends (the file has the bake now).
 */
export const exportEditorDecalBakeAsync = async (
  host: MaterialEditorTabHost,
  bake: EditorDecalBake,
  opts: { target: DecalExportTarget; dir?: string; overwrite: boolean }
): Promise<DecalExportResult> => {
  const asset = host.getAsset() as (Record<string, unknown> & { id: string }) | null;
  const sourcePath = asset?.__sourcePath;
  if (!asset || asset.id !== bake.materialId || typeof sourcePath !== 'string') {
    return { status: 'REFUSED', reason: 'The material’s JSON file isn’t known.' };
  }
  const outputs = BAKED_DECAL_OUTPUTS.filter((output) => bake.bake.textures[output]);
  const prepared = new Map<
    BakedDecalOutput,
    { data: Uint8ClampedArray; width: number; height: number }
  >();
  let emissiveScale = 1;
  let coverage: UvCoverage | null = null;
  for (const output of outputs) {
    const pixels = await readBakedTexturePixelsAsync(bake.bake.id, output);
    coverage ??= rasterizeUvCoverage(bake.geometry, bake.set, pixels.width, pixels.height);
    const { data, emissiveScale: scale } = prepareBakedPixels(pixels, coverage);
    if (output === 'emissive') emissiveScale = scale;
    prepared.set(output, { data, width: pixels.width, height: pixels.height });
  }
  const file = await readDevFile(sourcePath);
  if (!file || !file.json || typeof file.json !== 'object') {
    return { status: 'REFUSED', reason: `"${sourcePath}" couldn’t be read.` };
  }
  const plan = planDecalBakeExport({
    materialId: bake.materialId,
    sourcePath,
    file: file.json as Record<string, unknown>,
    resolved: asset,
    sceneId: getCurrentSceneId() ?? null,
    target: opts.target,
    dir: opts.dir,
    outputs,
    emissiveScale,
    uvSet: bake.set,
    decalsSource: JSON.parse(bake.decalsJson) as unknown[],
  });
  if (typeof plan === 'string') return { status: 'REFUSED', reason: plan };

  // A new file must not exist (`expectedHash: null`: the server refuses it, CONFLICT) unless
  // `overwrite`; no read probes them first (a missing file's read is a 404 the console logs). The
  // material over the file as it was read
  const fresh: Pick<DevFileWrite, 'expectedHash'> = opts.overwrite ? {} : { expectedHash: null };
  const writes: DevFileWrite[] = [];
  for (const texture of plan.textures) {
    const image = prepared.get(texture.output)!;
    const blob = await encodePNG(image, { flipY: true });
    writes.push({ path: texture.pngPath, blob, ...fresh });
    writes.push({ path: texture.jsonPath, json: texture.json, ...fresh });
  }
  writes.push({
    path: plan.materialPath,
    json: plan.materialJson,
    ...(plan.isNewMaterial ? fresh : { expectedHash: file.sha256 }),
  });
  let results;
  try {
    ({ results } = await writeDevFiles(writes));
  } catch (error) {
    if (!(error instanceof DevFilesError) || error.code !== 'CONFLICT') throw error;
    const conflicts = (error.details ?? []) as DevFilesConflicts;
    if (!plan.isNewMaterial && conflicts.some((c) => c.path === plan.materialPath)) {
      return {
        status: 'REFUSED',
        reason: `${plan.materialPath} changed on disk while exporting: export again.`,
      };
    }
    return { status: 'EXISTS', paths: conflicts.map((c) => c.path) };
  }
  if (!plan.isNewMaterial) host.clearLayerOverride(MATERIAL_DECALS_LAYER_KEY);
  const changed = results.filter((r) => r.status !== 'unchanged').map((r) => r.path);
  return { status: 'WRITTEN', plan, paths: writes.map((write) => write.path), changed };
};
