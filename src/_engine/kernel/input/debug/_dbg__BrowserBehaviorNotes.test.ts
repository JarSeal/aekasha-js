import { describe, expect, it } from 'vitest';
import { BROWSER_BEHAVIORS } from '../BrowserBehaviors';
import { BROWSER_BEHAVIOR_NOTES } from './_dbg__BrowserBehaviorNotes';

describe('the browser behaviour notes', () => {
  it('have a note for every catalogue id and no other', () => {
    expect(Object.keys(BROWSER_BEHAVIOR_NOTES).sort()).toEqual(
      Object.keys(BROWSER_BEHAVIORS).sort()
    );
  });
});
