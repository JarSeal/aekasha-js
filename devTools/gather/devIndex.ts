/**
 * The development data's dev index (p842 D5, `__index`): a row per gathered file, and per id a file
 * gives in the textures' id space, for the debugger's id pickers, its id uniqueness check and its
 * file links. Built from pass 1's registries, so it covers the types the development data has no
 * section for (terrain blocks, scatters, decal sets, atlases). A production build's data has none.
 */
import path from 'path';
import type { DevIndexRow } from '../../src/_engine/debug/DevFilesProtocol';
import { resolveAssetUse } from '../assetPipeline/assets';
import { getSourceUrl } from '../assetPipeline/generated';
import type { GatherContext, GatheredScene, Registries } from './context';
import type { GatheredJsonType } from './gatheredJson';

/** The row type of a procedural texture set generator's module (`<id>.generator.ts`): not a
 * gathered JSON, but an id a texture set's `procedural.generator` names */
export const TEXTURE_SET_GENERATOR_ROW = 'textureSetGenerator';

/** The image types a browser draws in an `<img>`: a cheap preview */
const PREVIEW_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp'];

const isPreviewable = (url: string | undefined): url is string =>
  !!url && PREVIEW_EXTENSIONS.includes(path.posix.extname(url).toLowerCase());

type Named = {
  name?: unknown;
  debugData?: { name?: unknown };
  entityOpts?: { debugData?: { name?: unknown } };
};

/** An asset's name for people: its own `name`, else its debug data's, else its entity's */
const getName = (data: Named) => {
  const name = data.name ?? data.debugData?.name ?? data.entityOpts?.debugData?.name;
  return typeof name === 'string' && name ? name : undefined;
};

/** A texture's preview: its source when the dev server serves it as an image, else its output
 * when that is one (a passed-through PNG) */
const getTexturePreviewUrl = (
  ctx: GatherContext,
  texture: Registries['textures'][string]
): string | undefined => {
  if (texture.__sourcePath) {
    const use = resolveAssetUse(path.resolve(ctx.rootDir, texture.__sourcePath), texture);
    const sourceUrl = use && !('error' in use) ? getSourceUrl(use.source) : undefined;
    if (isPreviewable(sourceUrl)) return sourceUrl;
  }
  return isPreviewable(texture.__url) ? texture.__url : undefined;
};

// p844 D1
/** A scene JSON's lists of ids: each list's string items (a scene's only string lists are id
 * lists), an inline item or an empty list left out; none when it has no id */
const getSceneLists = (data: GatheredScene['data']) => {
  const lists: Record<string, string[]> = {};
  for (const [key, value] of Object.entries(data)) {
    if (key.startsWith('__') || !Array.isArray(value)) continue;
    const ids = value.filter((item): item is string => typeof item === 'string');
    if (ids.length) lists[key] = ids;
  }
  return Object.keys(lists).length ? lists : undefined;
};

/**
 * The dev index: the gathered types in pass 1's order, each in its walk's order, an atlas's slots
 * and a palette's or procedural set's textures right after it, the procedural generators' modules
 * after the texture sets.
 */
