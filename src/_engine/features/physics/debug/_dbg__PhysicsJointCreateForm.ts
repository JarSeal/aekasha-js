// The scene joint's create form (p845 D6): an entry of the current scene JSON's `joints`: its id,
// kind (impulse or multibody), its two bodies by app id (pickers over the live physics entities
// with a fixed app id, a typed one kept), the anchors, the type and its fields (an axis; a rope's
// length; a spring's rest length, stiffness and damping; a generic joint's locked axes) and whether
// the two bodies collide; an impulse revolute or prismatic joint's limits and motor. A revolute
// joint's angles are degrees in the form (radians in the JSON). A fixed joint's frames are edited
// in the JSON.
// Pure (types and the schema's constants): the forms' test (`devTools/gather/createForms.test.ts`)
// runs it against the scene schema with a list of ids. `_dbg__PhysicsAPI.ts` registers it with the
// live registry's ids.
import type {
  CreateField,
  CreateSceneEntryFormDef,
  CreateValues,
} from '../../../debug/CreateForms';
import { JOINT_AXES, MULTIBODY_TYPES } from '../PhysicsSchema';

type Vec3 = { x: number; y: number; z: number };

type JointType = 'FIXED' | 'REVOLUTE' | 'PRISMATIC' | 'SPHERICAL' | 'ROPE' | 'SPRING' | 'GENERIC';

/** The joint form's values; a revolute joint's angles in degrees */
type PhysicsJointCreateValues = {
  jointKind: 'IMPULSE' | 'MULTIBODY';
  jointType: JointType;
  body1: string;
  body2: string;
  anchor1: Vec3;
  anchor2: Vec3;
  contactsEnabled: boolean;
  axis: Vec3;
  length: number;
  restLength: number;
  springStiffness: number;
  springDamping: number;
  axesMask: string[];
  limitsOn: boolean;
  angleMin: number;
  angleMax: number;
  distanceMin: number;
  distanceMax: number;
  motorOn: boolean;
  motorModel: 'ACCELERATION_BASED' | 'FORCE_BASED';
  targetAngle: number;
  targetAngleVel: number;
  targetDistance: number;
  targetSpeed: number;
  motorStiffness: number;
  motorDamping: number;
};

const DEG_TO_RAD = Math.PI / 180;

const isZero = ({ x, y, z }: Vec3) => !x && !y && !z;

const isImpulse = (values: CreateValues) => values.jointKind === 'IMPULSE';

const validateAxis = (value: unknown) => (isZero(value as Vec3) ? 'An axis isn’t 0, 0, 0' : null);

/** Why the type can't be the kind's, or null */
const validateType = (value: unknown, values: CreateValues) =>
  values.jointKind === 'MULTIBODY' && !MULTIBODY_TYPES.includes(String(value))
    ? `A multibody joint is ${MULTIBODY_TYPES.join(', ')}: make it an impulse joint`
    : null;

const validateBody2 = (value: unknown, values: CreateValues) =>
  value && value === values.body1 ? 'A joint joins two bodies: choose another' : null;

const axisField = (): CreateField => ({
  key: 'axis',
  kind: 'vector3',
  label: 'Axis (in the first body’s space)',
  default: { x: 0, y: 1, z: 0 },
  validate: validateAxis,
});

/** A number field */
const numberField = (
  key: string,
  jsonPath: string,
  label: string,
  more: Partial<CreateField> = {}
): CreateField => ({ key, jsonPath, kind: 'number', label, ...more });

/**
 * An impulse revolute or prismatic joint's limits and motor fields: new descriptors per type (the
 * dialog keys a control by its descriptor; a shared key shares the value).
 * @param isAngle a revolute joint's (degrees), else a prismatic one's (metres)
 */
const getUnitJointFields = (isAngle: boolean): CreateField[] => {
  const unit = isAngle ? '°' : 'm';
  const [min, max, target, targetVel] = isAngle
    ? ['angleMin', 'angleMax', 'targetAngle', 'targetAngleVel']
    : ['distanceMin', 'distanceMax', 'targetDistance', 'targetSpeed'];
  const isLimited = (values: CreateValues) => isImpulse(values) && values.limitsOn === true;
  const isMotored = (values: CreateValues) => isImpulse(values) && values.motorOn === true;
  return [
    {
      key: 'limitsOn',
      jsonPath: 'limits',
      kind: 'toggle',
      label: 'Limits',
      shownWhen: isImpulse,
    },
    numberField(min, 'limits.min', `Lower limit (${unit})`, {
      default: isAngle ? -45 : -1,
      shownWhen: isLimited,
    }),
    numberField(max, 'limits.max', `Upper limit (${unit})`, {
      default: isAngle ? 45 : 1,
      shownWhen: isLimited,
      validate: (value, values) =>
        Number(value) < Number(values[min]) ? 'Not below the lower limit' : null,
    }),
    { key: 'motorOn', jsonPath: 'motor', kind: 'toggle', label: 'Motor', shownWhen: isImpulse },
    {
      key: 'motorModel',
      jsonPath: 'motor.model',
      kind: 'select',
      label: 'Motor model',
      options: [
        { value: 'ACCELERATION_BASED', label: 'Acceleration based (whatever the bodies’ mass)' },
        { value: 'FORCE_BASED', label: 'Force based' },
      ],
      shownWhen: isMotored,
    },
    numberField(target, 'motor.targetPos', `Target position (${unit})`, { shownWhen: isMotored }),
    numberField(targetVel, 'motor.targetVel', `Target velocity (${unit}/s)`, {
      shownWhen: isMotored,
    }),
    numberField('motorStiffness', 'motor.stiffness', 'Stiffness (pulls to the position)', {
      min: 0,
      shownWhen: isMotored,
    }),
    numberField('motorDamping', 'motor.damping', 'Damping (pulls to the velocity)', {
      min: 0,
      shownWhen: isMotored,
    }),
  ];
};

