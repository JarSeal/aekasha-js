import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DevFileWrite } from '../DevFiles';

const devFiles = vi.hoisted(() => ({
  available: true,
  status: 'created' as 'created' | 'updated' | 'unchanged',
  error: null as Error | null,
  writes: [] as DevFileWrite[],
}));
vi.mock(import('../DevFiles'), async (importOriginal) => ({
  ...(await importOriginal()),
  getDevFilesStatus: async () =>
    (devFiles.available
      ? { available: true }
      : { available: false, message: 'no dev server' }) as never,
  writeDevFiles: async (writes: DevFileWrite[]) => {
    if (devFiles.error) throw devFiles.error;
    devFiles.writes.push(...writes);
    return { results: [{ status: devFiles.status }] } as never;
  },
}));

import { DevFilesError } from '../DevFiles';
import { setHubImageDefaults } from '../Snapshot';
import { getHubImageStart, toHubImagePath, writeHubImageAsync } from './_dbg__HubImage';

// The same cases as `devTools/hub/scenes.test.ts`, where the Hub reads the image this writes:
// change them together
const HUB_IMAGE_CASES: [sceneId: string, sceneFile: string, path: string][] = [
  ['exampleECS', 'examples/ecs/exampleECS.ts', 'src/app/examples/ecs/exampleECS.hub.png'],
  ['gym', './scenes/gym/gym.ts', 'src/app/scenes/gym/gym.hub.png'],
  ['banner', 'profiles/banner/bannerScene.ts', 'src/app/profiles/banner/banner.hub.png'],
  ['rootScene', 'rootScene.ts', 'src/app/rootScene.hub.png'],
  ['dotted', 'scenes/./a/../b/dotted.ts', 'src/app/scenes/b/dotted.hub.png'],
];

beforeEach(() => {
  Object.assign(devFiles, { available: true, status: 'created', error: null, writes: [] });
});

describe('a scene’s Hub image path', () => {
  it.each(HUB_IMAGE_CASES)('of %s (%s) is %s', (sceneId, sceneFile, expected) => {
    expect(toHubImagePath(sceneId, sceneFile)).toBe(expected);
  });

  it('takes Windows separators too', () => {
    expect(toHubImagePath('gym', 'scenes\\gym\\gym.ts')).toBe('src/app/scenes/gym/gym.hub.png');
  });
});

describe('a scene’s Hub image start', () => {
  it('is a card with the background, else the scene’s defaults, a later call replacing them', () => {
    expect(getHubImageStart('plain')).toEqual({ preset: 'HUB_CARD', transparent: false });
    setHubImageDefaults({ sceneId: 'hero', size: 'HERO' });
    expect(getHubImageStart('hero')).toEqual({ preset: 'HUB_HERO', transparent: false });
    setHubImageDefaults({ sceneId: 'hero', transparent: true });
    expect(getHubImageStart('hero')).toEqual({ preset: 'HUB_CARD', transparent: true });
  });
});

describe('a Hub image write', () => {
  const png = new Blob(['png']);

  it('writes the PNG at the path, and says when it was unchanged', async () => {
    expect(await writeHubImageAsync('src/app/a/a.hub.png', png)).toEqual({ status: 'SAVED' });
    expect(devFiles.writes).toEqual([{ path: 'src/app/a/a.hub.png', blob: png }]);
    devFiles.status = 'unchanged';
    expect(await writeHubImageAsync('src/app/a/a.hub.png', png)).toEqual({ status: 'UNCHANGED' });
  });

  it('is unavailable without the dev files, writing nothing', async () => {
    devFiles.available = false;
    expect(await writeHubImageAsync('src/app/a/a.hub.png', png)).toEqual({
      status: 'UNAVAILABLE',
      reason: 'no dev server',
    });
    expect(devFiles.writes).toHaveLength(0);
  });

  it('says to save again on a conflict, and passes other errors on', async () => {
    devFiles.error = new DevFilesError('CONFLICT', 'changed');
    await expect(writeHubImageAsync('src/app/a/a.hub.png', png)).rejects.toThrow(
      'The file changed on disk while saving: save again.'
    );
    devFiles.error = new Error('disk full');
    await expect(writeHubImageAsync('src/app/a/a.hub.png', png)).rejects.toThrow('disk full');
  });
});
