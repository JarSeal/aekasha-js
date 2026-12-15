import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import {
  formatGeneratedAppFns,
  type GeneratedOutput,
  getEmbedProfiles,
  removeStaleProfileOutputs,
  selectProfileOutput,
  writeGeneratedOutput,
} from './output';

const EMPTY = { scenes: {}, tslMaterials: {}, postFx: {}, textureSetGenerators: {} };

const app: GeneratedOutput = {
  json: {
    scenes: {
      a: { id: 'a', materials: [{ id: 'matA' }, 'matShared'], postFx: [{ id: 'fxA' }] },
      b: { id: 'b', materials: [{ id: 'matShared' }] },
      c: { id: 'c', materials: [{ id: 'matC' }], postFx: ['fxC'] },
      dbg: { id: 'dbg', isDebugScene: true },
    },
    materials: { matA: {} },
  },
  loaders: {
    scenes: { a: 'app/./a.ts', b: 'app/./b.ts', c: 'app/./c.ts', dbg: 'app/./dbg.ts' },
    tslMaterials: { matA: 'toolkit/a.tsl.ts', matShared: 'app/s.tsl.ts', matC: 'app/c.tsl.ts' },
    postFx: { fxA: 'app/fxA.ts', fxC: 'app/fxC.ts' },
    textureSetGenerators: {
      dunes: 'toolkit/terrain/procedural/dunes/dunes.generator.ts',
      mud: 'app/mud.generator.ts',
    },
  },
};
// Scene b bakes a procedural set (p304 D3) and lists an imported one
(app.json.scenes.b as Record<string, unknown>).textureSets = [
  { id: 'sand', procedural: { generator: 'dunes' } },
  { id: 'rock' },
];

const profile = (scenes: string[]) => ({ id: 'banner', entry: 'src/x.embed.ts', scenes });

describe('selectProfileOutput', () => {
  it('keeps the profile’s scenes in its order, and only their files', () => {
    const { output, errors } = selectProfileOutput({
      profile: profile(['b', 'a']),
      app,
      debugSceneIds: new Set(['dbg']),
    });
    expect(errors).toEqual([]);
    expect(Object.keys(output.json)).toEqual(['scenes']);
    expect(Object.keys(output.json.scenes)).toEqual(['b', 'a']);
    expect(output.loaders).toEqual({
      scenes: { a: 'app/./a.ts', b: 'app/./b.ts' },
      tslMaterials: { matA: 'toolkit/a.tsl.ts', matShared: 'app/s.tsl.ts' },
      postFx: { fxA: 'app/fxA.ts' },
      textureSetGenerators: { dunes: 'toolkit/terrain/procedural/dunes/dunes.generator.ts' },
    });
  });

  it('names a scene that isn’t in the data and a debug scene', () => {
    const { output, errors } = selectProfileOutput({
      profile: profile(['nope', 'dbg', 'c']),
      app,
      debugSceneIds: new Set(['dbg']),
    });
    expect(errors).toEqual([
      'profile banner: no scene nope in the gathered data',
      'profile banner: scene dbg is a debug scene (isDebugScene)',
    ]);
    expect(Object.keys(output.json.scenes)).toEqual(['c']);
    expect(output.loaders.postFx).toEqual({ fxC: 'app/fxC.ts' });
    expect(output.loaders.textureSetGenerators).toEqual({});
  });
});

describe('selectAnimationTables', () => {
  it('gives a profile the graphs, clip sets and rigs its scenes list, once each', () => {
    const withAnimation: GeneratedOutput = {
      json: {
        scenes: {
          a: { id: 'a', animGraphs: ['walk'], clipSets: ['base', 'tired'], rigs: ['man'] },
          b: { id: 'b', animGraphs: ['walk'], clipSets: ['base'] },
          c: { id: 'c', animGraphs: ['other'] },
        },
        animGraphs: { walk: { id: 'walk' }, other: { id: 'other' } },
        clipSets: { base: { id: 'base' }, tired: { id: 'tired' } },
        rigs: { man: { id: 'man' } },
      },
      loaders: EMPTY,
    };
    const select = (scenes: string[]) =>
      selectProfileOutput({
        profile: profile(scenes),
        app: withAnimation,
        debugSceneIds: new Set(),
      }).output.json;
    expect(select(['b'])).toEqual({
      scenes: { b: withAnimation.json.scenes.b },
      animGraphs: { walk: { id: 'walk' } },
      clipSets: { base: { id: 'base' } },
    });
    expect(Object.keys(select(['a', 'b']).clipSets as object)).toEqual(['base', 'tired']);
    expect(select(['a', 'b']).rigs).toEqual({ man: { id: 'man' } });
    expect(Object.keys(select(['c']))).toEqual(['scenes', 'animGraphs']);
  });
});

describe('getEmbedProfiles', () => {
  it('leaves the app’s full-page build out', () => {
    expect(
      getEmbedProfiles([{ id: 'app', entry: 'src/index.html' }, profile(['a'])]).map((p) => p.id)
    ).toEqual(['banner']);
  });
});

