import { beforeEach, describe, expect, it, vi } from 'vitest';

// localStorage before anything reads it (the storage helpers check it once)
// The items are the stub's own keys, as a Storage's: the helpers look a key up with `hasOwnProperty`
const storage = vi.hoisted(() => {
  const items: { [key: string]: string } = {};
  Object.defineProperties(items, {
    getItem: {
      value: (key: string) =>
        Object.prototype.hasOwnProperty.call(items, key) ? items[key] : null,
    },
    setItem: { value: (key: string, value: string) => (items[key] = String(value)) },
    removeItem: { value: (key: string) => delete items[key] },
  });
  vi.stubGlobal('localStorage', items);
  return { items };
});

import { MAX_SNAPSHOT_SIZE } from '../../kernel/render/Snapshot';
import {
  DEFAULT_SNAPSHOT_SETTINGS,
  describeSnapshotAspect,
  estimateSnapshotMemoryBytes,
  formatSnapshotBytes,
  getSnapshotFraming,
  getSnapshotSize,
  readSnapshotSettings,
  resolveSnapshotSamples,
  setSnapshotSide,
  SNAPSHOT_SETTINGS_LS_KEY,
  toSnapshotSettings,
  writeSnapshotSettings,
  type SnapshotSettings,
} from './_dbg__SnapshotSettings';

const canvas = { width: 1600, height: 900 };
const withPreset = (preset: SnapshotSettings['preset'], more: Partial<SnapshotSettings> = {}) => ({
  ...DEFAULT_SNAPSHOT_SETTINGS,
  preset,
  ...more,
});

beforeEach(() => {
  for (const key of Object.keys(storage.items)) delete storage.items[key];
});

describe('the size presets', () => {
  it('read the canvas, twice the canvas, a fixed size or the custom one', () => {
    expect(getSnapshotSize(withPreset('CANVAS'), canvas)).toEqual(canvas);
    expect(getSnapshotSize(withPreset('CANVAS_X2'), canvas)).toEqual({ width: 3200, height: 1800 });
    expect(getSnapshotSize(withPreset('UHD'), canvas)).toEqual({ width: 3840, height: 2160 });
    expect(getSnapshotSize(withPreset('HUB_CARD'), canvas)).toEqual({ width: 1600, height: 1000 });
    expect(getSnapshotSize(withPreset('HUB_HERO'), canvas)).toEqual({ width: 1560, height: 960 });
    expect(getSnapshotSize(withPreset('CUSTOM', { width: 640, height: 480 }), canvas)).toEqual({
      width: 640,
      height: 480,
    });
  });

  it('fit a canvas past the largest size into it, keeping its aspect', () => {
    const wide = { width: 6000, height: 2000 };
    expect(getSnapshotSize(withPreset('CANVAS_X2'), wide)).toEqual({
      width: MAX_SNAPSHOT_SIZE,
      height: Math.round(MAX_SNAPSHOT_SIZE / 3),
    });
  });
});

describe('a typed side', () => {
  it('switches to Custom from the size shown, the other side following with the aspect lock', () => {
    const next = setSnapshotSide(withPreset('FULL_HD'), 'width', 1280, canvas);
    expect(next).toMatchObject({ preset: 'CUSTOM', width: 1280, height: 720 });
    expect(setSnapshotSide(withPreset('SQUARE'), 'height', 300, canvas)).toMatchObject({
      width: 300,
      height: 300,
    });
  });

  it('keeps the other side without the lock', () => {
    const next = setSnapshotSide(
      withPreset('FULL_HD', { lockAspect: false }),
      'height',
      500,
      canvas
    );
    expect(next).toMatchObject({ preset: 'CUSTOM', width: 1920, height: 500 });
  });

  it('keeps both sides whole and from 1 to the largest size', () => {
    expect(setSnapshotSide(withPreset('FULL_HD'), 'width', 100_000, canvas)).toMatchObject({
      width: MAX_SNAPSHOT_SIZE,
      height: MAX_SNAPSHOT_SIZE * (1080 / 1920),
    });
    expect(setSnapshotSide(withPreset('FULL_HD'), 'width', 0.2, canvas)).toMatchObject({
      width: 1,
      height: 1,
    });
    expect(
      setSnapshotSide(withPreset('HD', { lockAspect: false }), 'width', 10.6, canvas).width
    ).toBe(11);
  });
});

