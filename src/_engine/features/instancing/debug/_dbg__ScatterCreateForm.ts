// The scatter's create form (p843 D5): its source (a registered generator with its params and
// seed, an import's instances, or an empty list of placements for the tools that make them), its
// items (a geometry, a material, a weight, shadows and a collider each) and the cell size. The
// LOD and the items' `receiveShadow` are edited in the JSON. The gather adds the items' geometries
// and materials (and an `IMPORTED` source's import) to a scene listing the scatter, so "Add to
// scene" lists the scatter alone. Pure (types, the schema's defaults and the dialog's helpers):
// the forms' test (`devTools/gather/createForms.test.ts`) runs it against the scatter schema with
// a list of generators. `_dbg__Instancing.ts` registers it with the registry's ids.
import type { CreateContext, CreateField, CreateFormDef } from '../../../debug/CreateForms';
import {
  parseJsonObjectText,
  validateJsonObjectText,
} from '../../../debug/create/_dbg__CreateFiles';
import {
  SCATTER_COLLIDER_TYPES,
  SCATTER_DEFAULTS,
  type ScatterColliderType,
} from '../ScatterSchema';

/** One item's values */
type ScatterItemValues = {
  geometry: string;
  material: string;
  weight: number;
  castShadow: boolean;
  collider: ScatterColliderType;
};

/** The scatter form's values (the ids `''` for none) */
type ScatterCreateValues = {
  source: 'PROCEDURAL' | 'IMPORTED' | 'PLACEMENTS';
  generator: string;
  /** The generator's params, a JSON object's text (`''` for none) */
  params: string;
  importedAsset: string;
  /** The import's nodes, comma separated (`''` for every one) */
  nodes: string;
  seed: number;
  items: ScatterItemValues[];
  cellSize: number;
};

/** Why a number isn't a whole one, or null */
const validateInteger = (value: unknown) => (Number.isInteger(value) ? null : 'A whole number');

/** Why a number isn't above 0, or null (the schema's `positive`) */
const validatePositive = (value: unknown) => ((value as number) > 0 ? null : 'More than 0');

/** The folders of the terrain blocks the index has: a block's scatters sit beside it */
const getBlockFolders = (ctx: CreateContext) =>
  ctx.index
    .filter((row) => row.type === 'terrainBlock')
    .map((row) => row.sourcePath.slice(0, row.sourcePath.lastIndexOf('/') + 1));

/** An item as the JSON has it: the defaults left out */
const toItem = (item: ScatterItemValues) => ({
  geometry: item.geometry,
  material: item.material,
  ...(item.weight !== SCATTER_DEFAULTS.weight ? { weight: item.weight } : {}),
  ...(item.castShadow ? { castShadow: true } : {}),
  ...(item.collider !== SCATTER_DEFAULTS.collider ? { collider: item.collider } : {}),
});

/** The source as the JSON has it: the chosen type's keys, a seed of 0 left out */
const toSource = (values: ScatterCreateValues) => {
  const seed = values.seed !== SCATTER_DEFAULTS.seed ? { seed: values.seed } : {};
  if (values.source === 'PROCEDURAL') {
    const params = parseJsonObjectText(values.params);
    return {
      type: 'PROCEDURAL',
      generator: values.generator.trim(),
      ...(params ? { params } : {}),
      ...seed,
    };
  }
  if (values.source === 'IMPORTED') {
    const nodes = values.nodes
      .split(',')
      .map((node) => node.trim())
      .filter(Boolean);
    return {
      type: 'IMPORTED',
      importedAsset: values.importedAsset,
      ...(nodes.length ? { nodes } : {}),
      ...seed,
    };
  }
  return { type: 'PLACEMENTS', placements: [], ...seed };
};

/** The seed field, which every source shares (its value too) */
const SEED_FIELD: CreateField = {
  key: 'seed',
  jsonPath: 'source.seed',
  kind: 'number',
  label: 'Seed',
  hint: 'Combined with the world seed, the target’s grid place and the scatter’s id',
  step: 1,
  default: SCATTER_DEFAULTS.seed,
  validate: validateInteger,
};

/**
 * The Create dialog's form of a `*.scatter.json`.
 * @param getGeneratorIds the registered scatter generators' ids, read when the dialog opens and on
 *   every open of the generator's list
 */
