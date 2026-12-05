// The decal set's create form (p843 D4): the import whose meshes are the decals (the terrain
// add-on's Export Decal Set writes it with its GLB), the decal material, the render order and
// whether the decals receive shadows. The gather adds the import and the material to a scene
// listing the set, so "Add to scene" lists the set alone. `debugData` is edited in the JSON. Pure
// (types and the schema's defaults): the forms' test (`devTools/gather/createForms.test.ts`) runs
// it against the decal set schema. `_dbg__Terrain.ts` registers it with the Decals tab's id.
import type { CreateContext, CreateFormDef } from '../../../debug/CreateForms';
import { DECAL_SET_DEFAULTS } from '../DecalSetSchema';

/** The decal set form's values (the ids, `''` for none) */
type DecalSetCreateValues = {
  importedAsset: string;
  material: string;
  renderOrder: number;
  receiveShadow: boolean;
};

/** The folders of the terrain blocks the index has: a block's decal sets sit beside it */
const getBlockFolders = (ctx: CreateContext) =>
  ctx.index
    .filter((row) => row.type === 'terrainBlock')
    .map((row) => row.sourcePath.slice(0, row.sourcePath.lastIndexOf('/') + 1));

/** The Create dialog's form of a `*.decalSet.json`. */
export const decalSetCreateForm: CreateFormDef<DecalSetCreateValues> = {
  type: 'decalSet',
  label: 'Decal set',
  group: 'WORLD',
  icon: 'texture',
  idSpace: 'decalSet',
  suffix: '.decalSet.json',
  schema: 'decalSet',
  fields: [
    {
      key: 'importedAsset',
      jsonPath: 'importedAsset',
      kind: 'ref',
      ref: 'importedAsset',
      label: 'Imported asset',
      hint: 'Its meshes are the decals: planes UV’d into a decal atlas’s cells (the terrain add-on’s Export Decal Set)',
      required: true,
    },
    {
      key: 'material',
      jsonPath: 'material',
      kind: 'ref',
      ref: 'material',
      label: 'Decal material',
      hint: 'Over the atlas the decals are UV’d into: the toolkit’s decalsGround_blend, decalsStructure_cutout, …',
      required: true,
    },
    {
      key: 'renderOrder',
      jsonPath: 'renderOrder',
      kind: 'number',
      label: 'Render order',
      hint: 'Within a pass: after the terrain’s 0, before other transparents’ 20 and up',
      step: 1,
      default: DECAL_SET_DEFAULTS.renderOrder,
      validate: (value) => (Number.isInteger(value) ? null : 'A whole number'),
    },
    {
      key: 'receiveShadow',
      jsonPath: 'receiveShadow',
      kind: 'toggle',
      label: 'Receives shadows',
      hint: 'Decals never cast them',
      default: DECAL_SET_DEFAULTS.receiveShadow,
    },
  ],
  defaultFolder: (ctx) => ctx.sceneFolder ?? 'src/app/terrainBlocks/',
  suggestedFolders: (ctx) => ['src/app/terrainBlocks/', ...new Set(getBlockFolders(ctx))],
  // No `id` written: the file's name is it, as the add-on writes a set
  toFiles: (values, ctx) => [
    {
      path: `${ctx.folder}${ctx.id}.decalSet.json`,
      json: {
        importedAsset: values.importedAsset,
        material: values.material,
        ...(values.renderOrder !== DECAL_SET_DEFAULTS.renderOrder
          ? { renderOrder: values.renderOrder }
          : {}),
        ...(values.receiveShadow ? {} : { receiveShadow: false }),
      },
    },
  ],
  sceneList: 'decalSets',
};
