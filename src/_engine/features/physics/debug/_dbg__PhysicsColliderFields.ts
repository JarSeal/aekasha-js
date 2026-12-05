// The collider fields physics' create forms share (p845 D6): friction, restitution, density and
// the sensor flag, each written only off its default, under a form's collider path (a mesh's
// `props.physics.colliders.0`, a scene body's `colliders.0`). Pure: the forms' test runs it.
import type { CreateField, CreateValues } from '../../../debug/CreateForms';

/** The collider's material defaults (Rapier's): a value equal to one isn't written */
export const COLLIDER_DEFAULTS = { friction: 0.5, restitution: 0, density: 1 } as const;

/** The shared fields' values */
export type ColliderMaterialValues = {
  friction: number;
  restitution: number;
  density: number;
  isSensor: boolean;
};

/**
 * The material and sensor fields of a form's one collider.
 * @param colliderPath the collider's path in the form's JSON (`colliders.0`), for schema issues
 */
export const getColliderMaterialFields = (colliderPath: string): CreateField[] => [
  {
    key: 'friction',
    jsonPath: `${colliderPath}.friction`,
    kind: 'number',
    label: 'Friction',
    default: COLLIDER_DEFAULTS.friction,
    min: 0,
    step: 0.05,
  },
  {
    key: 'restitution',
    jsonPath: `${colliderPath}.restitution`,
    kind: 'number',
    label: 'Restitution (bounce)',
    default: COLLIDER_DEFAULTS.restitution,
    min: 0,
    step: 0.05,
  },
  {
    key: 'density',
    jsonPath: `${colliderPath}.density`,
    kind: 'number',
    label: 'Density',
    default: COLLIDER_DEFAULTS.density,
    min: 0,
    step: 0.1,
  },
  {
    key: 'isSensor',
    jsonPath: `${colliderPath}.isSensor`,
    kind: 'toggle',
    label: 'Sensor (detects overlaps, doesn’t collide)',
  },
];

/** The collider's material and sensor fields as the JSON has them: the values off their defaults */
export const toColliderMaterial = (values: ColliderMaterialValues & CreateValues) => ({
  ...(values.friction !== COLLIDER_DEFAULTS.friction ? { friction: values.friction } : {}),
  ...(values.restitution !== COLLIDER_DEFAULTS.restitution
    ? { restitution: values.restitution }
    : {}),
  ...(values.density !== COLLIDER_DEFAULTS.density ? { density: values.density } : {}),
  ...(values.isSensor ? { isSensor: true } : {}),
});