describe('the settings in localStorage', () => {
  it('round trip, and start from the defaults', () => {
    expect(readSnapshotSettings()).toEqual(DEFAULT_SNAPSHOT_SETTINGS);
    const settings: SnapshotSettings = {
      ...DEFAULT_SNAPSHOT_SETTINGS,
      preset: 'CUSTOM',
      width: 800,
      height: 600,
      lockAspect: false,
      camera: 'followCamera',
      postFx: false,
      transparent: true,
      showHelpers: true,
      samples: 2,
      format: 'JPEG',
      quality: 0.5,
      fileName: '{scene}-{n}',
      destination: 'FOLDER',
      copyToClipboard: true,
      framingGuide: false,
    };
    writeSnapshotSettings(settings);
    expect(JSON.parse(storage.items[SNAPSHOT_SETTINGS_LS_KEY])).toEqual(settings);
    expect(readSnapshotSettings()).toEqual(settings);
  });

  it('keep each valid field of a stored entry, the default for every other one', () => {
    expect(
      toSnapshotSettings({
        preset: 'HUGE',
        width: 0,
        height: 10_000,
        lockAspect: 'yes',
        camera: '',
        samples: 8,
        format: 'GIF',
        quality: 2,
        fileName: 'mine',
        destination: 'ELSEWHERE',
        transparent: true,
        framingGuide: 0,
      })
    ).toEqual({ ...DEFAULT_SNAPSHOT_SETTINGS, fileName: 'mine', transparent: true });
    expect(toSnapshotSettings('nonsense')).toEqual(DEFAULT_SNAPSHOT_SETTINGS);
  });

  it('fall back to the defaults when the stored text isn’t JSON', () => {
    storage.items[SNAPSHOT_SETTINGS_LS_KEY] = '{not json';
    expect(readSnapshotSettings()).toEqual(DEFAULT_SNAPSHOT_SETTINGS);
  });
});

describe('the samples and the memory estimate', () => {
  it('take 4 samples by default when the renderer antialiases, none past 4K or without', () => {
    expect(resolveSnapshotSamples('AUTO', { width: 3840, height: 2160 }, true)).toBe(4);
    expect(resolveSnapshotSamples('AUTO', { width: 3841, height: 2160 }, true)).toBe(0);
    expect(resolveSnapshotSamples('AUTO', { width: 1280, height: 720 }, false)).toBe(0);
    // A chosen count stays, past 4K too
    expect(resolveSnapshotSamples(4, { width: 8192, height: 8192 }, true)).toBe(4);
  });

  it('estimate 12 bytes a pixel times the samples', () => {
    expect(estimateSnapshotMemoryBytes({ width: 100, height: 10 }, 0)).toBe(12_000);
    expect(estimateSnapshotMemoryBytes({ width: 100, height: 10 }, 4)).toBe(48_000);
    expect(formatSnapshotBytes(estimateSnapshotMemoryBytes({ width: 8192, height: 8192 }, 0))).toBe(
      '768 MB'
    );
    expect(formatSnapshotBytes(estimateSnapshotMemoryBytes({ width: 8192, height: 8192 }, 4))).toBe(
      '3.0 GB'
    );
  });

  it('describe the aspect against the canvas’s', () => {
    expect(describeSnapshotAspect({ width: 1600, height: 900 }, canvas)).toBe(
      '1.78, as the canvas'
    );
    expect(describeSnapshotAspect({ width: 2000, height: 800 }, canvas)).toBe(
      '2.50, the canvas 1.78: wider, more at the sides'
    );
    expect(describeSnapshotAspect({ width: 1024, height: 1024 }, canvas)).toBe(
      '1.00, the canvas 1.78: narrower, less at the sides'
    );
  });

  it('frame the snapshot on the canvas at the canvas’s height', () => {
    expect(getSnapshotFraming({ width: 3200, height: 1800 }, canvas)).toEqual({ kind: 'SAME' });
    // A rounded side is the same aspect
    expect(getSnapshotFraming({ width: 1601, height: 900 }, canvas)).toEqual({ kind: 'SAME' });
    // A square on a 16:9 canvas covers 9/16 of its width, in the middle
    const square = getSnapshotFraming({ width: 1024, height: 1024 }, canvas);
    expect(square.kind).toBe('NARROWER');
    expect(square.kind === 'NARROWER' && square.widthShare).toBeCloseTo(0.5625);
    // Twice the canvas's aspect shows half a canvas more at each side
    const wide = getSnapshotFraming({ width: 3200, height: 900 }, canvas);
    expect(wide.kind).toBe('WIDER');
    expect(wide.kind === 'WIDER' && wide.sideShare).toBeCloseTo(0.5);
  });
});
