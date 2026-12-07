import * as THREE from 'three/webgpu';
import { describe, expect, it, vi } from 'vitest';

// The replace warning is a stand-in
const fns = vi.hoisted(() => ({ lwarn: vi.fn() }));
vi.mock(import('../../utils/Logger'), async (importOriginal) => ({
  ...(await importOriginal()),
  lwarn: fns.lwarn,
}));

import { HUMANOID_CAPSULE } from './CharacterBodyPlans';
import {
  getCharacterBodyPlanIds,
  getCharacterBodyPlanOrThrow,
  getCharacterVisualFactory,
  getCharacterVisualFactoryIds,
  registerCharacterBodyPlan,
  registerCharacterVisualFactory,
  unregisterCharacterBodyPlan,
  unregisterCharacterVisualFactory,
} from './CharacterRegistries';

describe('body plans', () => {
  it('are found by id, a replacement warned about', () => {
    registerCharacterBodyPlan('TEST_PLAN', HUMANOID_CAPSULE);
    expect(getCharacterBodyPlanIds()).toContain('TEST_PLAN');
    expect(getCharacterBodyPlanOrThrow('TEST_PLAN', 'c1')).toBe(HUMANOID_CAPSULE);
    registerCharacterBodyPlan('TEST_PLAN', HUMANOID_CAPSULE);
    expect(fns.lwarn).toHaveBeenCalledWith(
      expect.stringMatching(/replaced the body plan 'TEST_PLAN'/)
    );
    expect(unregisterCharacterBodyPlan('TEST_PLAN')).toBe(true);
    expect(unregisterCharacterBodyPlan('TEST_PLAN')).toBe(false);
  });

  it('throw on an unknown id, naming the character and the registered ones', () => {
    registerCharacterBodyPlan('TEST_KNOWN', HUMANOID_CAPSULE);
    expect(() => getCharacterBodyPlanOrThrow('NOPE', 'c2')).toThrow(
      /Unknown body plan 'NOPE' \(character 'c2'\)\. Registered: .*TEST_KNOWN/
    );
    unregisterCharacterBodyPlan('TEST_KNOWN');
  });
});

describe('visual factories', () => {
  it('are found by id and get their params and context', async () => {
    const root = new THREE.Group();
    const factory = vi.fn(async () => root);
    registerCharacterVisualFactory('TEST_VISUAL', factory);
    expect(getCharacterVisualFactoryIds()).toContain('TEST_VISUAL');
    const context = { characterId: 'c1', height: 1.6, radius: 0.5, sceneId: 's1' };
    expect(await getCharacterVisualFactory('TEST_VISUAL')!({ beak: '#333' }, context)).toBe(root);
    expect(factory).toHaveBeenCalledWith({ beak: '#333' }, context);
    expect(unregisterCharacterVisualFactory('TEST_VISUAL')).toBe(true);
    expect(getCharacterVisualFactory('TEST_VISUAL')).toBeUndefined();
  });
});
