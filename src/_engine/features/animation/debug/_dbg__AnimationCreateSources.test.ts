import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { AnimationEditorData } from './editor/_dbg__AnimationEditorAssets';
import {
  copyAnimationJson,
  createAnimationCreateSources,
  getAnimationCreateImports,
} from './_dbg__AnimationCreateSources';

// p387 N9: the animation create forms' sources over the committed development data

const data = JSON.parse(
  readFileSync(new URL('../../../../generated/generatedAppData.json', import.meta.url), 'utf8')
) as AnimationEditorData;

describe('getAnimationCreateImports', () => {
  const imports = getAnimationCreateImports(data);
  const byId = (id: string) => imports.find((asset) => asset.id === id);

  it('lists the imports with skins or clips, each with its folder, rig, bones and clips', () => {
    expect(imports.map(({ id }) => id)).toContain('treasureChest');
    expect(byId('ualMannequin')).toMatchObject({
      folder: 'src/toolkit/models/characters/ualMannequin/',
      rigId: 'ualMannequin',
    });
    expect(byId('ualMannequin')!.bones).toHaveLength(65);
    expect(byId('ualHumanoid')).toMatchObject({ rigId: null });
    expect(byId('ualHumanoid')!.clips).toContain('Idle_Loop');
    // A node-animated prop: clips, no skin
    expect(byId('treasureChest')!.bones).toEqual([]);
    expect(imports.some(({ id }) => id === 'pistol')).toBe(false);
  });

  it('reads the data anew at each call', () => {
    let current: AnimationEditorData = {};
    const sources = createAnimationCreateSources(() => current);
    expect(sources.getImports()).toEqual([]);
    current = data;
    expect(Object.keys(sources.getGraphs())).toContain('humanoidLocomotion');
    expect(Object.keys(sources.getClipSets())).toContain('humanoidLocomotion');
  });
});

describe('copyAnimationJson', () => {
  it('takes every key but the id, the names, the schema and the source path, as copies', () => {
    const clips = { idle: 'Idle_Loop' };
    const copy = copyAnimationJson({
      $schema: 'x',
      id: 'a',
      name: 'A',
      description: 'd',
      importId: 'lib',
      clips,
      __sourcePath: 'src/a.clipSet.json',
    });
    expect(copy).toEqual({ importId: 'lib', clips: { idle: 'Idle_Loop' } });
    expect(copy.clips).not.toBe(clips);
    expect(copyAnimationJson(undefined)).toEqual({});
  });
});
