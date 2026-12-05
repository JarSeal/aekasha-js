// The terrain block's create form (p843 D5): its geometry (an imported node, or a registered
// generator with its params and seed), its material, its grid place and size, its collider and
// shadows, and its scatters and decal sets. The material inputs (a splat map, a colour map), the
// collider's friction and restitution are edited in the JSON. The gather adds the block's import,
// material, scatters and decal sets to a scene listing it, so "Add to scene" lists the block
// alone. Pure (types, the schema's defaults and the dialog's helpers): the forms' test
// (`devTools/gather/createForms.test.ts`) runs it against the terrain block schema with a list of
// generators. `_dbg__Terrain.ts` registers it with the registry's ids.
import type { CreateFormDef } from '../../../debug/CreateForms';
import {
  parseJsonObjectText,
  validateJsonObjectText,
} from '../../../debug/create/_dbg__CreateFiles';
import {
  TERRAIN_BLOCK_COLLIDER_TYPES,
  TERRAIN_BLOCK_DEFAULTS,
  type TerrainBlockColliderType,
} from '../TerrainBlockSchema';

/** The terrain block form's values (the ids `''` for none) */
type TerrainBlockCreateValues = {
  geometry: 'IMPORTED' | 'GENERATED';
  importedAsset: string;
  /** The import's node (`''`: its only mesh) */
  node: string;
  generator: string;
  /** The generator's params, a JSON object's text (`''` for none) */
  params: string;
  seed: number;
  material: string;
  gridX: number;
  gridZ: number;
  size: number;
  resolution: number;
  collider: TerrainBlockColliderType;
  castShadow: boolean;
  receiveShadow: boolean;
  scatter: string[];
  decals: string[];
};

/** Why a number isn't a whole one, or null */
const validateInteger = (value: unknown) => (Number.isInteger(value) ? null : 'A whole number');

/** The geometry as the JSON has it: the chosen kind's keys, the defaults left out */
const toGeometry = (values: TerrainBlockCreateValues) => {
  if (values.geometry === 'IMPORTED') {
    const node = values.node.trim();
    return { importedAsset: values.importedAsset, ...(node ? { node } : {}) };
  }
  const params = parseJsonObjectText(values.params);
  return {
    generator: values.generator.trim(),
    ...(params ? { params } : {}),
    ...(values.seed !== TERRAIN_BLOCK_DEFAULTS.seed ? { seed: values.seed } : {}),
  };
};

/** The shadows as the JSON has them: none when both are on (the default) */
const toShadows = ({ castShadow, receiveShadow }: TerrainBlockCreateValues) =>
  castShadow && receiveShadow
    ? {}
    : {
        shadows: {
          ...(castShadow ? {} : { cast: false }),
          ...(receiveShadow ? {} : { receive: false }),
        },
      };

/**
 * The Create dialog's form of a `*.terrainBlock.json`.
 * @param getGeneratorIds the registered terrain generators' ids, read when the dialog opens and on
 *   every open of the generator's list
 */
