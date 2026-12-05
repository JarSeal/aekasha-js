// The material's create form (p843 D2): a plain three material with its common params (the
// colour, the main maps, roughness and metalness where the type takes them), or a TSL node
// material over a new file from the dev file server's templates (`tslMaterial`, or
// `tslSurfaceMaterial` with a texture set as `inputs.surface`) or an existing `*.tsl.ts`. Creating
// only: the material editor edits the rest live. Pure (types and the dialog's path helpers): the
// forms' test (`devTools/gather/createForms.test.ts`) runs it against the material schema and the
// template check. `_dbg__Assets.ts` registers it with the Assets tab's id.
import type { CreateField, CreateFormDef, CreateValues } from '../../../debug/CreateForms';
import { getTslFilePath, TEMPLATE_VAR_PATTERN } from '../../../debug/create/_dbg__CreateFiles';

/** The plain types the form offers (three's mesh materials; lines, points, sprites and shaders
 * are written by hand) */
type PlainType = 'STANDARD' | 'PHYSICAL' | 'LAMBERT' | 'PHONG' | 'TOON' | 'BASIC';

/** The node types the form offers (`MATCAP` and `NORMAL` take no surface) */
type NodeType =
  | 'STANDARDNODEMATERIAL'
  | 'PHYSICALNODEMATERIAL'
  | 'LAMBERTNODEMATERIAL'
  | 'PHONGNODEMATERIAL'
  | 'TOONNODEMATERIAL'
  | 'BASICNODEMATERIAL';

/** The material form's values (a texture ref `''` for none, `tslFile` repo-relative) */
type MaterialCreateValues = {
  family: 'PLAIN' | 'TSL';
  plainType: PlainType;
  nodeType: NodeType;
  color: string;
  map: string;
  normalMap: string;
  roughness: number;
  metalness: number;
  roughnessMap: string;
  metalnessMap: string;
  tslSource: 'TEMPLATE' | 'FILE';
  tslFile: string;
  surface: string;
  transparent: boolean;
  side: '0' | '1' | '2';
};

/** The types that take a normal map (the lit ones) */
const LIT_TYPES: readonly string[] = ['STANDARD', 'PHYSICAL', 'LAMBERT', 'PHONG', 'TOON'];
/** The types that take roughness and metalness */
const PBR_TYPES: readonly string[] = ['STANDARD', 'PHYSICAL'];

const isPlainType = (values: CreateValues, types: readonly string[]) =>
  types.includes(String(values.plainType));

/** A plain material's texture map param */
const mapField = (key: string, label: string, types?: readonly string[]): CreateField => ({
  key,
  jsonPath: `params.${key}`,
  kind: 'ref',
  ref: 'texture',
  label,
  ...(types ? { shownWhen: (values: CreateValues) => isPlainType(values, types) } : {}),
});

const COLOR: CreateField = {
  key: 'color',
  jsonPath: 'params.color',
  kind: 'color',
  label: 'Colour',
  hint: 'Multiplies the map',
};

const PLAIN_FIELDS: readonly CreateField[] = [
  {
    key: 'plainType',
    jsonPath: 'type',
    kind: 'select',
    label: 'Type',
    options: [
      { value: 'STANDARD', label: 'Standard (PBR)' },
      { value: 'PHYSICAL', label: 'Physical (PBR, clearcoat, transmission, …)' },
      { value: 'LAMBERT', label: 'Lambert' },
      { value: 'PHONG', label: 'Phong' },
      { value: 'TOON', label: 'Toon' },
      { value: 'BASIC', label: 'Basic (unlit)' },
    ],
  },
  COLOR,
  mapField('map', 'Map'),
  mapField('normalMap', 'Normal map', LIT_TYPES),
  {
    key: 'roughness',
    jsonPath: 'params.roughness',
    kind: 'number',
    label: 'Roughness',
    min: 0,
    max: 1,
    step: 0.01,
    default: 1,
    shownWhen: (values) => isPlainType(values, PBR_TYPES),
  },
  {
    key: 'metalness',
    jsonPath: 'params.metalness',
    kind: 'number',
    label: 'Metalness',
    min: 0,
    max: 1,
    step: 0.01,
    shownWhen: (values) => isPlainType(values, PBR_TYPES),
  },
  mapField('roughnessMap', 'Roughness map', PBR_TYPES),
  mapField('metalnessMap', 'Metalness map', PBR_TYPES),
];

const TSL_FIELDS: readonly CreateField[] = [
  {
    key: 'nodeType',
    jsonPath: 'type',
    kind: 'select',
    label: 'Type',
    options: [
      { value: 'STANDARDNODEMATERIAL', label: 'Standard node (PBR)' },
      { value: 'PHYSICALNODEMATERIAL', label: 'Physical node' },
      { value: 'LAMBERTNODEMATERIAL', label: 'Lambert node' },
      { value: 'PHONGNODEMATERIAL', label: 'Phong node' },
      { value: 'TOONNODEMATERIAL', label: 'Toon node' },
      { value: 'BASICNODEMATERIAL', label: 'Basic node (unlit)' },
    ],
  },
  {
    key: 'tslSource',
    jsonPath: 'tslFile',
    kind: 'variant',
    label: 'TSL file',
    options: [
      { value: 'TEMPLATE', label: 'New file' },
      { value: 'FILE', label: 'Existing file' },
    ],
    variants: {
      TEMPLATE: [{ ...COLOR, jsonPath: 'inputs.color', hint: 'Its `color` input' }],
      FILE: [
        {
          key: 'tslFile',
          jsonPath: 'tslFile',
          kind: 'file',
          label: 'File',
          hint: 'A *.tsl.ts exporting setup (or socket functions) in the folder',
          extensions: ['.tsl.ts'],
          required: true,
        },
      ],
    },
  },
  {
    key: 'surface',
    jsonPath: 'inputs.surface',
    kind: 'ref',
    ref: 'textureSet',
    label: 'Surface',
    hint: 'A texture set as its `surface` input (a new file samples it, tinted by the colour)',
  },
];

