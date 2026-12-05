// The imported asset's create form (p843 D3): a GLB or glTF of the folder (or its `source/`
// folder) as the `fileName`, whether its material slots' textures are registered, the node it
// imports (`meshIndex`), a LOD chain for its geometries (what a mesh's `lod: 'AUTO'` reads), and
// the asset pipeline's mesh codec. The rest (`merge`, the texture settings, `isPersistent`) is
// edited in the JSON. Pure (types and the texture form's file name helper): the forms' test
// (`devTools/gather/createForms.test.ts`) runs it against the imported asset schema.
// `_dbg__Assets.ts` registers it with the Assets tab's id.
import type { CreateFormDef } from '../../../debug/CreateForms';
import { toJsonFileName } from './_dbg__TextureCreateForm';

/** The imported asset form's values (`fileName` repo-relative, as the file field picks it) */
type ImportedAssetCreateValues = {
  fileName: string;
  importTextures: boolean;
  meshIndex: string;
  lodChain: boolean;
  codec: 'DEFAULT' | 'meshopt' | 'draco' | 'none';
};

/** A node's index path as typed: `2` or `2, 0` (whole numbers, 0 or more) */
const MESH_INDEX_PATTERN = /^\d+(\s*,\s*\d+)*$/;

/** The JSON's `meshIndex`: one index as a number, a path as a list; none when empty */
const toMeshIndex = (text: string) => {
  const indices = text.split(',').map((one) => Number(one.trim()));
  return indices.length === 1 ? indices[0] : indices;
};

/** The Create dialog's form of a `*.importedAsset.json`. */
export const importedAssetCreateForm: CreateFormDef<ImportedAssetCreateValues> = {
  type: 'importedAsset',
  label: 'Imported asset',
  group: 'GEOMETRY_AND_MESHES',
  icon: 'assets',
  idSpace: 'importedAsset',
  suffix: '.importedAsset.json',
  schema: 'importedAsset',
  fields: [
    {
      key: 'fileName',
      jsonPath: 'fileName',
      kind: 'file',
      label: 'File',
      hint: 'A GLB or glTF in the folder or its source/ folder (copy it there, then choose the folder)',
      extensions: ['.glb', '.gltf'],
      required: true,
    },
    {
      key: 'importTextures',
      jsonPath: 'importTextures',
      kind: 'toggle',
      label: 'Import textures',
      hint: 'Registers its material slots’ textures as <id>/<textureName> (else they’re disposed)',
    },
    {
      key: 'meshIndex',
      jsonPath: 'meshIndex',
      kind: 'text',
      label: 'Node',
      hint: 'Only one node and its children: a root child’s index (2) or an index path (2, 0); empty for all',
      validate: (value) =>
        !String(value ?? '').trim() || MESH_INDEX_PATTERN.test(String(value).trim())
          ? null
          : 'Whole numbers, separated by commas',
    },
    {
      key: 'lodChain',
      jsonPath: 'lodChain',
      kind: 'toggle',
      label: 'LOD chain',
      hint: 'Built into the GLB by the asset pipeline: what a mesh’s LOD AUTO reads',
    },
    {
      key: 'codec',
      jsonPath: 'optimize.mesh.codec',
      kind: 'select',
      label: 'Mesh codec',
      hint: 'Encoded by the dev server when created',
      options: [
        { value: 'DEFAULT', label: 'The pipeline’s default (meshopt)' },
        { value: 'meshopt', label: 'meshopt (quantized: smaller download and VRAM)' },
        { value: 'draco', label: 'Draco (decoded into floats at load)' },
        {
          value: 'none',
          label: 'None (still quantized; quantize false in the JSON keeps it lossless)',
        },
      ],
    },
  ],
  defaultFolder: (ctx) => ctx.sceneFolder ?? 'src/app/importedAssets/',
  suggestedFolders: () => ['src/app/importedAssets/'],
  toFiles: (values, ctx) => {
    const meshIndex = values.meshIndex.trim();
    return [
      {
        path: `${ctx.folder}${ctx.id}.importedAsset.json`,
        json: {
          id: ctx.id,
          ...(values.fileName ? { fileName: toJsonFileName(ctx.folder, values.fileName) } : {}),
          ...(values.importTextures ? { importTextures: true } : {}),
          ...(meshIndex ? { meshIndex: toMeshIndex(meshIndex) } : {}),
          ...(values.lodChain ? { lodChain: true } : {}),
          ...(values.codec !== 'DEFAULT' ? { optimize: { mesh: { codec: values.codec } } } : {}),
        },
      },
    ];
  },
  sceneList: 'importedAssets',
};
