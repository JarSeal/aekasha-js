import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ROOT } from './paths';
import { getHubImageFile } from './scenes';

// The same cases as the engine's `src/_engine/debug/snapshot/_dbg__HubImage.test.ts`, which writes
// the image the Hub reads here: change them together
const HUB_IMAGE_CASES: [sceneId: string, sceneFile: string, path: string][] = [
  ['exampleECS', 'examples/ecs/exampleECS.ts', 'src/app/examples/ecs/exampleECS.hub.png'],
  ['gym', './scenes/gym/gym.ts', 'src/app/scenes/gym/gym.hub.png'],
  ['banner', 'profiles/banner/bannerScene.ts', 'src/app/profiles/banner/banner.hub.png'],
  ['rootScene', 'rootScene.ts', 'src/app/rootScene.hub.png'],
  ['dotted', 'scenes/./a/../b/dotted.ts', 'src/app/scenes/b/dotted.hub.png'],
];

describe('a scene’s Hub image file', () => {
  it.each(HUB_IMAGE_CASES)('of %s (%s) is %s', (sceneId, sceneFile, expected) => {
    const file = getHubImageFile(sceneId, sceneFile);
    expect(path.relative(ROOT, file).split(path.sep).join('/')).toBe(expected);
  });
});
