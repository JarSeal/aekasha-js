// The scene physics body's create form (p845 D6): an entry of the current scene JSON's
// `physicsBodies`, a body without a mesh (an invisible wall, a sensor, a trigger): its id, name,
// position and rotation, the body type and one collider with its sizes (no mesh gives them), its
// material, the sensor flag and its collision events. More colliders, the groups, a tier and world
// bounds are edited in the JSON.
// Pure (types, the schema's constants and the shared collider fields): the forms' test
// (`devTools/gather/createForms.test.ts`) runs it against the scene schema. `_dbg__PhysicsAPI.ts`
// registers it with the tab's id.
import type { CreateField, CreateSceneEntryFormDef } from '../../../debug/CreateForms';
import {
  getColliderMaterialFields,
  toColliderMaterial,
  type ColliderMaterialValues,
} from './_dbg__PhysicsColliderFields';

type Vec3 = { x: number; y: number; z: number };

/** The body form's values; the rotation in degrees */
type PhysicsBodyCreateValues = ColliderMaterialValues & {
  name: string;
  position: Vec3;
  rotation: Vec3;
  rigidType: 'FIXED' | 'DYNAMIC' | 'POS_BASED' | 'VELO_BASED';
  shape: 'BOX' | 'BALL' | 'CAPSULE' | 'CONE' | 'CYLINDER';
  hx: number;
  hy: number;
  hz: number;
  radius: number;
  halfHeight: number;
  collisionEvents: boolean;
};

const isZero = ({ x, y, z }: Vec3) => !x && !y && !z;

const DEG_TO_RAD = Math.PI / 180;

/** Why a size can't be written, or null: the schema's sizes are above 0 */
const validateSize = (value: unknown) => (Number(value) > 0 ? null : 'Above 0');

/** A size field of the collider, in metres */
const sizeField = (key: string, label: string): CreateField => ({
  key,
  jsonPath: `colliders.0.${key}`,
  kind: 'number',
  label,
  default: 0.5,
  min: 0,
  step: 0.05,
  validate: validateSize,
});

/** The shape's sizes as the JSON has them */
const toShapeSizes = (values: PhysicsBodyCreateValues) => {
  switch (values.shape) {
    case 'BOX':
      return { hx: values.hx, hy: values.hy, hz: values.hz };
    case 'BALL':
      return { radius: values.radius };
    default:
      return { halfHeight: values.halfHeight, radius: values.radius };
  }
};

type Obj = Record<string, unknown>;

const isObj = (value: unknown): value is Obj =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The scene lists whose entries make entities, and where each entry keeps its app id */
const APP_ID_KEYS: { [list: string]: readonly string[] } = {
  cameras: ['camProps', 'entityOpts'],
  lights: ['lightProps', 'entityOpts'],
  meshes: ['props', 'entityOpts'],
};

/**
 * The app ids the scene's other entities have (its cameras', lights' and meshes', its texts' and
 * placed decals' ids), from the scene as the development data has it: the spawn skips a body
 * whose id an entity has (a joint's `body1` would be ambiguous).
 */
const getSceneAppIds = (scene: Obj): string[] => {
  const ids: string[] = [];
  for (const [list, keys] of Object.entries(APP_ID_KEYS)) {
    const items = scene[list];
    if (!Array.isArray(items)) continue;
    for (const item of items) {
      // The props' app id, else the entity's
      const appId = keys
        .map((key) => {
          const holder: unknown = isObj(item) ? item[key] : undefined;
          return isObj(holder) ? holder.appId : undefined;
        })
        .find((one): one is string => typeof one === 'string');
      if (appId) ids.push(appId);
    }
  }
  for (const list of ['texts', 'decals']) {
    const items = scene[list];
    if (!Array.isArray(items)) continue;
    for (const item of items) if (isObj(item) && typeof item.id === 'string') ids.push(item.id);
  }
  return ids;
};

const SIZES = { hx: 'Half width (x)', hy: 'Half height (y)', hz: 'Half depth (z)' } as const;
/** A round shape's sizes: new descriptors for each variant (the dialog keys a field's control by
 * its descriptor; a shared key shares the value) */
const getRoundSizes = () => [
  sizeField('halfHeight', 'Half height (y)'),
  sizeField('radius', 'Radius'),
];

/** The Create dialog's form of a scene's `physicsBodies` entry. */
export const physicsBodyCreateForm: CreateSceneEntryFormDef<PhysicsBodyCreateValues> = {
  kind: 'SCENE_ENTRY',
  type: 'physicsBody',
  label: 'Physics body (no mesh)',
  group: 'PHYSICS',
  icon: 'rocket',
  entryList: 'physicsBodies',
  fields: [
    { key: 'name', kind: 'text', label: 'Name', hint: 'For debugging; the id without one' },
    { key: 'position', kind: 'vector3', label: 'Position' },
    { key: 'rotation', kind: 'vector3', label: 'Rotation (degrees)' },
    {
      key: 'rigidType',
      jsonPath: 'body',
      kind: 'select',
      label: 'Body type',
      default: 'FIXED',
      options: [
        { value: 'FIXED', label: 'Fixed' },
        { value: 'DYNAMIC', label: 'Dynamic' },
        { value: 'POS_BASED', label: 'Kinematic (position based)' },
        { value: 'VELO_BASED', label: 'Kinematic (velocity based)' },
      ],
    },
    {
      key: 'shape',
      jsonPath: 'colliders.0.type',
      kind: 'variant',
      label: 'Collider shape',
      options: [
        { value: 'BOX', label: 'Box' },
        { value: 'BALL', label: 'Ball' },
        { value: 'CAPSULE', label: 'Capsule' },
        { value: 'CONE', label: 'Cone' },
        { value: 'CYLINDER', label: 'Cylinder' },
      ],
      variants: {
        BOX: Object.entries(SIZES).map(([key, label]) => sizeField(key, label)),
        BALL: [sizeField('radius', 'Radius')],
        CAPSULE: getRoundSizes(),
        CONE: getRoundSizes(),
        CYLINDER: getRoundSizes(),
      },
    },
    ...getColliderMaterialFields('colliders.0'),
    {
      key: 'collisionEvents',
      jsonPath: 'colliders.0.enableCollisionActiveEvents',
      kind: 'toggle',
      label: 'Collision events (for a callback code sets)',
    },
  ],
  takenIds: getSceneAppIds,
  toEntry: (values, ctx) => ({
    id: ctx.id,
    ...(values.name.trim() ? { name: values.name.trim() } : {}),
    ...(isZero(values.position) ? {} : { position: values.position }),
    ...(isZero(values.rotation)
      ? {}
      : {
          rotation: {
            x: values.rotation.x * DEG_TO_RAD,
            y: values.rotation.y * DEG_TO_RAD,
            z: values.rotation.z * DEG_TO_RAD,
          },
        }),
    // No body is a fixed one (the schema's default)
    ...(values.rigidType === 'FIXED' ? {} : { body: { rigidType: values.rigidType } }),
    colliders: [
      {
        type: values.shape,
        ...toShapeSizes(values),
        ...toColliderMaterial(values),
        ...(values.collisionEvents ? { enableCollisionActiveEvents: true } : {}),
      },
    ],
  }),
};
