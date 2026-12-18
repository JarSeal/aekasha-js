import { describe, expect, it } from 'vitest';
import { getCreatedFileLayoutError } from './layoutRules';

// p842 D7: the dev file server's layout check of a created file

describe('getCreatedFileLayoutError', () => {
  it.each([
    'src/app/fogs/valley.fog.json',
    'src/app/animations/runner.animGraph.json',
    'src/app/cameras/a.camera.json',
    'src/app/characters/runner.character.json',
    'src/app/scenes/fresh/fresh.scene.json',
    'src/app/scenes/fresh/sub/deeper.png',
    'src/app/examples/x/x.scene.json',
    'src/toolkit/skyboxes/sky/sky.skybox.json',
    'src/toolkit/materials/m/m.tsl.ts',
    'src/toolkit/models/nature/rock/rock.importedAsset.json',
    'src/public/anywhere/a.png',
  ])('takes %s', (file) => {
    expect(getCreatedFileLayoutError(file)).toBeNull();
  });

  it.each([
    ['src/app/a.json', 'files under src/app/ go in scenes/<sceneId>/'],
    ['src/app/scenes/a.json', 'animations/, cameras/, characters/, fogs/'],
    ['src/app/nowhere/a.json', 'no layout rule covers its folder'],
    ['src/toolkit/skyboxes/sky.skybox.json', 'skyboxes/<id>/'],
    ['src/toolkit/models/rock/rock.importedAsset.json', 'models/<category>/<id>/'],
    ['src/toolkit/ecs/effects/spin.ts', 'PascalCase: Spin.ts'],
    ['src/_engine/x.json', 'files under src/_engine/ go in'],
  ])('refuses %s, naming the folders (%s)', (file, text) => {
    expect(getCreatedFileLayoutError(file)).toContain(text);
  });
});
