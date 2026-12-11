import { afterEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  isDebug: false,
  currentSceneId: null as string | null,
  loadingSceneId: null as string | null,
  warnings: [] as string[],
  errors: [] as unknown[][],
}));

vi.mock(import('../config/Config'), async (importOriginal) => ({
  ...(await importOriginal()),
  get IS_DEBUG_ENV() {
    return state.isDebug;
  },
}));
vi.mock(import('../scene/Scene'), () => ({
  getCurrentSceneId: () => state.currentSceneId,
  getLoadingSceneId: () => state.loadingSceneId,
}));
vi.mock(import('../../utils/Logger'), async (importOriginal) => ({
  ...(await importOriginal()),
  lwarn: (message: unknown) => void state.warnings.push(String(message)),
  lerror: (...data: unknown[]) => void state.errors.push(data),
}));

import { runSceneExitHooks } from '../scene/SceneHooks';
import {
  acquireEventStats,
  emitEvent,
  EVENT_STAT,
  getEventChannel,
  getEventChannels,
  getEventListenerSites,
  hasEventListeners,
  onEvent,
  releaseEventStats,
} from './EventChannel';

// Through 'aekasha' only: a second path to the interface drops the app's channels' keys
declare module 'aekasha' {
  interface EngineEventMap {
    'test.entity': { entityId: number; value: number };
    'test.plain': { value: number };
    'test.nested': { depth: number };
  }
}

const removers: (() => void)[] = [];
const listen: typeof onEvent = (...args) => {
  const remove = onEvent(...args);
  removers.push(remove);
  return remove;
};

afterEach(() => {
  removers.splice(0).forEach((remove) => remove());
  state.isDebug = false;
  state.currentSceneId = null;
  state.loadingSceneId = null;
  state.warnings.length = 0;
  state.errors.length = 0;
});

