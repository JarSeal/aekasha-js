import { beforeEach, describe, expect, it, vi } from 'vitest';

// localStorage (the helpers look an item up with `hasOwnProperty`), and a 1600 × 900 canvas
const env = vi.hoisted(() => {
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
  vi.stubGlobal('window', { innerWidth: 1600, innerHeight: 900 });
  vi.stubGlobal('devicePixelRatio', 1);
  return { items, sceneId: 'gym', isRuntime: true };
});

vi.mock(import('../../kernel/scene/Scene'), async (importOriginal) => ({
  ...(await importOriginal()),
  getCurrentSceneId: () => env.sceneId,
  getGeneratedSceneData: (sceneId: string) =>
    ({ sceneFile: `scenes/${sceneId}/${sceneId}.ts` }) as never,
}));
vi.mock(import('../../kernel/render/Views'), async (importOriginal) => ({
  ...(await importOriginal()),
  isRuntimeViewActive: () => env.isRuntime,
  getActiveViewId: () => (env.isRuntime ? 'runtime' : 'materialEditor'),
}));

import { setHubImageDefaults } from '../Snapshot';
import { SNAPSHOT_SETTINGS_LS_KEY } from './_dbg__SnapshotSettings';
import {
  getHubImageReason,
  getNextSnapshotName,
  getUsedSettings,
  getUsedSize,
  isCopyToo,
  isPngOnlyDestination,
  updateSnapshotSettings,
} from './_dbg__SnapshotState';

const getStored = () => JSON.parse(env.items[SNAPSHOT_SETTINGS_LS_KEY]) as Record<string, unknown>;

beforeEach(() => {
  env.sceneId = 'gym';
  env.isRuntime = true;
});

describe('the settings a take uses', () => {
  it('are the stored ones for a download, the canvas’s size by default', () => {
    updateSnapshotSettings({ destination: 'DOWNLOADS', format: 'JPEG', transparent: false });
    expect(getUsedSettings()).toMatchObject({ format: 'JPEG', preset: 'CANVAS' });
    expect(getUsedSize()).toEqual({ width: 1600, height: 900 });
    expect(getStored()).toMatchObject({ destination: 'DOWNLOADS', format: 'JPEG' });
  });

  it('are a PNG of the scene’s Hub image for a Hub image: a card, or its defaults', () => {
    setHubImageDefaults({ sceneId: 'banner', transparent: true });
    setHubImageDefaults({ sceneId: 'hero', size: 'HERO' });
    updateSnapshotSettings({ destination: 'HUB_IMAGE' });
    expect(getUsedSettings()).toMatchObject({
      format: 'PNG',
      preset: 'HUB_CARD',
      transparent: false,
    });
    expect(getUsedSize()).toEqual({ width: 1600, height: 1000 });
    expect(getNextSnapshotName()).toBe('src/app/scenes/gym/gym.hub.png');
    env.sceneId = 'banner';
    expect(getUsedSettings()).toMatchObject({ preset: 'HUB_CARD', transparent: true });
    env.sceneId = 'hero';
    expect(getUsedSize()).toEqual({ width: 1560, height: 960 });
    // The stored format is kept for the other destinations
    expect(getStored()).toMatchObject({ format: 'JPEG' });
  });

  it('keep a Hub image’s size and background changes for its scene and the session only', () => {
    updateSnapshotSettings({ destination: 'HUB_IMAGE' });
    env.sceneId = 'edited';
    updateSnapshotSettings({ preset: 'CUSTOM', width: 800, height: 600, transparent: true });
    expect(getUsedSize()).toEqual({ width: 800, height: 600 });
    expect(getUsedSettings().transparent).toBe(true);
    // Not stored: the stored size and background are the downloads' still
    expect(getStored()).toMatchObject({ preset: 'CANVAS', transparent: false });
    // Another scene starts from its own
    env.sceneId = 'other';
    expect(getUsedSettings()).toMatchObject({ preset: 'HUB_CARD', transparent: false });
    // Another setting changed meanwhile is stored
    updateSnapshotSettings({ showHelpers: true });
    expect(getStored()).toMatchObject({ showHelpers: true });
    // Back to Downloads: the stored ones
    updateSnapshotSettings({ destination: 'DOWNLOADS' });
    expect(getUsedSettings()).toMatchObject({
      preset: 'CANVAS',
      transparent: false,
      format: 'JPEG',
    });
    updateSnapshotSettings({ destination: 'HUB_IMAGE' });
    env.sceneId = 'edited';
    expect(getUsedSize()).toEqual({ width: 800, height: 600 });
  });

  it('give no Hub image outside the Runtime view', () => {
    updateSnapshotSettings({ destination: 'HUB_IMAGE' });
    expect(getHubImageReason()).toBeNull();
    env.isRuntime = false;
    expect(getHubImageReason()).toBe('A Hub image is of the Runtime view: switch back to it.');
    updateSnapshotSettings({ destination: 'DOWNLOADS' });
    expect(getHubImageReason()).toBeNull();
  });

  it('are a PNG for the clipboard, and copy too only with a destination that saves', () => {
    updateSnapshotSettings({ destination: 'CLIPBOARD', format: 'JPEG', copyToClipboard: true });
    expect(isPngOnlyDestination()).toBe(true);
    expect(getUsedSettings().format).toBe('PNG');
    // The clipboard is the destination: no second copy
    expect(isCopyToo()).toBe(false);
    updateSnapshotSettings({ destination: 'SHOW_ONLY' });
    expect(isPngOnlyDestination()).toBe(false);
    expect(getUsedSettings().format).toBe('JPEG');
    expect(isCopyToo()).toBe(false);
    updateSnapshotSettings({ destination: 'DOWNLOADS' });
    expect(isCopyToo()).toBe(true);
    updateSnapshotSettings({ copyToClipboard: false });
  });
});
