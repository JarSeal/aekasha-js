// The geometry's create form (p843 D3): a primitive (box, sphere, cylinder, capsule, cone) with
// its size and segments, or `MERGED`: its parts (a geometry or an imported piece each, with its
// transform and material slot) and their groups. The angles (`phiStart`, `thetaLength`, …), a
// part's `quaternion` and `key`, and the merge's `attributes` and `indexed` are edited in the
// JSON. Each type's fields have keys of their own (`boxHeight`, `sphereRadius`), since three's
// defaults differ between them (a sphere's 16 height segments, a box's 1). "Add to scene" also
// lists a merged geometry's parts (their geometries or imports), which the scene must list too.
// Pure (types and the dialog's scene refs helper): the forms' test
// (`devTools/gather/createForms.test.ts`) runs it against the geometry schema.
// `_dbg__Assets.ts` registers it with the Assets tab's id.
import type {
  CreateContext,
  CreateField,
  CreateFormDef,
  CreateSceneRef,
  CreateValues,
} from '../../../debug/CreateForms';
import { getGeometrySceneRefs } from '../../../debug/create/_dbg__CreateFiles';

/** The primitive types the form offers */
type PrimitiveType = 'BOX' | 'SPHERE' | 'CYLINDER' | 'CAPSULE' | 'CONE';

type Vector = { x: number; y: number; z: number };

/** A merged geometry's part's values: the rotation in degrees */
type MergedPartValues = {
  geo: string;
  position: Vector;
  rotation: Vector;
  scale: Vector;
  materialSlot: number;
};

/** The geometry form's values: the type, each primitive's params by its own keys, and a merged
 * geometry's parts and groups */
type GeometryCreateValues = {
  type: PrimitiveType | 'MERGED';
  parts: MergedPartValues[];
  groups: 'NONE' | 'BY_SLOT';
} & CreateValues;

const PARAMS_PATH = 'geoProps.params.';

/** Why a material slot can't be written, or null */
const validateSlot = (value: unknown) =>
  Number.isInteger(value) && (value as number) >= 0 ? null : 'A whole number, 0 or more';

/** Why a segment count can't be written, or null */
const validateSegments = (value: unknown) =>
  Number.isInteger(value) && (value as number) >= 1 ? null : 'A whole number, 1 or more';

/** A size param of a type: its form key is the type's prefix and the param's name */
const size = (prefix: string, param: string, label: string, value = 1): CreateField => ({
  key: `${prefix}${param[0].toUpperCase()}${param.slice(1)}`,
  jsonPath: `${PARAMS_PATH}${param}`,
  kind: 'number',
  label,
  min: 0,
  step: 0.1,
  default: value,
});

/** A segment count param of a type, three's default its default */
const segments = (prefix: string, param: string, label: string, value: number): CreateField => ({
  ...size(prefix, param, label, value),
  min: 1,
  step: 1,
  validate: validateSegments,
});

/** An open-ended toggle (a cylinder's, a cone's) */
const openEnded = (prefix: string): CreateField => ({
  key: `${prefix}OpenEnded`,
  jsonPath: `${PARAMS_PATH}openEnded`,
  kind: 'toggle',
  label: 'Open ended',
  hint: 'Without its end caps',
});

const VARIANTS: Record<PrimitiveType, readonly CreateField[]> = {
  BOX: [
    size('box', 'width', 'Width (x)'),
    size('box', 'height', 'Height (y)'),
    size('box', 'depth', 'Depth (z)'),
    segments('box', 'widthSegments', 'Width segments', 1),
    segments('box', 'heightSegments', 'Height segments', 1),
    segments('box', 'depthSegments', 'Depth segments', 1),
  ],
  SPHERE: [
    size('sphere', 'radius', 'Radius'),
    segments('sphere', 'widthSegments', 'Width segments', 32),
    segments('sphere', 'heightSegments', 'Height segments', 16),
  ],
  CYLINDER: [
    size('cylinder', 'radiusTop', 'Top radius'),
    size('cylinder', 'radiusBottom', 'Bottom radius'),
    size('cylinder', 'height', 'Height (y)'),
    segments('cylinder', 'radialSegments', 'Radial segments', 32),
    segments('cylinder', 'heightSegments', 'Height segments', 1),
    openEnded('cylinder'),
  ],
  CAPSULE: [
    size('capsule', 'radius', 'Radius'),
    { ...size('capsule', 'height', 'Middle height'), hint: 'Between the end caps' },
    segments('capsule', 'capSegments', 'Cap segments', 4),
    segments('capsule', 'radialSegments', 'Radial segments', 8),
    segments('capsule', 'heightSegments', 'Height segments', 1),
  ],
  CONE: [
    size('cone', 'radius', 'Base radius'),
    size('cone', 'height', 'Height (y)'),
    segments('cone', 'radialSegments', 'Radial segments', 32),
    segments('cone', 'heightSegments', 'Height segments', 1),
    openEnded('cone'),
  ],
};