describe('event channels', () => {
  it('returns one handle per name, made on its first use', () => {
    const channel = getEventChannel('test.plain');
    expect(getEventChannel('test.plain')).toBe(channel);
    expect(channel.name).toBe('test.plain');
    expect(channel.domain).toBe('FRAME');
    expect(getEventChannels()).toContain(channel);
  });

  it("tells the channel's listeners in the order added, then the entity's", () => {
    const channel = getEventChannel('test.entity');
    const calls: string[] = [];
    listen(channel, () => calls.push('own:a'), { entityId: 3 });
    listen(channel, () => calls.push('a'));
    listen(channel, () => calls.push('own:b'), { entityId: 3 });
    listen(channel, () => calls.push('b'));
    emitEvent(channel, { entityId: 3, value: 1 });
    expect(calls).toEqual(['a', 'b', 'own:a', 'own:b']);
  });

  it("tells an entity's listener only its entity's events", () => {
    const channel = getEventChannel('test.entity');
    const values: number[] = [];
    listen(channel, ({ value }) => values.push(value), { entityId: 7 });
    emitEvent(channel, { entityId: 6, value: 1 });
    emitEvent(channel, { entityId: 7, value: 2 });
    expect(values).toEqual([2]);
  });

  it('takes an entityId only on a channel whose event has one', () => {
    const remove = onEvent(getEventChannel('test.plain'), () => {}, {
      // @ts-expect-error -- test.plain's event has no entityId
      entityId: 1,
    });
    remove();
  });

  it('counts a listener added or removed during a dispatch from the next one', () => {
    const channel = getEventChannel('test.plain');
    const calls: string[] = [];
    let removeB = () => {};
    listen(channel, ({ value }) => {
      calls.push(`a${value}`);
      if (value === 1) {
        removeB();
        listen(channel, ({ value: v }) => calls.push(`c${v}`));
      }
    });
    removeB = listen(channel, ({ value }) => calls.push(`b${value}`));
    emitEvent(channel, { value: 1 });
    emitEvent(channel, { value: 2 });
    expect(calls).toEqual(['a1', 'b1', 'a2', 'c2']);
  });

  it("nests a listener's emit, warning once over 8 deep in the debug env", () => {
    state.isDebug = true;
    const channel = getEventChannel('test.nested');
    const depths: number[] = [];
    listen(channel, ({ depth }) => {
      depths.push(depth);
      if (depth < 10) emitEvent(channel, { depth: depth + 1 });
    });
    emitEvent(channel, { depth: 1 });
    emitEvent(channel, { depth: 1 });
    expect(depths).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(state.warnings).toHaveLength(1);
    expect(state.warnings[0]).toContain("'test.nested'");
  });

  it('removes a listener once, however often its remover is called', () => {
    const channel = getEventChannel('test.entity');
    const remove = onEvent(channel, () => {}, { entityId: 2 });
    const removeOther = listen(channel, () => {});
    expect(hasEventListeners(channel)).toBe(true);
    remove();
    remove();
    expect(channel.listenerCount).toBe(1);
    expect(channel.entityListeners.size).toBe(0);
    removeOther();
    expect(hasEventListeners(channel)).toBe(false);
  });

  it('removes an untilSceneExit listener at its scene exit, a failed load included', () => {
    const channel = getEventChannel('test.plain');
    const calls: string[] = [];
    state.currentSceneId = 'a';
    listen(channel, () => calls.push('a'), { untilSceneExit: true });
    listen(channel, () => calls.push('kept'));
    // Added by the next scene's code while it loads: the loading scene's
    state.loadingSceneId = 'b';
    listen(channel, () => calls.push('b'), { untilSceneExit: true });
    runSceneExitHooks('a');
    emitEvent(channel, { value: 1 });
    expect(calls).toEqual(['kept', 'b']);
    // A failed load runs the exit hooks with its own id
    runSceneExitHooks('b');
    emitEvent(channel, { value: 2 });
    expect(calls).toEqual(['kept', 'b', 'kept']);
  });

  it('removes an untilSceneExit listener added before any scene at the first load', () => {
    const channel = getEventChannel('test.plain');
    listen(channel, () => {}, { untilSceneExit: true });
    runSceneExitHooks(undefined);
    expect(hasEventListeners(channel)).toBe(false);
  });

  it('calls nothing and counts nothing while unheard', () => {
    state.isDebug = true;
    const channel = getEventChannel('test.plain');
    acquireEventStats();
    expect(hasEventListeners(channel)).toBe(false);
    emitEvent(channel, { value: 1 });
    expect([...channel.stats]).toEqual([0, 0, 0]);
    releaseEventStats();
  });

  it('counts the emits and calls only while the stats are held, from zero', () => {
    state.isDebug = true;
    const channel = getEventChannel('test.entity');
    listen(channel, () => {});
    listen(channel, () => {}, { entityId: 1 });
    emitEvent(channel, { entityId: 1, value: 0 });
    expect([...channel.stats]).toEqual([0, 0, 0]);
    acquireEventStats();
    emitEvent(channel, { entityId: 1, value: 0 });
    emitEvent(channel, { entityId: 2, value: 0 });
    expect(channel.stats[EVENT_STAT.EMITTED]).toBe(2);
    expect(channel.stats[EVENT_STAT.TOLD]).toBe(3);
    releaseEventStats();
    emitEvent(channel, { entityId: 1, value: 0 });
    expect(channel.stats[EVENT_STAT.EMITTED]).toBe(2);
    acquireEventStats();
    expect([...channel.stats]).toEqual([0, 0, 0]);
    releaseEventStats();
  });

  it('times the listeners while the stats are held', () => {
    state.isDebug = true;
    const channel = getEventChannel('test.plain');
    let now = 100;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
    listen(channel, () => {
      now += 2.5;
    });
    acquireEventStats();
    emitEvent(channel, { value: 0 });
    emitEvent(channel, { value: 1 });
    expect(channel.stats[EVENT_STAT.MS]).toBeCloseTo(5);
    releaseEventStats();
    clock.mockRestore();
  });

  it('keeps where each listener was added in the debug env only, until removed', () => {
    const channel = getEventChannel('test.entity');
    const listener = () => {};
    listen(channel, listener);
    expect(getEventListenerSites(channel)).toEqual([]);
    state.isDebug = true;
    const remove = listen(channel, listener, { entityId: 3 });
    listen(channel, listener);
    const sites = getEventListenerSites(channel);
    expect(sites.map((s) => s.entityId)).toEqual([3, null]);
    expect(sites[0].listener).toBe(listener);
    expect(sites[0].site.stack).toContain('EventChannel.test.ts');
    remove();
    expect(getEventListenerSites(channel).map((s) => s.entityId)).toEqual([null]);
  });

  it('keeps its lists and maps over 10,000 emits', () => {
    const channel = getEventChannel('test.entity');
    let count = 0;
    listen(channel, () => count++);
    listen(channel, () => count++, { entityId: 5 });
    const { listeners, entityListeners } = channel;
    const own = entityListeners.get(5);
    const event = { entityId: 5, value: 0 };
    for (let i = 0; i < 10_000; i++) {
      event.value = i;
      emitEvent(channel, event);
    }
    expect(count).toBe(20_000);
    expect(channel.listeners).toBe(listeners);
    expect(channel.entityListeners).toBe(entityListeners);
    expect(entityListeners.size).toBe(1);
    expect(entityListeners.get(5)).toBe(own);
  });

  it("logs a listener's throw once in the debug env, with where it was added, and tells the rest", () => {
    state.isDebug = true;
    const channel = getEventChannel('test.entity');
    const told: string[] = [];
    const error = new Error('broken listener');
    const throwing = () => {
      told.push('throwing');
      throw error;
    };
    listen(channel, throwing);
    listen(channel, () => void told.push('next'));
    listen(channel, throwing, { entityId: 4 });
    listen(channel, () => void told.push('entity next'), { entityId: 4 });
    emitEvent(channel, { entityId: 4, value: 0 });
    emitEvent(channel, { entityId: 4, value: 1 });
    expect(told).toEqual([
      'throwing',
      'next',
      'throwing',
      'entity next',
      'throwing',
      'next',
      'throwing',
      'entity next',
    ]);
    // Once per listener (its own site and its entity's), each with the channel and the site
    expect(state.errors).toHaveLength(2);
    const [message, logged, , site] = state.errors[0];
    expect(message).toContain("'test.entity'");
    expect(logged).toBe(error);
    expect((site as Error).stack).toContain('EventChannel.test.ts');
    const sites = getEventListenerSites(channel);
    expect(sites.map((s) => s.throws)).toEqual([2, 0, 2, 0]);
  });

  it('logs a throw of a listener added outside the debug env once, without a site', () => {
    const channel = getEventChannel('test.plain');
    const throwing = () => {
      throw new Error('broken');
    };
    listen(channel, throwing);
    state.isDebug = true;
    emitEvent(channel, { value: 0 });
    emitEvent(channel, { value: 1 });
    expect(state.errors).toHaveLength(1);
    expect(state.errors[0][3]).toBe('unknown');
  });

  it("lets a listener's throw reach the emitter outside the debug env, the rest untold", () => {
    const channel = getEventChannel('test.plain');
    let isNextTold = false;
    listen(channel, () => {
      throw new Error('broken');
    });
    listen(channel, () => {
      isNextTold = true;
    });
    expect(() => emitEvent(channel, { value: 0 })).toThrow('broken');
    expect(isNextTold).toBe(false);
    expect(state.errors).toEqual([]);
  });
});
