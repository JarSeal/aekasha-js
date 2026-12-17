// p383 V12, V13
/**
 * The animation editor's project data, pure over the development data: the models it shows and the
 * material each is drawn with.
 */
import type { MaterialAsset } from '../../../../schemas/MaterialSchema';
import type { ImportAssetParams } from '../../../../kernel/assets/import/ImportTypes';
import type { AnimationManifest } from '../../../../schemas/AnimationManifestSchema';

/** An imported asset as the development data has it: its params, its animation manifest (an import
 * with skins or clips) and what it draws, in bytes. */
export type ImportedAssetData = ImportAssetParams & {
  id: string;
  debugData?: { name?: string; description?: string };
  __sourcePath?: string;
  __animation?: AnimationManifest;
  __vramBytes?: { in: number; out: number };
};

type CharacterData = { visual?: { mesh?: string; material?: string } };

/** The sections of the development data the editor reads (a production-gathered build has none). */
export type AnimationEditorData = {
  importedAssets?: Record<string, ImportedAssetData>;
  materials?: Record<string, MaterialAsset>;
  characters?: Record<string, CharacterData>;
};

/** Whether an import draws something: a clip library (a skeleton and its clips) has no vertices.
 * An import whose sizes aren't known counts as a model. */
const hasMeshes = (asset: ImportedAssetData) => asset.__vramBytes?.in !== 0;

/**
 * The models: every import with a skin or a node animation that draws something, in the data's
 * order.
 */
export const getAnimationModels = (data: AnimationEditorData): ImportedAssetData[] =>
  Object.values(data.importedAssets ?? {}).filter((asset) => asset.__animation && hasMeshes(asset));

/**
 * A model's material: the one the first character asset with this import as its visual names, null
 * without one (a neutral one is drawn). The gather's own fields are left out.
 */
export const getModelMaterial = (
  data: AnimationEditorData,
  importId: string
): MaterialAsset | null => {
  for (const { visual } of Object.values(data.characters ?? {})) {
    const material = visual?.mesh === importId && visual.material;
    const asset = material ? data.materials?.[material] : undefined;
    if (!asset) continue;
    const props: Record<string, unknown> = { ...asset };
    for (const key of ['$schema', '__sourcePath', '__saveData']) delete props[key];
    return props as MaterialAsset;
  }
  return null;
};

/** The model shown first: the first with clips of its own (so something moves), else the first. */
export const getDefaultModel = (models: ImportedAssetData[]): ImportedAssetData | undefined =>
  models.find(({ __animation }) => __animation?.clips.length) ?? models[0];