export const createTerrainBlockCreateForm = (
  getGeneratorIds: () => readonly string[]
): CreateFormDef<TerrainBlockCreateValues> => ({
  type: 'terrainBlock',
  label: 'Terrain block',
  group: 'WORLD',
  icon: 'spatialGrid',
  idSpace: 'terrainBlock',
  suffix: '.terrainBlock.json',
  schema: 'terrainBlock',
  fields: [
    {
      key: 'geometry',
      jsonPath: 'geometry',
      kind: 'variant',
      label: 'Geometry',
      options: [
        { value: 'GENERATED', label: 'Generator' },
        { value: 'IMPORTED', label: 'Imported node' },
      ],
      variants: {
        GENERATED: [
          {
            key: 'generator',
            jsonPath: 'geometry.generator',
            kind: 'select',
            label: 'Generator',
            hint: 'Registered with registerTerrainGenerator (the toolkit’s noiseTerrain, rulesTerrain); one code registers later can be typed',
            options: () => getGeneratorIds().map((id) => ({ value: id, label: id })),
            allowCustom: true,
            required: true,
          },
          {
            key: 'params',
            jsonPath: 'geometry.params',
            kind: 'text',
            multiline: true,
            label: 'Params (JSON)',
            hint: 'The generator’s own, a JSON object: { "maxHeight": 4 }; empty for its defaults',
            validate: validateJsonObjectText,
          },
          {
            key: 'seed',
            jsonPath: 'geometry.seed',
            kind: 'number',
            label: 'Seed',
            hint: 'Blocks of one seed continue each other’s height noise',
            step: 1,
            default: TERRAIN_BLOCK_DEFAULTS.seed,
            validate: validateInteger,
          },
        ],
        IMPORTED: [
          {
            key: 'importedAsset',
            jsonPath: 'geometry.importedAsset',
            kind: 'ref',
            ref: 'importedAsset',
            label: 'Imported asset',
            hint: 'A block the terrain add-on exported (its import JSON’s profile terrainBlock)',
            required: true,
          },
          {
            key: 'node',
            jsonPath: 'geometry.node',
            kind: 'text',
            label: 'Node',
            hint: 'The node whose geometry is the block’s; empty for the import’s only mesh',
          },
        ],
      },
    },
    {
      key: 'material',
      jsonPath: 'material',
      kind: 'ref',
      ref: 'material',
      label: 'Material',
      hint: 'A terrain material (terrain<Name>), or any material',
      required: true,
    },
    {
      key: 'gridX',
      jsonPath: 'grid.x',
      kind: 'number',
      label: 'Grid column (x)',
      hint: 'The block is centred at (x · size, 0, z · size)',
      step: 1,
      default: TERRAIN_BLOCK_DEFAULTS.grid.x,
      validate: validateInteger,
    },
    {
      key: 'gridZ',
      jsonPath: 'grid.z',
      kind: 'number',
      label: 'Grid row (z)',
      step: 1,
      default: TERRAIN_BLOCK_DEFAULTS.grid.z,
      validate: validateInteger,
    },
    {
      key: 'size',
      jsonPath: 'grid.size',
      kind: 'number',
      label: 'Size (m)',
      hint: 'The block’s edge: 32, 64, 128 or 256 by the block conventions',
      min: 0,
      step: 1,
      default: 64,
      validate: (value) => ((value as number) > 0 ? null : 'More than 0'),
    },
    {
      key: 'resolution',
      jsonPath: 'grid.resolution',
      kind: 'number',
      label: 'Resolution',
      hint: 'Vertices per side, 2ⁿ + 1 by the conventions: 33, 65, 129, 257',
      min: 2,
      step: 1,
      default: 65,
      validate: validateInteger,
    },
    {
      key: 'collider',
      jsonPath: 'collider.type',
      kind: 'select',
      label: 'Collider',
      hint: 'TRIMESH for overhangs and caves (costlier), NONE for background blocks; any other needs physics()',
      options: TERRAIN_BLOCK_COLLIDER_TYPES.map((type) => ({ value: type, label: type })),
      default: TERRAIN_BLOCK_DEFAULTS.collider.type,
    },
    {
      key: 'castShadow',
      jsonPath: 'shadows.cast',
      kind: 'toggle',
      label: 'Casts shadows',
      default: TERRAIN_BLOCK_DEFAULTS.shadows.cast,
    },
    {
      key: 'receiveShadow',
      jsonPath: 'shadows.receive',
      kind: 'toggle',
      label: 'Receives shadows',
      default: TERRAIN_BLOCK_DEFAULTS.shadows.receive,
    },
    {
      key: 'scatter',
      jsonPath: 'scatter',
      kind: 'refList',
      ref: 'scatter',
      label: 'Scatters',
      hint: 'Spawned with the block, on it (needs instancing())',
    },
    {
      key: 'decals',
      jsonPath: 'decals',
      kind: 'refList',
      ref: 'decalSet',
      label: 'Decal sets',
      hint: 'Spawned with the block at its grid place: exported in its own space',
    },
  ],
  defaultFolder: (ctx) => ctx.sceneFolder ?? 'src/app/terrainBlocks/',
  // A shared block's folder of its own (`terrainBlocks/<blockId>/`, its files beside it)
  suggestedFolders: (ctx) => (ctx.id ? [`src/app/terrainBlocks/${ctx.id}/`] : []),
  // No `id` written: the file's name is it
  toFiles: (values, ctx) => [
    {
      path: `${ctx.folder}${ctx.id}.terrainBlock.json`,
      json: {
        geometry: toGeometry(values),
        material: values.material,
        grid: {
          x: values.gridX,
          z: values.gridZ,
          size: values.size,
          resolution: values.resolution,
        },
        ...(values.collider !== TERRAIN_BLOCK_DEFAULTS.collider.type
          ? { collider: { type: values.collider } }
          : {}),
        ...toShadows(values),
        ...(values.scatter.length ? { scatter: values.scatter } : {}),
        ...(values.decals.length ? { decals: values.decals } : {}),
      },
    },
  ],
  // A scene lists the blocks its code spawns; the gather adds what they name
  sceneList: 'terrainBlocks',
});
