import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

const logged = vi.hoisted(() => ({ errors: [] as string[] }));
vi.mock(import('../physics/PhysicsEntity'), async (importOriginal) => ({
  ...(await importOriginal()),
  createPhysicsEntity: (async (props: { target: number }) => props.target) as never,
}));
vi.mock(import('../../utils/Logger'), async (importOriginal) => ({
  ...(await importOriginal()),
  lerror: (message: unknown) => void logged.errors.push(String(message)),
}));

import * as THREE from 'three/webgpu';
import { ECSWorld } from '../../kernel/ecs/ECS';
import { ComponentType } from '../../kernel/ecs/ECSCoreComponents';
import { getEventChannel, onEvent } from '../../kernel/events/EventChannel';
import type { FeatureContext } from '../../kernel/init/Features';
import { setPresentationStepSource } from '../../kernel/loop/PresentationClock';
import { createCharacter, installCharacters, onLocomotionStateChange } from './Character';
import { characterStepEventSystem, emitLocomotionStateChange } from './CharacterEvents';
import { createCharacterStepEvents, pushCharacterStepEvent } from './CharacterStepEvents';
import type { CharacterObject, CharacterStepEvents } from './CharacterTypes';

let world: ECSWorld;
beforeAll(() => {
  world = new ECSWorld({ applyGlobalPlugins: false });
  installCharacters({
    registerComponentHooks: (type, hooks) => ECSWorld.registerComponentHooks(type, hooks),
    registerPlugin: () => {},
  } as Pick<FeatureContext, 'registerComponentHooks' | 'registerPlugin'> as FeatureContext);
});

const removers: (() => void)[] = [];
afterEach(() => {
  removers.splice(0).forEach((remove) => remove());
  world.clearWorld();
  setPresentationStepSource(null);
  logged.errors.length = 0;
});

/** A character with a step event ring on its controller's state */
const makeCharacter = async (id: string) => {
  const entityId = world.createEntity({ appId: id });
  const object = new THREE.Group();
  object.userData = { id, entityId };
  world.addComponent(entityId, ComponentType.OBJECT3D, { value: object, _lastVersion: -1 });
  const char = await createCharacter({
    id,
    visual: object,
    bodyKind: 'HUMANOID',
    physicsParams: { colliders: { type: 'BALL', radius: 0.5 } } as never,
  });
  const events = createCharacterStepEvents();
  char.controller = { state: { events } } as never;
  return { char, events };
};

describe('character.locomotionState', () => {
  it("tells onLocomotionStateChange its character's changes, a throw logged", async () => {
    const { char } = await makeCharacter('hero');
    const { char: other } = await makeCharacter('other');
    const calls: string[] = [];
    removers.push(
      onLocomotionStateChange('hero', () => {
        throw new Error('boom');
      }),
      onLocomotionStateChange('hero', (next, prev, c) => calls.push(`${c.id} ${prev}→${next}`))
    );
    emitLocomotionStateChange(char, 'WALK', 'IDLE');
    emitLocomotionStateChange(other, 'RUN', 'IDLE');
    expect(calls).toEqual(['hero IDLE→WALK']);
    expect(logged.errors).toEqual(["Locomotion state listener of character 'hero' threw:"]);
  });

  it('removes its listeners with the character, and with the remover', async () => {
    const { char } = await makeCharacter('hero');
    const channel = getEventChannel('character.locomotionState');
    const remove = onLocomotionStateChange('hero', () => {});
    onLocomotionStateChange('hero', () => {});
    expect(channel.listenerCount).toBe(2);
    remove();
    expect(channel.listenerCount).toBe(1);
    world.deleteEntity(char.entityId);
    expect(channel.listenerCount).toBe(0);
  });
});

describe('character.stepEvent', () => {
  /** Records the told events: `id type@step speed`, with a shown step clock of `shown` (null: no
   * clock) */
  const listen = (opts?: { entityId?: number }) => {
    const told: string[] = [];
    removers.push(
      onEvent(
        getEventChannel('character.stepEvent'),
        ({ character, type, step, verticalSpeed }) =>
          told.push(`${character.id} ${type}@${step} ${verticalSpeed}`),
        opts
      )
    );
    return told;
  };
  let shown: number | null = null;
  const run = (step: number | null) => {
    shown = step;
    characterStepEventSystem(world);
  };
  const useClock = () =>
    setPresentationStepSource((_, out) => {
      if (shown === null) return false;
      out[0] = shown;
      return true;
    });

  it('tells an event once, when the bodies are shown at its step', async () => {
    useClock();
    const { events } = await makeCharacter('hero');
    const told = listen();
    run(4);
    pushCharacterStepEvent(events, 'TAKE_OFF', 5, 4, 'JUMP');
    pushCharacterStepEvent(events, 'LAND', 8, -6, 'JUMP');
    run(5.5);
    expect(told).toEqual([]);
    run(6);
    expect(told).toEqual(['hero TAKE_OFF@5 4']);
    run(8.5);
    expect(told).toEqual(['hero TAKE_OFF@5 4']);
    run(9);
    run(12);
    expect(told).toEqual(['hero TAKE_OFF@5 4', 'hero LAND@8 -6']);
  });

  it('tells them at once without a clock', async () => {
    const { events } = await makeCharacter('hero');
    const told = listen();
    run(null);
    pushCharacterStepEvent(events, 'STATE_ENTERED', 3, 0, 'WALK');
    run(null);
    expect(told).toEqual(['hero STATE_ENTERED@3 0']);
  });

  it("hears from its add on, a new character's from its start, an entity's own", async () => {
    useClock();
    const { char, events } = await makeCharacter('hero');
    pushCharacterStepEvent(events, 'LAND', 1, -2, 'IDLE');
    run(10);
    const told = listen();
    const own = listen({ entityId: char.entityId });
    run(10);
    expect(told).toEqual([]);
    const { events: newEvents } = await makeCharacter('newcomer');
    pushCharacterStepEvent(newEvents, 'TAKE_OFF', 9, 3, 'JUMP');
    pushCharacterStepEvent(events, 'TAKE_OFF', 9, 5, 'JUMP');
    run(10);
    expect(told.sort()).toEqual(['hero TAKE_OFF@9 5', 'newcomer TAKE_OFF@9 3']);
    expect(own).toEqual(['hero TAKE_OFF@9 5']);
  });

  it('tells what the ring still holds after a hitch', async () => {
    const { events } = await makeCharacter('hero');
    const told = listen();
    run(null);
    for (let step = 0; step < 20; step++) pushCharacterStepEvent(events, 'LAND', step, -1, 'IDLE');
    run(null);
    expect(told).toHaveLength(16);
    expect(told[0]).toBe('hero LAND@4 -1');
  });

  it('reads nothing while unheard', async () => {
    const { char } = await makeCharacter('hero');
    const read = vi.fn(() => createCharacterStepEvents());
    char.controller = {
      get state() {
        return { events: read() as CharacterStepEvents };
      },
    } as unknown as CharacterObject['controller'];
    run(null);
    expect(read).not.toHaveBeenCalled();
  });
});
