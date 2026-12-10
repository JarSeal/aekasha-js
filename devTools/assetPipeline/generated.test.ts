import path from 'path';
import { describe, expect, it } from 'vitest';
import {
  ANIMATION_MANIFEST_FORMAT_VERSION,
  type AnimationManifest,
} from '../../src/_engine/schemas/AnimationManifestSchema';
import { SRC_DIR } from '../paths';
import { getPipelineAssetKey, resolveAssetUse } from './assets';
import { getGeneratedFields } from './generated';
import type { PipelineRun, PipelineRunResult } from './run';

describe('getGeneratedFields', () => {
  it('gives an import its animation manifest in development data only (p381 Phase 1)', () => {
    const jsonFile = path.join(SRC_DIR, 'app/characters/runner/runner.importedAsset.json');
    const data = { fileName: '/models/runner.glb' };
    const use = resolveAssetUse(jsonFile, data);
    if (!use || 'error' in use) throw new Error('the import has no use');
    const manifest: AnimationManifest = {
      version: ANIMATION_MANIFEST_FORMAT_VERSION,
      nodes: [
        {
          name: 'root',
          index: 0,
          parent: -1,
          translation: [0, 0, 0],
          rotation: [0, 0, 0, 1],
          scale: [1, 1, 1],
        },
      ],
      skins: [],
      root: 0,
      clips: [{ name: 'Idle_Loop', duration: 2.5, frameRate: 30, frames: 75, tracks: 1 }],
    };
    const result = {
      status: 'optimized',
      output: { file: '', url: '/aek-assets/runner.glb', bytes: 10 },
      textures: [],
      geometryBytes: { in: 20, out: 10 },
      animationManifest: manifest,
      warnings: [],
    } as unknown as PipelineRunResult;
    const run = {
      results: new Map([[getPipelineAssetKey('importedAsset', jsonFile, use), result]]),
    } as unknown as PipelineRun;
    const fields = (isProduction: boolean) =>
      getGeneratedFields(run, 'importedAsset', jsonFile, data, { isProduction });
    expect(fields(false)).toMatchObject({ __url: '/aek-assets/runner.glb', __animation: manifest });
    expect(fields(true)).toMatchObject({ __url: '/aek-assets/runner.glb' });
    expect(fields(true)).not.toHaveProperty('__animation');
  });
});
