import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { DEFAULT_ECS_WORLD_ID, ECSWorld } from '../../kernel/ecs/ECS';
import { getEventChannel, onEvent } from '../../kernel/events/EventChannel';
import { getAnimationEventSink, runWithAnimationEventSink } from './AnimationEventSink';
import { registerClipNotifies, unregisterClipNotifies } from './AnimationNotifies';
import { playClip } from './AnimationPlayer';
import { animationSystem, setAnimationRuntime, untrackAnimationInstance } from './AnimationSystem';
import {
  defineAnimGraph,
  requestAnimationAction,
  setAnimationGraphAsync,
} from './graph/AnimGraphApi';
import {
  createGraphTestInstance,
  GRAPH_TEST_CLIPS,
  graphTestRuntime,
} from './graph/AnimGraphTestRig';

// p383 V8: an editor view's evaluation tells its own sink, never the suspended scene's listeners

const WALK = { importId: 'character', name: 'walk' };
const scene = new ECSWorld({ id: DEFAULT_ECS_WORLD_ID, maxEntities: 16 });
const preview = new ECSWorld({ id: 'sinkTest', applyGlobalPlugins: false, maxEntities: 16 });
let sceneEntity = -1;
let previewEntity = -1;

/** What a scene's listeners heard, and what the sink got */
let heard: string[] = [];
let taken: string[] = [];
const removers: (() => void)[] = [];

const sink = {
  clipEvent: vi.fn(({ type, entityId }) => void taken.push(`${type} ${entityId}`)),
  notify: vi.fn(({ notify, entityId }) => void taken.push(`${notify} ${entityId}`)),
  action: vi.fn(({ type, action }) => void taken.push(`${type} ${action}`)),
};

const listen = () => {
  removers.push(
    onEvent(getEventChannel('animation.clipEvent'), (e) => heard.push(`${e.type} ${e.entityId}`)),
    onEvent(getEventChannel('animation.notify'), (e) => heard.push(`${e.notify} ${e.entityId}`)),
    onEvent(getEventChannel('animation.action'), (e) => heard.push(`${e.type} ${e.action}`))
  );
};

const evaluatePreview = () => runWithAnimationEventSink(sink, () => animationSystem(preview, 0.5));

beforeEach(() => {
  setAnimationRuntime(graphTestRuntime);
  ({ id: sceneEntity } = createGraphTestInstance(scene));
  // Another id than the scene's
  preview.createEntity();
  ({ id: previewEntity } = createGraphTestInstance(preview));
  registerClipNotifies(WALK, [{ name: 'step', time: 0.1 }]);
  heard = [];
  taken = [];
  listen();
});

afterEach(() => {
  for (const remove of removers.splice(0)) remove();
  unregisterClipNotifies(WALK);
  // The test character is listed by hand, without the install's hooks
  untrackAnimationInstance(sceneEntity, scene);
  untrackAnimationInstance(previewEntity, preview);
  scene.clearWorld();
  preview.clearWorld();
});

describe('runWithAnimationEventSink', () => {
  test('gives the clip events and notifies to the sink, the listeners none', () => {
    playClip(previewEntity, 'walk', { world: preview });
    for (let i = 0; i < 3; i++) evaluatePreview();
    expect(heard).toEqual([]);
    expect(taken).toContain(`step ${previewEntity}`);
    expect(taken).toContain(`LOOP ${previewEntity}`);
  });

  test('without listeners the sink gets them all the same', () => {
    for (const remove of removers.splice(0)) remove();
    playClip(previewEntity, 'walk', { world: preview });
    evaluatePreview();
    expect(taken).toEqual([`step ${previewEntity}`]);
  });

  test("gives a graph's action events to the sink", async () => {
    const graph = defineAnimGraph({
      facts: { shoot: { type: 'TRIGGER' } },
      layers: [
        {
          name: 'base',
          entry: 'idle',
          states: [
            { name: 'idle', motion: { slot: 'idle' } },
            { name: 'shot', action: 'shoot', loop: 'ONCE', motion: { slot: 'jump' } },
          ],
          transitions: [{ from: 'idle', to: 'shot', when: 'shoot', duration: 0 }],
        },
      ],
    });
    const opts = { clips: GRAPH_TEST_CLIPS, world: preview };
    expect(await setAnimationGraphAsync(previewEntity, graph, opts)).toBe(true);
    evaluatePreview();
    requestAnimationAction(previewEntity, 'shoot', { world: preview });
    evaluatePreview();
    expect(taken).toContain('START shoot');
    expect(heard).toEqual([]);
  });

  test("the scene's own evaluation after it tells the listeners again", () => {
    playClip(previewEntity, 'walk', { world: preview });
    playClip(sceneEntity, 'walk');
    evaluatePreview();
    expect(getAnimationEventSink()).toBeNull();
    taken = [];
    animationSystem(scene, 0.5);
    expect(heard).toEqual([`step ${sceneEntity}`]);
    expect(taken).toEqual([]);
  });

  test('puts the sink before it back, when the evaluation throws too', () => {
    runWithAnimationEventSink(sink, () => {
      const inner = { ...sink };
      runWithAnimationEventSink(inner, () => expect(getAnimationEventSink()).toBe(inner));
      expect(getAnimationEventSink()).toBe(sink);
    });
    const fail = () => {
      throw new Error('evaluation');
    };
    expect(() => runWithAnimationEventSink(sink, fail)).toThrow('evaluation');
    expect(getAnimationEventSink()).toBeNull();
  });
});
