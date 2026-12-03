import { describe, expect, it } from 'vitest';
import { resolveBrowserBehavior } from './BrowserBehaviorConfig';

describe('resolveBrowserBehavior', () => {
  it('prevents nothing without a config', () => {
    expect(resolveBrowserBehavior(undefined, 'prod')).toEqual([]);
    expect(resolveBrowserBehavior({}, 'debug')).toEqual([]);
  });

  it('prevents the ids set to false in every mode, in the config’s order', () => {
    const config = { MOD_P: false, F5: true, RIGHT_CLICK_CANVAS: false };
    for (const mode of ['prod', 'prodTest', 'debug'] as const) {
      expect(resolveBrowserBehavior(config, mode)).toEqual(['MOD_P', 'RIGHT_CLICK_CANVAS']);
    }
  });

  it('reads the object form per mode, a mode left out keeping the behaviour', () => {
    const config = {
      F5: { prod: false },
      MOD_R: { prod: false, prodTest: false, debug: true },
      MOD_WHEEL_ZOOM: { debug: false },
      MOD_S: {},
    };
    expect(resolveBrowserBehavior(config, 'prod')).toEqual(['F5', 'MOD_R']);
    expect(resolveBrowserBehavior(config, 'prodTest')).toEqual(['MOD_R']);
    expect(resolveBrowserBehavior(config, 'debug')).toEqual(['MOD_WHEEL_ZOOM']);
  });

  it('keeps an id whose setting is undefined', () => {
    expect(resolveBrowserBehavior({ F1: undefined }, 'prod')).toEqual([]);
  });
});
