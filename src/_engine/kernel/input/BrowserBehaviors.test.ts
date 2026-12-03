import { describe, expect, it } from 'vitest';
import {
  BROWSER_BEHAVIORS,
  getBrowserBehaviorBlockable,
  getBrowserBehaviorChords,
  isBrowserBehaviorOnPlatform,
  type BrowserBehaviorId,
} from './BrowserBehaviors';

const IDS = Object.keys(BROWSER_BEHAVIORS) as BrowserBehaviorId[];

describe('the browser behaviour catalogue', () => {
  it('gives a key behaviour chords with a code each, a gesture none', () => {
    for (const id of IDS) {
      const { device, chords } = BROWSER_BEHAVIORS[id];
      if (device === 'KEYBOARD') {
        expect(chords?.length, id).toBeGreaterThan(0);
        for (const chord of chords ?? []) {
          expect(chord.code, id).not.toBe('');
          // Letters in lower case: matched in any case, and a shifted letter reads upper case
          if (chord.key.length === 1) expect(chord.key, id).toBe(chord.key.toLowerCase());
        }
      } else {
        expect(chords, id).toBeUndefined();
      }
      expect(BROWSER_BEHAVIORS[id].how.length, id).toBeGreaterThan(0);
    }
  });

  it('keeps a shell out of the OS keys only, which no page blocks either', () => {
    for (const id of IDS) {
      const { shell, blockable } = BROWSER_BEHAVIORS[id];
      if (shell === 'NO') expect(blockable, id).toBe('NO');
    }
  });
});

describe('getBrowserBehaviorChords', () => {
  it('resolves MOD to Ctrl on Windows, Linux and Android and to Meta on macOS and iOS', () => {
    for (const platform of ['WINDOWS', 'LINUX', 'ANDROID'] as const) {
      expect(getBrowserBehaviorChords('MOD_R', platform)).toEqual([{ key: 'r', ctrl: true }]);
    }
    for (const platform of ['MACOS', 'IOS'] as const) {
      expect(getBrowserBehaviorChords('MOD_R', platform)).toEqual([{ key: 'r', meta: true }]);
    }
    expect(getBrowserBehaviorChords('MOD_SHIFT_R', 'MACOS')).toEqual([
      { key: 'r', shift: true, meta: true },
    ]);
  });

  it('keeps an explicit Ctrl on macOS', () => {
    expect(getBrowserBehaviorChords('CTRL_TAB', 'MACOS')).toEqual([{ key: 'Tab', ctrl: true }]);
    expect(getBrowserBehaviorChords('CTRL_ALT_DELETE', 'WINDOWS')).toEqual([
      { key: 'Delete', ctrl: true, alt: true },
    ]);
  });

  it('gives every chord of a key behaviour', () => {
    expect(getBrowserBehaviorChords('MOD_PLUS', 'WINDOWS')).toEqual([
      { key: '=', ctrl: true },
      { key: '+', ctrl: true, shift: true },
      { key: '+', ctrl: true },
    ]);
  });

  it('gives none on a platform without the behaviour, and none for a gesture', () => {
    expect(isBrowserBehaviorOnPlatform('ALT_LEFT', 'MACOS')).toBe(false);
    expect(getBrowserBehaviorChords('ALT_LEFT', 'MACOS')).toEqual([]);
    expect(getBrowserBehaviorChords('ALT_LEFT', 'LINUX')).toEqual([
      { key: 'ArrowLeft', alt: true },
    ]);
    expect(getBrowserBehaviorChords('MOD_LEFT_BRACKET', 'WINDOWS')).toEqual([]);
    expect(getBrowserBehaviorChords('MOD_LEFT_BRACKET', 'MACOS')).toEqual([
      { key: '[', meta: true },
    ]);
    expect(getBrowserBehaviorChords('RIGHT_CLICK_CANVAS', 'WINDOWS')).toEqual([]);
  });

  it('gives macOS’s own chords their own ids', () => {
    const pairs = [
      ['MOD_SHIFT_DELETE', 'MOD_SHIFT_BACKSPACE'],
      ['MOD_SHIFT_I', 'MOD_ALT_I'],
      ['MOD_SHIFT_J', 'MOD_ALT_J'],
      ['MOD_SHIFT_K', 'MOD_ALT_K'],
      ['MOD_SHIFT_E', 'MOD_ALT_E'],
    ] as const;
    for (const [other, mac] of pairs) {
      expect(isBrowserBehaviorOnPlatform(other, 'MACOS')).toBe(false);
      expect(isBrowserBehaviorOnPlatform(mac, 'MACOS')).toBe(true);
      expect(isBrowserBehaviorOnPlatform(mac, 'WINDOWS')).toBe(false);
    }
    expect(getBrowserBehaviorChords('MOD_ALT_J', 'MACOS')).toEqual([
      { key: 'j', alt: true, meta: true },
    ]);
  });
});

describe('getBrowserBehaviorBlockable', () => {
  it('reads the entry’s value, or the first exception matching the browser and platform', () => {
    expect(getBrowserBehaviorBlockable('F5', 'FIREFOX', 'LINUX')).toBe('YES');
    expect(getBrowserBehaviorBlockable('F12', 'FIREFOX', 'WINDOWS')).toBe('YES');
    expect(getBrowserBehaviorBlockable('MOD_W', 'CHROMIUM', 'LINUX')).toBe('KEYBOARD_LOCK');
    expect(getBrowserBehaviorBlockable('MOD_W', 'FIREFOX', 'WINDOWS')).toBe('NO');
    expect(getBrowserBehaviorBlockable('MOD_W', 'SAFARI', 'MACOS')).toBe('YES');
    expect(getBrowserBehaviorBlockable('MOD_1', 'FIREFOX', 'MACOS')).toBe('YES');
    expect(getBrowserBehaviorBlockable('MOD_PAGE_UP', 'CHROMIUM', 'WINDOWS')).toBe('KEYBOARD_LOCK');
    expect(getBrowserBehaviorBlockable('ESCAPE', 'SAFARI', 'MACOS')).toBe('NO');
    expect(getBrowserBehaviorBlockable('ALT_F4', 'CHROMIUM', 'WINDOWS')).toBe('YES');
    expect(getBrowserBehaviorBlockable('ALT_F4', 'CHROMIUM', 'LINUX')).toBe('NO');
    expect(getBrowserBehaviorBlockable('MOD_Q', 'SAFARI', 'MACOS')).toBe('YES');
    expect(getBrowserBehaviorBlockable('MOD_Q', 'CHROMIUM', 'MACOS')).toBe('NO');
    expect(getBrowserBehaviorBlockable('META_TAB', 'SAFARI', 'MACOS')).toBe('NO');
  });
});
