// p845 D4: a scene's `joints`, between bodies named by app id (a mesh's or a `physicsBodies`
// entry's), made by physics' `entered` hook after it has settled the load's bodies and before it
// releases stepping, so the scene's first step already has them. A lazy chunk: physics'
// `assetsLoaded` hook loads it for a scene that has them.

import { getECSWorld } from '../../kernel/ecs/ECS';
import type { SceneData } from '../../kernel/scene/Scene';
import { lerror } from '../../utils/Logger';
import { getPhysicsEntityBody } from './PhysicsEntity';
import { createJoint } from './PhysicsJoints';
import { createMultibodyJoint } from './PhysicsMultibodyJoints';
import type { SceneJointDef } from './PhysicsSchema';
import type { PhysRotation, PhysVector } from './types/PhysicsCommonTypes';
import {
  JointAxesMask,
  type JointAPI,
  type JointParams,
  type MultibodyJointAPI,
  type MultibodyJointParams,
} from './types/PhysicsJointTypes';

const copyVector = ({ x, y, z }: PhysVector): PhysVector => ({ x, y, z });
const copyRotation = ({ x, y, z, w }: PhysRotation): PhysRotation => ({ x, y, z, w });

/** A GENERIC joint's locked axes as `JointAxesMask`'s bits */
const toAxesMask = (axesMask: number | readonly (keyof typeof JointAxesMask)[]) =>
  typeof axesMask === 'number'
    ? axesMask
    : axesMask.reduce((mask, name) => mask | JointAxesMask[name], 0);

/**
 * A scene joint's data as `createJoint`'s params: its anchors at the bodies' origins and a
 * `FIXED` joint's frames unrotated unless given, a `GENERIC` joint's axis names as
 * `JointAxesMask`'s bits. Fresh objects: the scene's data is reused on every visit.
 * @internal
 */
export const toSceneJointParams = (
  def: SceneJointDef,
  body1Id: number,
  body2Id: number
): JointParams => {
  const common = {
    body1Id,
    body2Id,
    anchor1: def.anchor1 ? copyVector(def.anchor1) : { x: 0, y: 0, z: 0 },
    anchor2: def.anchor2 ? copyVector(def.anchor2) : { x: 0, y: 0, z: 0 },
    ...(def.wakeUp !== undefined && { wakeUp: def.wakeUp }),
    ...(def.userData && { userData: { ...def.userData } }),
  };
  switch (def.type) {
    case 'FIXED':
      return {
        ...common,
        type: 'FIXED',
        frame1: def.frame1 ? copyRotation(def.frame1) : { x: 0, y: 0, z: 0, w: 1 },
        frame2: def.frame2 ? copyRotation(def.frame2) : { x: 0, y: 0, z: 0, w: 1 },
      };
    case 'REVOLUTE':
    case 'PRISMATIC':
      return { ...common, type: def.type, axis: copyVector(def.axis) };
    case 'SPHERICAL':
      return { ...common, type: 'SPHERICAL' };
    case 'ROPE':
      return { ...common, type: 'ROPE', length: def.length };
    case 'SPRING':
      return {
        ...common,
        type: 'SPRING',
        restLength: def.restLength,
        stiffness: def.stiffness,
        damping: def.damping,
      };
    case 'GENERIC':
      return {
        ...common,
        type: 'GENERIC',
        axis: copyVector(def.axis),
        axesMask: toAxesMask(def.axesMask),
      };
  }
};

/** What `createJoint` can't take: contacts, and an impulse hinge's or slider's limits and motor */
const applyJointSettings = (joint: JointAPI | MultibodyJointAPI, def: SceneJointDef) => {
  if (joint.isBeingDeleted) return;
  if (def.contactsEnabled !== undefined) joint.setContactsEnabled(def.contactsEnabled);
  if (def.kind !== 'IMPULSE' || (def.type !== 'REVOLUTE' && def.type !== 'PRISMATIC')) return;
  const impulseJoint = joint as JointAPI;
  if (def.limits) impulseJoint.setLimits(def.limits.min, def.limits.max);
  const motor = def.motor;
  if (!motor) return;
  if (motor.model) impulseJoint.configureMotorModel(motor.model);
  impulseJoint.configureMotor(
    motor.targetPos ?? 0,
    motor.targetVel ?? 0,
    motor.stiffness ?? 0,
    motor.damping ?? 0
  );
};

/** The body id of the default world's entity with the app id, or a reason it has none */
const findBodyId = (appId: string): number | string => {
  const world = getECSWorld();
  const entityId = world.getEntityIdByAppId(appId);
  if (entityId === undefined) return `no entity has the app id "${appId}"`;
  const body = getPhysicsEntityBody(world, entityId);
  return body ? body.id : `the entity "${appId}" has no physics body`;
};

/**
 * Makes a scene's `joints` between the default world's physics entities named by `body1` and
 * `body2` (app ids), in their order: each create starts at once, in the JSON's order on both
 * worker targets, then a joint's `contactsEnabled`, `limits` and `motor` are set as it resolves.
 * A joint whose app id names no entity, or an entity without a body, is logged naming the scene
 * and skipped; a create the backend refuses (a multibody loop, a child that isn't `DYNAMIC`) is
 * logged when it rejects.
 * @internal
 * @returns resolves once every joint is made or refused: physics' `entered` releases stepping
 * after it
 */
export const createSceneJointsAsync = async (
  sceneData: Pick<SceneData, 'id' | 'joints'>
): Promise<void> => {
  const defs = sceneData.joints;
  if (!defs?.length) return;
  const creates: Promise<void>[] = [];
  for (let i = 0; i < defs.length; i++) {
    const def = defs[i];
    const label = `The scene "${sceneData.id}"'s ${def.kind} joint ${def.id ? `"${def.id}"` : i} (${def.body1} – ${def.body2})`;
    const body1Id = findBodyId(def.body1);
    const body2Id = findBodyId(def.body2);
    if (typeof body1Id === 'string' || typeof body2Id === 'string') {
      const reasons = [body1Id, body2Id].filter((reason) => typeof reason === 'string');
      lerror(`${label} wasn't made: ${reasons.join(', and ')}.`);
      continue;
    }
    const params = toSceneJointParams(def, body1Id, body2Id);
    const create =
      def.kind === 'MULTIBODY'
        ? // The schema refuses a MULTIBODY joint of the other types
          createMultibodyJoint(params as MultibodyJointParams)
        : createJoint(params);
    creates.push(
      create.then(
        (joint) => applyJointSettings(joint, def),
        (err: unknown) => lerror(`${label} couldn't be made.`, err)
      )
    );
  }
  await Promise.all(creates);
};