/** A new file's template: the surface one when a set is picked */
const getTemplate = (values: MaterialCreateValues) =>
  values.surface ? 'tslSurfaceMaterial' : 'tslMaterial';

/** The plain material's `params` the form gives (a map only when picked) */
const toPlainParams = (values: MaterialCreateValues) => {
  const isLit = LIT_TYPES.includes(values.plainType);
  const isPbr = PBR_TYPES.includes(values.plainType);
  const maps = [
    ['map', values.map],
    ['normalMap', isLit ? values.normalMap : ''],
    ['roughnessMap', isPbr ? values.roughnessMap : ''],
    ['metalnessMap', isPbr ? values.metalnessMap : ''],
  ].filter(([, id]) => id);
  return {
    color: values.color,
    ...Object.fromEntries(maps),
    ...(isPbr ? { roughness: values.roughness, metalness: values.metalness } : {}),
  };
};

/** The params both families take: three's material base (`side` its number) */
const toBaseParams = (values: MaterialCreateValues) => ({
  ...(values.transparent ? { transparent: true } : {}),
  ...(values.side !== '0' ? { side: Number(values.side) } : {}),
});

/** A node material's JSON and its new TSL file's template write */
const toTslFiles = (values: MaterialCreateValues, jsonPath: string, folder: string, id: string) => {
  const isNew = values.tslSource === 'TEMPLATE';
  if (isNew && !TEMPLATE_VAR_PATTERN.test(id)) {
    throw new Error('a new TSL file’s material id has letters, digits and `_` only (no `-`)');
  }
  const tslPath = isNew ? `${folder}${id}.tsl.ts` : values.tslFile;
  const inputs = {
    ...(isNew ? { color: values.color } : {}),
    ...(values.surface ? { surface: { textureSet: values.surface } } : {}),
  };
  const params = toBaseParams(values);
  return [
    {
      path: jsonPath,
      json: {
        id,
        type: values.nodeType,
        tslFile: getTslFilePath(tslPath),
        ...(Object.keys(inputs).length ? { inputs } : {}),
        ...(Object.keys(params).length ? { params } : {}),
      },
    },
    ...(isNew ? [{ path: tslPath, template: getTemplate(values), vars: { TemplateId: id } }] : []),
  ];
};

/** The options' values of a select among the form's fields */
const getOptionValues = (fields: readonly CreateField[], key: string) => {
  const options = fields.find((field) => field.key === key)?.options;
  return (typeof options === 'function' ? options() : options ?? []).map((option) => option.value);
};

// p843 D8
/**
 * The form's values for a material type (the material editor's "New material" with its shown
 * material's type): its family and its type when the form offers it, else none.
 */
export const getMaterialCreatePreset = (type: string): CreateValues => {
  if (getOptionValues(TSL_FIELDS, 'nodeType').includes(type)) {
    return { family: 'TSL', nodeType: type };
  }
  if (getOptionValues(PLAIN_FIELDS, 'plainType').includes(type)) {
    return { family: 'PLAIN', plainType: type };
  }
  return {};
};

/** The Create dialog's form of a `*.material.json` (and a new `<id>.tsl.ts`). */
export const materialCreateForm: CreateFormDef<MaterialCreateValues> = {
  type: 'material',
  label: 'Material',
  group: 'TEXTURES_AND_MATERIALS',
  icon: 'material',
  // A merge material palette takes its ids from the materials' space
  idSpace: ['material', 'mergeMaterial'],
  suffix: '.material.json',
  schema: 'material',
  fields: [
    {
      key: 'family',
      jsonPath: 'type',
      kind: 'variant',
      label: 'Kind',
      options: [
        { value: 'PLAIN', label: 'Plain' },
        { value: 'TSL', label: 'TSL node' },
      ],
      variants: { PLAIN: PLAIN_FIELDS, TSL: TSL_FIELDS },
    },
    {
      key: 'transparent',
      jsonPath: 'params.transparent',
      kind: 'toggle',
      label: 'Transparent',
      hint: 'Sorted and blended (its opacity, its map’s alpha)',
    },
    {
      key: 'side',
      jsonPath: 'params.side',
      kind: 'select',
      label: 'Side',
      options: [
        { value: '0', label: 'Front' },
        { value: '1', label: 'Back' },
        { value: '2', label: 'Both' },
      ],
    },
  ],
  defaultFolder: (ctx) => ctx.sceneFolder ?? 'src/app/materials/',
  // The toolkit has a folder per material (its JSON and its TSL file)
  suggestedFolders: (ctx) => [
    'src/app/materials/',
    ...(ctx.id ? [`src/toolkit/materials/${ctx.id}/`] : []),
  ],
  toFiles: (values, ctx) => {
    const jsonPath = `${ctx.folder}${ctx.id}.material.json`;
    if (values.family === 'TSL') return toTslFiles(values, jsonPath, ctx.folder, ctx.id);
    return [
      {
        path: jsonPath,
        json: {
          id: ctx.id,
          type: values.plainType,
          params: { ...toPlainParams(values), ...toBaseParams(values) },
        },
      },
    ];
  },
  sceneList: 'materials',
};