// p843 D3
/** A merged geometry's fields: its parts and their groups */
const MERGED_FIELDS: readonly CreateField[] = [
  {
    key: 'parts',
    jsonPath: `${PARAMS_PATH}parts`,
    kind: 'records',
    label: 'Parts',
    itemLabel: 'Part',
    hint: 'In the merged order: one draw for all of them',
    min: 1,
    itemFields: [
      {
        key: 'geo',
        kind: 'ref',
        ref: 'geometry',
        label: 'Geometry',
        hint: 'A geometry (not a merged one), or an imported piece typed as <importId>/<node>',
        required: true,
      },
      { key: 'position', kind: 'vector3', label: 'Position' },
      { key: 'rotation', kind: 'vector3', label: 'Rotation (°)', hint: 'Euler XYZ, in degrees' },
      {
        key: 'scale',
        kind: 'vector3',
        label: 'Scale',
        hint: 'A negative component mirrors the part',
        default: { x: 1, y: 1, z: 1 },
      },
      {
        key: 'materialSlot',
        kind: 'number',
        label: 'Material slot',
        hint: 'Its group’s material index, with Groups “By slot”',
        min: 0,
        step: 1,
        validate: validateSlot,
      },
    ],
  },
  {
    key: 'groups',
    jsonPath: `${PARAMS_PATH}groups`,
    kind: 'select',
    label: 'Groups',
    hint: 'By slot: a geometry group per material slot, for a material array',
    options: [
      { value: 'NONE', label: 'None (one group)' },
      { value: 'BY_SLOT', label: 'By slot' },
    ],
  },
];

/** A type's params as the JSON has them, each by its name in the schema (`openEnded` only when on) */
const toParams = (values: GeometryCreateValues & { type: PrimitiveType }) =>
  Object.fromEntries(
    VARIANTS[values.type]
      .filter((field) => field.kind !== 'toggle' || values[field.key])
      .map((field) => [(field.jsonPath ?? '').slice(PARAMS_PATH.length), values[field.key]])
  );

const DEG_TO_RAD = Math.PI / 180;

const isVector = (vector: Vector, value: number) =>
  vector.x === value && vector.y === value && vector.z === value;

/** A part as the JSON has it: the defaults left out, the rotation in radians, the slot only with
 * groups by slot */
const toPart = (part: MergedPartValues, bySlot: boolean) => ({
  geo: part.geo,
  ...(isVector(part.position, 0) ? {} : { position: part.position }),
  ...(isVector(part.rotation, 0)
    ? {}
    : {
        rotation: {
          x: part.rotation.x * DEG_TO_RAD,
          y: part.rotation.y * DEG_TO_RAD,
          z: part.rotation.z * DEG_TO_RAD,
        },
      }),
  ...(isVector(part.scale, 1) ? {} : { scale: part.scale }),
  ...(bySlot && part.materialSlot ? { materialSlot: part.materialSlot } : {}),
});

/** The geometry's props as the JSON has them */
const toGeoProps = (values: GeometryCreateValues) => {
  if (values.type !== 'MERGED') {
    return { type: values.type, params: toParams({ ...values, type: values.type }) };
  }
  const bySlot = values.groups === 'BY_SLOT';
  return {
    type: 'MERGED',
    params: {
      parts: values.parts.map((part) => toPart(part, bySlot)),
      ...(bySlot ? { groups: 'BY_SLOT' } : {}),
    },
  };
};

/** The assets a scene lists for a merged geometry: its parts' geometries and imports, once each */
const getSceneRefs = (values: GeometryCreateValues, ctx: CreateContext): CreateSceneRef[] =>
  values.type === 'MERGED'
    ? values.parts.flatMap((part) => getGeometrySceneRefs(part.geo, ctx.index))
    : [];

/** The Create dialog's form of a `*.geometry.json`: a primitive or merged parts. */
export const geometryCreateForm: CreateFormDef<GeometryCreateValues> = {
  type: 'geometry',
  label: 'Geometry',
  group: 'GEOMETRY_AND_MESHES',
  icon: 'geometry',
  idSpace: 'geometry',
  suffix: '.geometry.json',
  schema: 'geometry',
  fields: [
    {
      key: 'type',
      jsonPath: 'geoProps.type',
      kind: 'variant',
      label: 'Type',
      options: [
        { value: 'BOX', label: 'Box' },
        { value: 'SPHERE', label: 'Sphere' },
        { value: 'CYLINDER', label: 'Cylinder' },
        { value: 'CAPSULE', label: 'Capsule' },
        { value: 'CONE', label: 'Cone' },
        { value: 'MERGED', label: 'Merged parts' },
      ],
      variants: { ...VARIANTS, MERGED: MERGED_FIELDS },
    },
  ],
  defaultFolder: (ctx) => ctx.sceneFolder ?? 'src/app/geometries/',
  suggestedFolders: () => ['src/app/geometries/'],
  // The id is the file's name (the geometry's `id` default)
  toFiles: (values, ctx) => [
    {
      path: `${ctx.folder}${ctx.id}.geometry.json`,
      json: { geoProps: toGeoProps(values) },
    },
  ],
  // A scene lists the geometries its meshes name: the gather doesn't add them, nor a merged one's
  // parts
  sceneList: 'geometries',
  sceneRefs: getSceneRefs,
};
