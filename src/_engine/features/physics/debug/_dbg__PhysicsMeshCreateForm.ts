// The physics mesh object's create form (p845 D6): the mesh form's fields (p843 D3) and a body
// with one collider in its `props.physics`: the body type, the shape (by default the geometry's
// own, read from the dev index's `geometryType`), friction, restitution, density and the sensor
// flag. The collider's sizes come from the geometry at the spawn, so the form has none. More
// colliders, the groups, a tier and world bounds are edited in the JSON.
// Pure (types and the mesh form's descriptor): the forms' test (`devTools/gather/createForms.test.ts`)
// runs it against the mesh schema. `_dbg__PhysicsAPI.ts` registers it with the tab's id.
import type { CreateContext, CreateField, CreateFileFormDef } from '../../../debug/CreateForms';
import {
  meshCreateForm,
  type MeshCreateValues,
} from '../../../kernel/mesh/debug/_dbg__MeshCreateForm';
import {
  getColliderMaterialFields,
  toColliderMaterial,
  type ColliderMaterialValues,
} from './_dbg__PhysicsColliderFields';

/** The collider shapes the form offers: the geometry's own, a primitive, or one built from the
 * geometry's triangles */
type PhysicsMeshShape =
  | 'GEOMETRY'
  | 'BOX'
  | 'BALL'
  | 'CAPSULE'
  | 'CONE'
  | 'CYLINDER'
  | 'TRIMESH'
  | 'CONVEXHULL';

/** The physics mesh form's values: the mesh form's and the body's */
type PhysicsMeshCreateValues = MeshCreateValues &
  ColliderMaterialValues & {
    rigidType: 'FIXED' | 'DYNAMIC' | 'POS_BASED' | 'VELO_BASED';
    shape: PhysicsMeshShape;
  };

/** A geometry type's collider shape, for the primitives a collider can follow */
const SHAPE_OF_GEOMETRY: { [geometryType: string]: PhysicsMeshShape | undefined } = {
  BOX: 'BOX',
  SPHERE: 'BALL',
  CAPSULE: 'CAPSULE',
  CONE: 'CONE',
  CYLINDER: 'CYLINDER',
};

/**
 * The shape "From the geometry" writes: the geometry JSON's primitive. Throws, naming the
 * geometry, for one that isn't a primitive or isn't in the index (an imported piece, a scene's
 * inline geometry): a shape has to be chosen. Before a geometry is picked, a box (the geometry's
 * own required error shows).
 */
const getGeometryShape = (geo: string, ctx: CreateContext): PhysicsMeshShape => {
  if (!geo) return 'BOX';
  const row = ctx.index.find((one) => one.type === 'geometry' && one.id === geo);
  const shape = row?.geometryType ? SHAPE_OF_GEOMETRY[row.geometryType] : undefined;
  if (shape) return shape;
  throw new Error(
    row
      ? `“${geo}” is a ${row.geometryType ?? 'non-primitive'} geometry, which no collider shape follows: choose a shape`
      : `“${geo}” isn’t a geometry JSON (an imported piece or an inline geometry): choose a shape`
  );
};

/** The JSON's `physics`: no `body` for a fixed one (the schema's default), the material values
 * that aren't the defaults */
const toPhysics = (values: PhysicsMeshCreateValues, ctx: CreateContext) => {
  const shape = values.shape === 'GEOMETRY' ? getGeometryShape(values.geo, ctx) : values.shape;
  const isFromGeometry = shape === 'TRIMESH' || shape === 'CONVEXHULL';
  return {
    ...(values.rigidType === 'FIXED' ? {} : { body: { rigidType: values.rigidType } }),
    colliders: [
      {
        type: shape,
        ...(isFromGeometry ? { fromGeometry: true } : {}),
        ...toColliderMaterial(values),
      },
    ],
  };
};

const PHYSICS_FIELDS: CreateField[] = [
  {
    key: 'rigidType',
    jsonPath: 'props.physics.body',
    kind: 'select',
    label: 'Body type',
    default: 'DYNAMIC',
    options: [
      { value: 'DYNAMIC', label: 'Dynamic' },
      { value: 'FIXED', label: 'Fixed' },
      { value: 'POS_BASED', label: 'Kinematic (position based)' },
      { value: 'VELO_BASED', label: 'Kinematic (velocity based)' },
    ],
  },
  {
    key: 'shape',
    jsonPath: 'props.physics.colliders',
    kind: 'select',
    label: 'Collider shape',
    hint: 'Its sizes come from the geometry. Trimesh and convex hull are built from its triangles',
    default: 'GEOMETRY',
    options: [
      { value: 'GEOMETRY', label: 'From the geometry (a primitive’s own shape)' },
      { value: 'BOX', label: 'Box' },
      { value: 'BALL', label: 'Ball' },
      { value: 'CAPSULE', label: 'Capsule' },
      { value: 'CONE', label: 'Cone' },
      { value: 'CYLINDER', label: 'Cylinder' },
      { value: 'TRIMESH', label: 'Trimesh (the triangles: best on a fixed body)' },
      { value: 'CONVEXHULL', label: 'Convex hull' },
    ],
  },
  ...getColliderMaterialFields('props.physics.colliders.0'),
];

/** The Create dialog's form of a `*.mesh.json` with a physics body. */
export const physicsMeshCreateForm: CreateFileFormDef<PhysicsMeshCreateValues> = {
  ...(meshCreateForm as unknown as CreateFileFormDef<PhysicsMeshCreateValues>),
  type: 'physicsMesh',
  label: 'Physics mesh object',
  group: 'PHYSICS',
  icon: 'rocketTakeoff',
  fields: [...meshCreateForm.fields, ...PHYSICS_FIELDS],
  toFiles: (values, ctx) => {
    const [mesh, ...rest] = meshCreateForm.toFiles(values, ctx);
    const json = (mesh as { json: { props: Record<string, unknown> } }).json;
    return [
      { ...mesh, json: { ...json, props: { ...json.props, physics: toPhysics(values, ctx) } } },
      ...rest,
    ];
  },
};