export const createScatterCreateForm = (
  getGeneratorIds: () => readonly string[]
): CreateFormDef<ScatterCreateValues> => ({
  type: 'scatter',
  label: 'Scatter',
  group: 'WORLD',
  icon: 'objectsCubes',
  idSpace: 'scatter',
  suffix: '.scatter.json',
  schema: 'scatter',
  fields: [
    {
      key: 'source',
      jsonPath: 'source',
      kind: 'variant',
      label: 'Placed by',
      options: [
        { value: 'PROCEDURAL', label: 'Generator' },
        { value: 'IMPORTED', label: 'Import' },
        { value: 'PLACEMENTS', label: 'Placements' },
      ],
      variants: {
        PROCEDURAL: [
          {
            key: 'generator',
            jsonPath: 'source.generator',
            kind: 'select',
            label: 'Generator',
            hint: 'Registered with registerScatterGenerator; one scene code registers can be typed',
            options: () => getGeneratorIds().map((id) => ({ value: id, label: id })),
            allowCustom: true,
            required: true,
          },
          {
            key: 'params',
            jsonPath: 'source.params',
            kind: 'text',
            multiline: true,
            label: 'Params (JSON)',
            hint: 'The generator’s own, a JSON object: { "density": 0.6 }; empty for its defaults',
            validate: validateJsonObjectText,
          },
          SEED_FIELD,
        ],
        IMPORTED: [
          {
            key: 'importedAsset',
            jsonPath: 'source.importedAsset',
            kind: 'ref',
            ref: 'importedAsset',
            label: 'Imported asset',
            hint: 'Its nodes of GPU instances and its point clouds are the instances',
            required: true,
          },
          {
            key: 'nodes',
            jsonPath: 'source.nodes',
            kind: 'text',
            label: 'Nodes',
            hint: 'Comma separated, * matching any run (Rocks*); empty for every one',
          },
          SEED_FIELD,
        ],
        PLACEMENTS: [
          {
            ...SEED_FIELD,
            hint: 'Picks the item of a placement without one. The placements are added in the JSON or by the tools that make them',
          },
        ],
      },
    },
    {
      key: 'items',
      jsonPath: 'items',
      kind: 'records',
      label: 'Items',
      itemLabel: 'Item',
      hint: 'The kinds of instance: a geometry and a material each',
      min: 1,
      max: 256,
      itemFields: [
        {
          key: 'geometry',
          kind: 'ref',
          ref: 'geometry',
          label: 'Geometry',
          hint: 'A geometry, or an imported piece typed as <importId>/<node>',
          required: true,
        },
        { key: 'material', kind: 'ref', ref: 'material', label: 'Material', required: true },
        {
          key: 'weight',
          kind: 'number',
          label: 'Weight',
          hint: 'Its share of the instances a source doesn’t pick an item for',
          step: 0.1,
          default: SCATTER_DEFAULTS.weight,
          validate: validatePositive,
        },
        {
          key: 'castShadow',
          kind: 'toggle',
          label: 'Casts shadows',
          hint: 'Rocks and boulders do, pebbles and cards don’t',
          default: SCATTER_DEFAULTS.castShadow,
        },
        {
          key: 'collider',
          kind: 'select',
          label: 'Collider',
          hint: 'A FIXED body per instance (needs physics()): large pieces only',
          options: SCATTER_COLLIDER_TYPES.map((type) => ({ value: type, label: type })),
          default: SCATTER_DEFAULTS.collider,
        },
      ],
    },
    {
      key: 'cellSize',
      jsonPath: 'cellSize',
      kind: 'number',
      label: 'Cell size (m)',
      hint: 'A cell is one draw per item, culled and switched as a whole',
      step: 1,
      default: SCATTER_DEFAULTS.cellSize,
      validate: validatePositive,
    },
  ],
  defaultFolder: (ctx) => ctx.sceneFolder ?? 'src/app/scatters/',
  suggestedFolders: (ctx) => ['src/app/scatters/', ...new Set(getBlockFolders(ctx))],
  // No `id` written: the file's name is it
  toFiles: (values, ctx) => [
    {
      path: `${ctx.folder}${ctx.id}.scatter.json`,
      json: {
        items: values.items.map(toItem),
        source: toSource(values),
        ...(values.cellSize !== SCATTER_DEFAULTS.cellSize ? { cellSize: values.cellSize } : {}),
      },
    },
  ],
  // A scene lists the scatters its code spawns; the gather adds their assets
  sceneList: 'scatters',
});