export const buildDevIndex = (ctx: GatherContext, reg: Registries): DevIndexRow[] => {
  const rows: DevIndexRow[] = [];
  const add = (
    type: GatheredJsonType,
    id: string,
    sourcePath: string | undefined,
    data?: Named
  ) => {
    if (!sourcePath) return;
    const name = data && getName(data);
    rows.push({ type, id, ...(name ? { name } : {}), sourcePath });
  };
  /** Each registry entry of a type, its id the key */
  const addAll = (
    type: GatheredJsonType,
    registry: Record<string, Named & { __sourcePath?: string }>
  ) => {
    for (const [id, data] of Object.entries(registry)) add(type, id, data.__sourcePath, data);
  };

  for (const { id, data, file } of reg.scenes) {
    if (!file.sourcePath) continue;
    const name = getName(data);
    const sceneLists = getSceneLists(data);
    rows.push({
      type: 'scene',
      id,
      ...(name ? { name } : {}),
      sourcePath: file.sourcePath,
      ...(sceneLists ? { sceneLists } : {}),
    });
  }
  addAll('camera', reg.cameras);
  addAll('light', reg.lights);
  // p845 D6: a geometry's type, which the physics mesh form's "From the geometry" shape reads
  for (const [id, geometry] of Object.entries(reg.geometries)) {
    if (!geometry.__sourcePath) continue;
    const name = getName(geometry.geoProps);
    rows.push({
      type: 'geometry',
      id,
      ...(name ? { name } : {}),
      sourcePath: geometry.__sourcePath,
      geometryType: geometry.geoProps.type,
    });
  }
  for (const [id, texture] of Object.entries(reg.textures)) {
    if (!texture.__sourcePath) continue;
    const previewUrl = getTexturePreviewUrl(ctx, texture);
    const name = getName(texture);
    rows.push({
      type: 'texture',
      id,
      ...(name ? { name } : {}),
      sourcePath: texture.__sourcePath,
      ...(previewUrl ? { previewUrl } : {}),
      ...(texture.sourceOnly ? { sourceOnly: true as const } : {}),
    });
  }
  addAll('textureArray', reg.textureArrays);
  for (const [atlasId, slotIds] of Object.entries(reg.atlasSlotIds)) {
    const sourcePath = reg.atlasSlots[slotIds[0]]?.__sourcePath;
    add('textureAtlas', atlasId, sourcePath);
    for (const slotId of slotIds) add('texture', slotId, sourcePath);
  }
  for (const [id, set] of Object.entries(reg.textureSets)) {
    add('textureSet', id, set.__sourcePath, set);
    // A procedural set's baked textures (`<setId>.<slot>`) share the textures' id space
    if (!set.procedural) continue;
    for (const slots of Object.values(set.packings ?? {})) {
      for (const texId of Object.values(slots as Record<string, string>)) {
        add('texture', texId, set.__sourcePath);
      }
    }
  }
  // p843 D1: the procedural generators' modules by id, which a texture set's form picks
  for (const [id, modulePath] of Object.entries(reg.generators)) {
    const sourcePath = path.relative(ctx.rootDir, path.join(ctx.srcDir, modulePath));
    rows.push({
      type: TEXTURE_SET_GENERATOR_ROW,
      id,
      sourcePath: sourcePath.split(path.sep).join('/'),
    });
  }
  addAll('impostor', reg.impostors);
  addAll('material', reg.materials);
  for (const [id, palette] of Object.entries(reg.mergeMaterials)) {
    add('mergeMaterial', id, palette.__sourcePath, palette);
    for (const [slotId, slot] of Object.entries(reg.mergeMaterialSlots)) {
      if (slotId.startsWith(`${id}.`))
        add('texture', slotId, slot.__sourcePath ?? palette.__sourcePath);
    }
  }
  addAll('mesh', reg.meshes);
  addAll('importedAsset', reg.importedAssets);
  addAll('skybox', reg.skyboxes);
  addAll('fog', reg.fogs);
  addAll('postFx', reg.postFx);
  // p843 D7: a font's file, which the picker draws its sample in
  for (const font of Object.values(reg.fonts)) {
    const fileUrl = path.relative(ctx.srcDir, font.file).split(path.sep).join('/');
    rows.push({
      type: 'font',
      id: font.id,
      ...(font.name ? { name: font.name } : {}),
      sourcePath: font.sourcePath,
      ...(fileUrl.startsWith('../') ? {} : { previewUrl: `/${fileUrl}` }),
    });
  }
  addAll('inputMap', reg.inputMaps);
  addAll('character', reg.characters);
  addAll('rig', reg.rigs);
  addAll('clipSet', reg.clipSets);
  addAll('animGraph', reg.animGraphs);
  addAll('scatter', reg.scatters);
  addAll('decalSet', reg.decalSets);
  addAll('terrainBlock', reg.terrainBlocks);
  return rows;
};