describe('formatGeneratedAppFns', () => {
  it('writes empty objects without the type import when there is nothing', () => {
    const text = formatGeneratedAppFns(EMPTY, '../');
    expect(text).not.toContain('import type');
    expect(text).toContain('export const sceneFileObjects = {};\n');
    expect(text).toContain('export const tslMaterialFileObjects = {};\n');
    expect(text).toContain('export const postFxFileObjects = {};\n');
    expect(text).not.toContain('textureSetGeneratorObjects');
  });

  it('writes the generator loaders only when a procedural set names one (p304 D3)', () => {
    const text = formatGeneratedAppFns(
      { ...EMPTY, textureSetGenerators: { dunes: 'toolkit/dunes/dunes.generator.ts' } },
      '../'
    );
    expect(text).toContain(
      "export const textureSetGeneratorObjects = {\n  dunes: () => import('../toolkit/dunes/dunes.generator.ts'),\n};\n"
    );
    expect(syntaxErrors(text)).toEqual([]);
  });

  it('imports each file through the prefix, and quotes an id that starts with a digit', () => {
    const text = formatGeneratedAppFns(
      { ...EMPTY, scenes: { s: 'app/./s.ts' }, tslMaterials: { '1mat': 'app/m.tsl.ts' } },
      '../../../'
    );
    expect(text).toContain("import type { SceneData, ScenePrimitiveAssets } from 'aekasha';\n");
    expect(text).toContain("    const module = await import('../../../app/./s.ts');\n");
    expect(text).toContain("  '1mat': () => import('../../../app/m.tsl.ts'),\n");
  });

  // p619 §1.4 G4: an id was quoted only when it started with a digit, a scene id never, and a path
  // wasn't escaped. The schemas allow each of these ids and paths.
  const syntaxErrors = (text: string) =>
    (
      ts.transpileModule(text, { reportDiagnostics: true, fileName: 'generatedAppFns.ts' })
        .diagnostics ?? []
    ).map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n'));

  it('writes valid TS for the repo’s kind of ids (the check itself)', () => {
    const text = formatGeneratedAppFns(
      { ...EMPTY, scenes: { s: 'app/./s.ts' }, tslMaterials: { '1mat': 'app/m.tsl.ts' } },
      '../'
    );
    expect(syntaxErrors(text)).toEqual([]);
  });

  it.each([
    ['a scene id with a dash', { scenes: { 'my-scene': 'app/./s.ts' } }],
    ['a scene id starting with a digit', { scenes: { '1scene': 'app/./s.ts' } }],
    ['a material id with a dot', { tslMaterials: { 'mat.v2': 'app/m.tsl.ts' } }],
    ['a PostFX id with a space', { postFx: { 'my fx': 'app/fx.ts' } }],
    ['a path with a quote', { tslMaterials: { mat: "app/o'neil/m.tsl.ts" } }],
  ])('writes valid TS for %s', (_name, loaders) => {
    const text = formatGeneratedAppFns({ ...EMPTY, ...loaders }, '../');
    expect(syntaxErrors(text)).toEqual([]);
  });

  it('keeps each id and path as it is', () => {
    const text = formatGeneratedAppFns(
      { ...EMPTY, tslMaterials: { 'mat.v2': "app/o'neil/m.tsl.ts", plain: 'app/"q"\\x.ts' } },
      '../'
    );
    expect(syntaxErrors(text)).toEqual([]);
    expect(text).toContain("  'mat.v2': () =>");
    expect(text).toContain("import('../app/o\\'neil/m.tsl.ts')");
    expect(text).toContain(`import('../app/"q"\\\\x.ts')`);
  });
});

describe('writeGeneratedOutput and removeStaleProfileOutputs', () => {
  it('writes the three files with imports relative to src/, and removes unlisted profiles', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aek-gather-'));
    try {
      const src = path.join(root, 'src');
      const profiles = path.join(src, 'generated', 'profiles');
      writeGeneratedOutput(
        path.join(profiles, 'banner'),
        { json: { scenes: {} }, loaders: { ...EMPTY, scenes: { s: 'app/s.ts' } } },
        src
      );
      fs.mkdirSync(path.join(profiles, 'old'));
      expect(fs.readdirSync(path.join(profiles, 'banner')).sort()).toEqual([
        'generatedAppData.json',
        'generatedAppFns.ts',
        'index.ts',
      ]);
      expect(
        fs.readFileSync(path.join(profiles, 'banner', 'generatedAppFns.ts'), 'utf8')
      ).toContain("import('../../../app/s.ts')");
      expect(fs.readFileSync(path.join(profiles, 'banner', 'index.ts'), 'utf8')).not.toContain(
        'textureSetGenerator'
      );
      expect(removeStaleProfileOutputs(profiles, ['banner'])).toEqual(['old']);
      expect(fs.readdirSync(profiles)).toEqual(['banner']);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('writes only the files whose content changed (G7)', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aek-gather-'));
    try {
      const src = path.join(root, 'src');
      const dir = path.join(src, 'generated');
      const output = { json: { scenes: {} }, loaders: EMPTY };
      expect(writeGeneratedOutput(dir, output, src)).toHaveLength(3);
      expect(writeGeneratedOutput(dir, output, src)).toEqual([]);
      const changed = { ...output, json: { scenes: { a: { id: 'a' } } } };
      expect(writeGeneratedOutput(dir, changed, src)).toEqual([
        path.join(dir, 'generatedAppData.json'),
      ]);
      // A generator loader adds its import to the index's appData (p304 D3)
      const withGenerator = {
        ...changed,
        loaders: { ...EMPTY, textureSetGenerators: { dunes: 'app/dunes.generator.ts' } },
      };
      expect(writeGeneratedOutput(dir, withGenerator, src)).toEqual([
        path.join(dir, 'generatedAppFns.ts'),
        path.join(dir, 'index.ts'),
      ]);
      const index = fs.readFileSync(path.join(dir, 'index.ts'), 'utf8');
      expect(index).toContain(
        'import { postFxFileObjects, sceneFileObjects, tslMaterialFileObjects, textureSetGeneratorObjects }'
      );
      expect(index).toContain('  textureSetGeneratorFiles: textureSetGeneratorObjects,\n};');
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
