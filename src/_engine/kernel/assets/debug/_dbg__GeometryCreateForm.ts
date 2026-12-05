// The geometry's create form (p843 D3): a primitive (box, sphere, cylinder, capsule, cone) with
// its size and segments; the angles (`phiStart`, `thetaLength`, …) are edited in the JSON. Each
// type's fields have keys of their own (`boxHeight`, `sphereRadius`), since three's defaults
// differ between them (a sphere's 16 height segments, a box's 1). Pure (types only): the forms'
// test (`devTools/gather/createForms.test.ts`) runs it against the geometry schema.
// `_dbg__Assets.ts` registers it with the Assets tab's id.
import type { CreateField, CreateFormDef, CreateValues } from '../../../debug/CreateForms';

/** The primitive types the form offers (`MERGED` is the JSON's) */
type PrimitiveType = 'BOX' | 'SPHERE' | 'CYLINDER' | 'CAPSULE' | 'CONE';

/** The geometry form's values: the type, and each type's params by its own keys */
type GeometryCreateValues = { type: PrimitiveType } & CreateValues;

const PARAMS_PATH = 'geoProps.params.';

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

/** A type's params as the JSON has them, each by its name in the schema (`openEnded` only when on) */
const toParams = (values: GeometryCreateValues) =>
  Object.fromEntries(
    VARIANTS[values.type]
      .filter((field) => field.kind !== 'toggle' || values[field.key])
      .map((field) => [(field.jsonPath ?? '').slice(PARAMS_PATH.length), values[field.key]])
  );

/** The Create dialog's form of a primitive `*.geometry.json`. */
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
      ],
      variants: VARIANTS,
    },
  ],
  defaultFolder: (ctx) => ctx.sceneFolder ?? 'src/app/geometries/',
  suggestedFolders: () => ['src/app/geometries/'],
  // The id is the file's name (the geometry's `id` default)
  toFiles: (values, ctx) => [
    {
      path: `${ctx.folder}${ctx.id}.geometry.json`,
      json: { geoProps: { type: values.type, params: toParams(values) } },
    },
  ],
  // A scene lists the geometries its meshes name: the gather doesn't add them
  sceneList: 'geometries',
};
