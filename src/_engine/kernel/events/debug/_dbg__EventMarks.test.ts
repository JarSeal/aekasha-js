import { afterEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  now: 0,
  draws: [] as { x: number; y: number; z: number; text: string; color: unknown }[],
  overlays: new Set<() => void>(),
  warnings: [] as string[],
}));

vi.mock(import('../../../debug/DebugText'), () => ({
  addDebugTextOverlay: (draw: () => void) => {
    state.overlays.add(draw);
    return () => void state.overlays.delete(draw);
  },
  drawDebugText: (position, text, opts) =>
    void state.draws.push({
      x: position.x,
      y: position.y,
      z: position.z,
      text,
      color: opts?.color,
    }),
  getDebugTextOffReason: () => null,
}));
vi.mock(import('../../../utils/StatsClock'), () => ({ readStatsClock: () => state.now }));
vi.mock(import('../../../utils/Logger'), async (importOriginal) => ({
  ...(await importOriginal()),
  lwarn: (message: unknown) => void state.warnings.push(String(message)),
}));

import { registerEventChannelDebug } from '../../../debug/EventChannelDebug';
import { emitEvent, getEventChannel, hasEventListeners } from '../EventChannel';
import {
  EVENT_MARK_MS,
  EVENT_MARKS_MAX,
  getMarkOffReason,
  setEventChannelsMarked,
  toMarkText,
} from './_dbg__EventMarks';

// Through 'aekasha' only: a second path to the interface drops the app's channels' keys
declare module 'aekasha' {
  interface EngineEventMap {
    'marksTest.step': { entityId: number; x: number; foot: string };
    'marksTest.plain': { value: number };
  }
}

const removers: (() => void)[] = [];
afterEach(() => {
  setEventChannelsMarked([]);
  removers.splice(0).forEach((remove) => remove());
  state.now = 0;
  state.draws.length = 0;
  state.warnings.length = 0;
});

const step = getEventChannel('marksTest.step');
const plain = getEventChannel('marksTest.plain');
/** Draws the frame's marks through the overlay, as the debug text's flush would */
const drawFrame = () => {
  state.draws.length = 0;
  for (const draw of state.overlays) draw();
  return state.draws.map((d) => d.text);
};

describe('the world marks', () => {
  it("draws a marked channel's events at their position for half a second", () => {
    removers.push(
      registerEventChannelDebug('marksTest.step', {
        describe: (e) => `${e.foot} foot`,
        position: (e, out) => {
          out.set(e.x, 1, 2);
          return true;
        },
      })
    );
    setEventChannelsMarked(['marksTest.step']);
    expect(state.overlays.size).toBe(1);
    const event = { entityId: 1, x: 5, foot: 'L' };
    emitEvent(step, event);
    // The point is taken when told: a later change of the reused event doesn't move it
    event.x = 9;
    state.now = 100;
    emitEvent(step, { entityId: 2, x: 7, foot: 'R' });
    expect(drawFrame()).toEqual(['L foot', 'R foot']);
    expect(state.draws[0]).toMatchObject({ x: 5, y: 1, z: 2 });
    state.now = EVENT_MARK_MS;
    expect(drawFrame()).toEqual(['R foot']);
    state.now = EVENT_MARK_MS + 100;
    expect(drawFrame()).toEqual([]);
  });

  it('draws nothing for an event without a place, or whose position throws (warned once)', () => {
    removers.push(
      registerEventChannelDebug('marksTest.step', {
        position: (e, out) => e.x > 0 && !!out.set(e.x, 0, 0),
      })
    );
    setEventChannelsMarked(['marksTest.step', 'marksTest.plain']);
    emitEvent(step, { entityId: 1, x: 0, foot: 'L' });
    emitEvent(plain, { value: 1 });
    expect(drawFrame()).toEqual([]);
    removers.push(
      registerEventChannelDebug('marksTest.plain', {
        position: () => {
          throw new Error('bad');
        },
      })
    );
    emitEvent(plain, { value: 2 });
    emitEvent(plain, { value: 3 });
    expect(drawFrame()).toEqual([]);
    expect(state.warnings).toHaveLength(1);
  });

  it('listens and draws only while marked, keeping the newest marks', () => {
    removers.push(
      registerEventChannelDebug('marksTest.plain', { position: (_, out) => !!out.set(0, 0, 0) })
    );
    expect(hasEventListeners(plain)).toBe(false);
    setEventChannelsMarked(['marksTest.plain']);
    expect(hasEventListeners(plain)).toBe(true);
    for (let i = 0; i < EVENT_MARKS_MAX + 2; i++) emitEvent(plain, { value: i });
    const texts = drawFrame();
    expect(texts).toHaveLength(EVENT_MARKS_MAX);
    expect(texts[0]).toBe('value: 2');
    setEventChannelsMarked([]);
    expect(hasEventListeners(plain)).toBe(false);
    expect(state.overlays.size).toBe(0);
  });

  it("gives a Mark toggle's reason: none while marked, the debug text's, a channel without a place", () => {
    removers.push(
      registerEventChannelDebug('marksTest.step', { position: (_, out) => !!out.set(0, 0, 0) })
    );
    expect(getMarkOffReason('marksTest.plain', true, 'Needs text()')).toBeNull();
    expect(getMarkOffReason('marksTest.step', false, undefined)).toBe('Loading the debug text…');
    expect(getMarkOffReason('marksTest.step', false, 'Needs text()')).toBe('Needs text()');
    expect(getMarkOffReason('marksTest.step', false, null)).toBeNull();
    expect(getMarkOffReason('marksTest.plain', false, null)).toContain('no position');
  });

  it("writes a mark's text in the debug font's ASCII, cut to 48 characters", () => {
    expect(toMarkText('footL @foot_l · Walk · 0.80')).toBe('footL @foot_l | Walk | 0.80');
    expect(toMarkText('hero: WALK → RUN')).toBe('hero: WALK -> RUN');
    const long = toMarkText(`a · ${'x'.repeat(60)}`);
    expect(long).toHaveLength(48);
    expect(long.endsWith('...')).toBe(true);
  });
});
