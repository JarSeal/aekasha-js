// The mesh's create form (p843 D3): its geometry (a geometry JSON, or an imported piece typed as
// `<importId>/<node>`: a node isn't known before the import runs) and material, its shadows and
// position, and the basics of `lod` (`AUTO`, the geometry's chain) and `merge` (`AUTO` or a group,
// baked or batched). Hand-made LOD levels and the rest are edited in the JSON. "Add to scene" also
// lists the geometry (or the piece's import) and the material, which the scene must list too.
// Pure (types only): the forms' test (`devTools/gather/createForms.test.ts`) runs it against the
// mesh schema. `_dbg__Assets.ts` registers it with the Assets tab's id.
import type {
  CreateContext,
  CreateFormDef,
  CreateSceneRef,
  CreateValues,
} from '../../../debug/CreateForms';

/** The mesh form's values (`geo` and `mat` ids, `''` for none) */
type MeshCreateValues = {
  geo: string;
  mat: string;
  castShadow: boolean;
  receiveShadow: boolean;
  position: { x: number; y: number; z: number };
  lod: 'NONE' | 'AUTO';
  merge: 'NONE' | 'AUTO' | 'GROUP';
  mergeGroup: string;
  mergeMode: 'BAKED' | 'BATCHED';
};

/** Why a merge group's id can't be written, or null (the merging schema's rule) */
const validateMergeGroup = (value: unknown) => {
  const id = String(value ?? '');
  return id === 'AUTO' || id.startsWith('auto:')
    ? 'AUTO and ids starting with auto: are the automatic groups’'
    : null;
};

/** Why a mesh with LOD can't join a baked group (it refuses one), or null */
const validateLodInGroup = (values: CreateValues) =>
  values.lod !== 'NONE' && values.merge !== 'NONE' && values.mergeMode === 'BAKED'
    ? 'A baked group refuses a mesh with LOD: choose Batched'
    : null;

/** The JSON's `merge`: an id for a baked group (the default mode), the options for a batched one */
const toMerge = (values: MeshCreateValues) => {
  const group = values.merge === 'AUTO' ? 'AUTO' : values.mergeGroup.trim();
  return values.mergeMode === 'BATCHED' ? { group, mode: 'BATCHED' } : group;
};

const isOrigin = ({ x, y, z }: MeshCreateValues['position']) => !x && !y && !z;

/** Whether the dev index has an id of a type */
const hasRow = (ctx: CreateContext, type: string, id: string) =>
  ctx.index.some((row) => row.type === type && row.id === id);

/** The assets a scene lists for the mesh: a geometry JSON's id, an imported piece's import, the
 * material; an id the index doesn't have is left out (the scene list would fail the gather) */
const getSceneRefs = (values: MeshCreateValues, ctx: CreateContext): CreateSceneRef[] => {
  const slash = values.geo.indexOf('/');
  const importId = slash > 0 ? values.geo.slice(0, slash) : '';
  return [
    ...(hasRow(ctx, 'geometry', values.geo) ? [{ list: 'geometries', id: values.geo }] : []),
    ...(importId && hasRow(ctx, 'importedAsset', importId)
      ? [{ list: 'importedAssets', id: importId }]
      : []),
    ...(hasRow(ctx, 'material', values.mat) ? [{ list: 'materials', id: values.mat }] : []),
  ];
};

/** The Create dialog's form of a `*.mesh.json`. */
export const meshCreateForm: CreateFormDef<MeshCreateValues> = {
  type: 'mesh',
  label: 'Mesh',
  group: 'GEOMETRY_AND_MESHES',
  icon: 'objectsCubes',
  idSpace: 'mesh',
  suffix: '.mesh.json',
  schema: 'mesh',
  fields: [
    {
      key: 'geo',
      jsonPath: 'props.geo',
      kind: 'ref',
      ref: 'geometry',
      label: 'Geometry',
      hint: 'A geometry, or an imported piece typed as <importId>/<node>',
      required: true,
    },
    {
      key: 'mat',
      jsonPath: 'props.mat',
      kind: 'ref',
      ref: 'material',
      label: 'Material',
      required: true,
    },
    {
      key: 'castShadow',
      jsonPath: 'props.castShadow',
      kind: 'toggle',
      label: 'Casts shadows',
      default: true,
    },
    {
      key: 'receiveShadow',
      jsonPath: 'props.receiveShadow',
      kind: 'toggle',
      label: 'Receives shadows',
      default: true,
    },
    { key: 'position', jsonPath: 'props.position', kind: 'vector3', label: 'Position' },
    {
      key: 'lod',
      jsonPath: 'props.lod',
      kind: 'select',
      label: 'LOD',
      hint: 'AUTO: the geometry’s LOD chain (an import’s lodChain), with lod() installed',
      options: [
        { value: 'NONE', label: 'None' },
        { value: 'AUTO', label: 'AUTO (the geometry’s LOD chain)' },
      ],
    },
    {
      key: 'merge',
      jsonPath: 'props.merge',
      kind: 'variant',
      label: 'Merge',
      options: [
        { value: 'NONE', label: 'None' },
        { value: 'AUTO', label: 'AUTO' },
        { value: 'GROUP', label: 'A group' },
      ],
      variants: {
        GROUP: [
          {
            key: 'mergeGroup',
            jsonPath: 'props.merge',
            kind: 'text',
            label: 'Group id',
            hint: 'Made on first use, with the scene’s mergeGroups entry’s settings',
            required: true,
            validate: validateMergeGroup,
          },
        ],
      },
    },
    {
      key: 'mergeMode',
      jsonPath: 'props.merge.mode',
      kind: 'select',
      label: 'Merge mode',
      hint: 'Batched draws moving members (bodies, LOD) as instances',
      options: [
        { value: 'BAKED', label: 'Baked (static)' },
        { value: 'BATCHED', label: 'Batched (moving, LOD)' },
      ],
      shownWhen: (values) => values.merge !== 'NONE',
      validate: (_value, values) => validateLodInGroup(values),
    },
  ],
  defaultFolder: (ctx) => ctx.sceneFolder ?? 'src/app/meshes/',
  suggestedFolders: () => ['src/app/meshes/'],
  toFiles: (values, ctx) => [
    {
      path: `${ctx.folder}${ctx.id}.mesh.json`,
      json: {
        props: {
          appId: ctx.id,
          geo: values.geo,
          mat: values.mat,
          ...(values.castShadow ? { castShadow: true } : {}),
          ...(values.receiveShadow ? { receiveShadow: true } : {}),
          ...(isOrigin(values.position) ? {} : { position: values.position }),
          ...(values.lod === 'AUTO' ? { lod: 'AUTO' } : {}),
          ...(values.merge !== 'NONE' ? { merge: toMerge(values) } : {}),
        },
      },
    },
  ],
  sceneList: 'meshes',
  sceneRefs: getSceneRefs,
};
