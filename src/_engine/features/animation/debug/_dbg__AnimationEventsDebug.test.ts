import { describe, expect, test } from 'vitest';
import * as THREE from 'three/webgpu';
import { DEFAULT_ECS_WORLD_ID, ECSWorld } from '../../../kernel/ecs/ECS';
import { ComponentType } from '../../../kernel/ecs/ECSCoreComponents';
import { getBoneWorldMatrix } from '../AnimationPlayer';
import type { AnimationNotifyEvent } from '../AnimationNotifies';
import { createGraphTestInstance } from '../graph/AnimGraphTestRig';
import {
  describeAnimationAction,
  describeAnimationClipEvent,
  describeAnimationNotify,
  getAnimationNotifyPosition,
} from './_dbg__AnimationEventsDebug';

// p379 Phase 3: the animation channels' debug descriptions (the Events tab's lines and marks)

const world = new ECSWorld({ id: DEFAULT_ECS_WORLD_ID, maxEntities: 8 });
const { id: entityId } = createGraphTestInstance(world);
const root = world.getComponent(entityId, ComponentType.OBJECT3D)!.value;
root.position.set(1, 2, 3);

const notify = (boneIndex: number, entity = entityId): AnimationNotifyEvent => ({
  notify: 'footL',
  notifyId: 0,
  time: 0.5,
  weight: 0.8,
  boneIndex,
  entityId: entity,
  importId: 'test',
  clip: 'walk',
});

describe("the animation channels' descriptions", () => {
  test("a notify's line names its bone when it has one", () => {
    expect(describeAnimationNotify(notify(3))).toBe('footL @leg · walk · 0.80');
    expect(describeAnimationNotify(notify(-1))).toBe('footL · walk · 0.80');
    expect(
      describeAnimationClipEvent({ type: 'LOOP', entityId, importId: 'test', clip: 'walk' })
    ).toBe('LOOP walk');
    expect(
      describeAnimationAction({
        type: 'START',
        entityId,
        action: 'fire',
        layer: 'upper',
        state: 'pistolFire',
      })
    ).toBe('START fire (upper · pistolFire)');
    expect(
      describeAnimationAction({ type: 'REFUSED', entityId, action: 'throw', layer: '', state: '' })
    ).toBe('REFUSED throw');
  });

  test("a notify is placed at its bone, else at the instance's root, and nowhere once gone", () => {
    const out = new THREE.Vector3();
    const bone = new THREE.Vector3().setFromMatrixPosition(
      getBoneWorldMatrix(entityId, 3, new THREE.Matrix4())!
    );
    expect(getAnimationNotifyPosition(notify(3), out)).toBe(true);
    expect(out.toArray()).toEqual(bone.toArray());
    expect(getAnimationNotifyPosition(notify(-1), out)).toBe(true);
    expect(out.toArray()).toEqual([1, 2, 3]);
    expect(getAnimationNotifyPosition(notify(3, entityId + 5), out)).toBe(false);
  });
});