/** A revolute or prismatic impulse joint's `limits` and `motor`, as the JSON has them */
const toUnitJointFields = (values: PhysicsJointCreateValues) => {
  if (values.jointKind !== 'IMPULSE') return {};
  const isAngle = values.jointType === 'REVOLUTE';
  const scale = isAngle ? DEG_TO_RAD : 1;
  const [min, max, targetPos, targetVel] = isAngle
    ? [values.angleMin, values.angleMax, values.targetAngle, values.targetAngleVel]
    : [values.distanceMin, values.distanceMax, values.targetDistance, values.targetSpeed];
  return {
    ...(values.limitsOn ? { limits: { min: min * scale, max: max * scale } } : {}),
    ...(values.motorOn
      ? {
          motor: {
            ...(values.motorModel === 'FORCE_BASED' ? { model: values.motorModel } : {}),
            ...(targetPos ? { targetPos: targetPos * scale } : {}),
            ...(targetVel ? { targetVel: targetVel * scale } : {}),
            ...(values.motorStiffness ? { stiffness: values.motorStiffness } : {}),
            ...(values.motorDamping ? { damping: values.motorDamping } : {}),
          },
        }
      : {}),
  };
};

/** The type's own fields, as the JSON has them */
const toTypeFields = (values: PhysicsJointCreateValues) => {
  switch (values.jointType) {
    case 'REVOLUTE':
    case 'PRISMATIC':
      return { axis: values.axis, ...toUnitJointFields(values) };
    case 'ROPE':
      return { length: values.length };
    case 'SPRING':
      return {
        restLength: values.restLength,
        stiffness: values.springStiffness,
        damping: values.springDamping,
      };
    case 'GENERIC':
      return { axis: values.axis, axesMask: values.axesMask };
    default:
      return {};
  }
};

/**
 * The Create dialog's form of a scene's `joints` entry.
 * @param getBodyIds the body pickers' options: the app ids of the physics entities there are now
 */
export const createPhysicsJointCreateForm = (
  getBodyIds: () => readonly string[]
): CreateSceneEntryFormDef<PhysicsJointCreateValues> => {
  const bodyOptions = () => getBodyIds().map((id) => ({ value: id, label: id }));
  return {
    kind: 'SCENE_ENTRY',
    type: 'physicsJoint',
    label: 'Joint',
    group: 'PHYSICS',
    icon: 'ecs',
    entryList: 'joints',
    fields: [
      {
        key: 'jointKind',
        jsonPath: 'kind',
        kind: 'variant',
        label: 'Kind',
        hint: 'Multibody: a chain solved without drift, body 1 the parent; no limits or motors',
        options: [
          { value: 'IMPULSE', label: 'Impulse' },
          { value: 'MULTIBODY', label: 'Multibody' },
        ],
      },
      {
        key: 'body1',
        kind: 'select',
        label: 'Body 1',
        hint: 'A mesh’s or a physics body’s app id',
        required: true,
        allowCustom: true,
        default: '',
        options: bodyOptions,
      },
      {
        key: 'body2',
        kind: 'select',
        label: 'Body 2',
        required: true,
        allowCustom: true,
        default: '',
        options: bodyOptions,
        validate: validateBody2,
      },
      { key: 'anchor1', kind: 'vector3', label: 'Anchor on body 1 (in its space)' },
      { key: 'anchor2', kind: 'vector3', label: 'Anchor on body 2 (in its space)' },
      {
        key: 'jointType',
        jsonPath: 'type',
        kind: 'variant',
        label: 'Type',
        default: 'REVOLUTE',
        options: [
          { value: 'FIXED', label: 'Fixed (no relative motion)' },
          { value: 'REVOLUTE', label: 'Revolute (a hinge)' },
          { value: 'PRISMATIC', label: 'Prismatic (a slider)' },
          { value: 'SPHERICAL', label: 'Spherical (a ball joint)' },
          { value: 'ROPE', label: 'Rope (at most a length apart)' },
          { value: 'SPRING', label: 'Spring' },
          { value: 'GENERIC', label: 'Generic (locked axes)' },
        ],
        validate: validateType,
        variants: {
          REVOLUTE: [axisField(), ...getUnitJointFields(true)],
          PRISMATIC: [axisField(), ...getUnitJointFields(false)],
          ROPE: [numberField('length', 'length', 'Length (m)', { default: 1, min: 0 })],
          SPRING: [
            numberField('restLength', 'restLength', 'Rest length (m)', { default: 1, min: 0 }),
            numberField('springStiffness', 'stiffness', 'Stiffness', { default: 10, min: 0 }),
            numberField('springDamping', 'damping', 'Damping', { default: 1, min: 0 }),
          ],
          GENERIC: [
            axisField(),
            {
              key: 'axesMask',
              kind: 'multiSelect',
              label: 'Locked axes (x along the axis)',
              required: true,
              options: JOINT_AXES.map((axis) => ({ value: axis, label: axis })),
            },
          ],
        },
      },
      {
        key: 'contactsEnabled',
        kind: 'toggle',
        label: 'The two bodies collide',
        default: true,
      },
    ],
    toEntry: (values, ctx) => ({
      id: ctx.id,
      kind: values.jointKind,
      type: values.jointType,
      body1: values.body1,
      body2: values.body2,
      ...(isZero(values.anchor1) ? {} : { anchor1: values.anchor1 }),
      ...(isZero(values.anchor2) ? {} : { anchor2: values.anchor2 }),
      ...toTypeFields(values),
      ...(values.contactsEnabled ? {} : { contactsEnabled: false }),
    }),
  };
};
