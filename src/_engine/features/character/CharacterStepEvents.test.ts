import { describe, expect, it } from 'vitest';
import {
  createCharacterStepEvents,
  getCharacterStepEvent,
  pushCharacterStepEvent,
} from './CharacterStepEvents';

// p384 G1: a character's step events, a ring read at render time

describe('the step event ring', () => {
  it('starts empty, its slots NONE', () => {
    const events = createCharacterStepEvents();
    expect(events.written).toBe(0);
    expect(events.items.length).toBe(16);
    expect(events.items.every((item) => item.type === 'NONE')).toBe(true);
    expect(getCharacterStepEvent(events, 0)).toBeNull();
  });

  it('gives each event by its number while it is in the ring', () => {
    const events = createCharacterStepEvents();
    pushCharacterStepEvent(events, 'TAKE_OFF', 10, 5, 'IDLE');
    pushCharacterStepEvent(events, 'STATE_ENTERED', 11, 0, 'JUMP');
    pushCharacterStepEvent(events, 'LAND', 60, -4.5, 'FALL');
    expect(events.written).toBe(3);
    expect(getCharacterStepEvent(events, 0)).toEqual({
      type: 'TAKE_OFF',
      step: 10,
      verticalSpeed: 5,
      state: 'IDLE',
    });
    expect(getCharacterStepEvent(events, 1)?.state).toBe('JUMP');
    expect(getCharacterStepEvent(events, 2)?.verticalSpeed).toBe(-4.5);
    expect(getCharacterStepEvent(events, 3)).toBeNull();
    expect(getCharacterStepEvent(events, -1)).toBeNull();
  });

  it('writes over its oldest items, which then read as gone', () => {
    const events = createCharacterStepEvents();
    const items = events.items.slice();
    for (let step = 0; step < 20; step++) {
      pushCharacterStepEvent(events, 'STATE_ENTERED', step, 0, 'WALK');
    }
    expect(events.written).toBe(20);
    // The same objects, mutated in place
    expect(events.items.every((item, i) => item === items[i])).toBe(true);
    for (let seq = 0; seq < 4; seq++) expect(getCharacterStepEvent(events, seq)).toBeNull();
    for (let seq = 4; seq < 20; seq++) expect(getCharacterStepEvent(events, seq)?.step).toBe(seq);
  });
});
