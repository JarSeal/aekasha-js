import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { gatherSceneData } from '../gatherAppData';
import { ROOT } from '../paths';
import { getFontAssetKey } from '../assetPipeline/assets';
import { createFontSource } from '../assetPipeline/fonts/fontSource';
import type { PipelineRun, PipelineRunResult } from '../assetPipeline/run';
import { createRegistries, type GatherContext, type Registries } from './context';
import type { EngineSceneAsset } from './engineSchemas';
import {
  FONT_CHARSETS_FILENAME,
  collectFontChars,
  listSceneFontTexts,
  reportStaleFonts,
  writeFontCharsets,
  type FontText,
} from './fonts';
import type { GatherLog } from './log';
import { GENERATED_APP_DATA_FILENAME } from './output';

// p391 D5, D6: fonts in the gather (temp trees: nothing under the repo is written)

const FONT = path.join(ROOT, 'src/toolkit/fonts/plexSans/IBMPlexSans-Medium.woff');

const tempRoots: string[] = [];
afterAll(() => {
  for (const root of tempRoots) fs.rmSync(root, { recursive: true, force: true });
});

/** A temp `src/` holding `files` (JSON values, or a path to copy for a `.woff`), and its output */
const makeTree = (files: Record<string, unknown>) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aek-gather-fonts-'));
  tempRoots.push(root);
  const srcDir = path.join(root, 'src');
  for (const [file, content] of Object.entries(files)) {
    const fullPath = path.join(srcDir, file);
    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    if (file.endsWith('.woff')) fs.copyFileSync(content as string, fullPath);
    else
      fs.writeFileSync(fullPath, typeof content === 'string' ? content : JSON.stringify(content));
  }
  return { srcDir, outDir: path.join(root, 'out') };
};

const scene = (id: string, fields: Record<string, unknown> = {}) => ({
  [`app/scenes/${id}/${id}.scene.json`]: { id, sceneFile: `scenes/${id}/${id}.ts`, ...fields },
  [`app/scenes/${id}/${id}.ts`]: 'export const scene = async () => {};\n',
});

const font = (id: string, fields: Record<string, unknown> = {}) => ({
  [`app/fonts/${id}/${id}.font.json`]: { fileName: './Font.woff', name: `Font ${id}`, ...fields },
  [`app/fonts/${id}/Font.woff`]: FONT,
});

type OutputJson = {
  scenes: Record<string, { fonts?: Record<string, unknown>[]; __features: string[] }>;
  fonts?: Record<string, Record<string, unknown>>;
};

/** Gathers a tree, its console quiet; the output (null when nothing was written) and the logs */
const gather = (
  files: Record<string, unknown>,
  opts: { isProduction?: boolean; pipeline?: (srcDir: string) => PipelineRun } = {}
) => {
  const tree = makeTree(files);
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  const { isGathered } = gatherSceneData({
    ...tree,
    profiles: [],
    isProduction: !!opts.isProduction,
    pipeline: opts.pipeline?.(tree.srcDir),
  });
  const logs = {
    errors: error.mock.calls.map((call) => call.join(' ')),
    warnings: warn.mock.calls.map((call) => call.join(' ')),
  };
  error.mockRestore();
  warn.mockRestore();
  log.mockRestore();
  const dataFile = path.join(tree.outDir, GENERATED_APP_DATA_FILENAME);
  const json = fs.existsSync(dataFile)
    ? (JSON.parse(fs.readFileSync(dataFile, 'utf8')) as OutputJson)
    : null;
  return { isGathered, json, logs, ...tree };
};

/** A run with an optimized output for each font JSON (from `src/`); `extras` the extra outputs'
 * extensions past the atlas (a dynamic font's `.ttf` and `.json`, p395) */
const runWith =
  (fontJsons: string[], status: PipelineRunResult['status'] = 'optimized', extras: string[] = []) =>
  (srcDir: string): PipelineRun => ({
    results: new Map(
      fontJsons.map((rel) => {
        const jsonFile = path.join(srcDir, rel);
        const data = JSON.parse(fs.readFileSync(jsonFile, 'utf8')) as { fileName: string };
        const source = createFontSource(jsonFile, data);
        const result = {
          status,
          asset: { type: 'font', id: path.basename(rel, '.font.json'), jsonFile, source },
          output: { file: '', url: `/aek-assets/${rel}.layout.json`, bytes: 100 },
          extraOutputs: [
            { url: `/aek-assets/${rel}.atlas.ktx2`, bytes: 1000 },
            ...extras.map((extension) => ({
              url: `/aek-assets/${rel}.dyn${extension}`,
              bytes: 10,
            })),
          ],
          font: { atlas: { width: 64, height: 64, channels: 4 } },
          sourceBytes: 90,
          settings: { budget: { isOwn: false, profileTextures: {} } },
          textures: [],
          warnings: [],
          ...(status === 'optimized' ? {} : { reason: 'no ktx' }),
        } as unknown as PipelineRunResult;
        return [getFontAssetKey(jsonFile), result];
      })
    ),
  });

describe('fonts in the generated data', () => {
  it('writes the fonts a scene lists, once, and the development data’s fonts section', () => {
    const { isGathered, json } = gather({
      ...font('sans'),
      ...font('mono', { type: 'SDF' }),
      ...scene('a', { fonts: ['mono', 'sans', 'mono'] }),
      ...scene('b'),
    });
    expect(isGathered).toBe(true);
    expect(json?.scenes.a.fonts).toEqual([
      {
        id: 'mono',
        type: 'SDF',
        name: 'Font mono',
        __sourcePath: 'src/app/fonts/mono/mono.font.json',
      },
      {
        id: 'sans',
        type: 'MTSDF',
        name: 'Font sans',
        __sourcePath: 'src/app/fonts/sans/sans.font.json',
      },
    ]);
    expect(json?.scenes.a.__features).toEqual(['text']);
    expect(json?.scenes.b.fonts).toBeUndefined();
    expect(json?.scenes.b.__features).toEqual([]);
    expect(Object.keys(json?.fonts ?? {})).toEqual(['mono', 'sans']);
  });

  it('takes the layout’s and the atlas’s URLs and the figures from the run; production only the load’s fields', () => {
    const files = { ...font('sans'), ...scene('a', { fonts: ['sans'] }) };
    const pipeline = runWith(['app/fonts/sans/sans.font.json']);
    const dev = gather(files, { pipeline });
    expect(dev.json?.scenes.a.fonts?.[0]).toMatchObject({
      __url: '/aek-assets/app/fonts/sans/sans.font.json.layout.json',
      __atlasUrl: '/aek-assets/app/fonts/sans/sans.font.json.atlas.ktx2',
      __bytes: { in: 90, out: 1100 },
      __vramBytes: { in: 64 * 64 * 4, out: 64 * 64 * 4 },
    });
    const production = gather(files, { isProduction: true, pipeline });
    expect(production.json?.scenes.a.fonts).toEqual([
      {
        id: 'sans',
        type: 'MTSDF',
        __url: '/aek-assets/app/fonts/sans/sans.font.json.layout.json',
        __atlasUrl: '/aek-assets/app/fonts/sans/sans.font.json.atlas.ktx2',
        __bytes: { in: 90, out: 1100 },
        __vramBytes: { in: 64 * 64 * 4, out: 64 * 64 * 4 },
      },
    ]);
    expect(production.json?.fonts).toBeUndefined();
  });

  it('writes a dynamic font’s pages and its subset’s and kerning file’s URLs (p395)', () => {
    const dynamic = { dynamic: { scripts: ['LATIN'], maxPages: 2 } };
    const files = { ...font('sans', dynamic), ...scene('a', { fonts: ['sans'] }) };
    const json = 'app/fonts/sans/sans.font.json';
    const built = gather(files, {
      isProduction: true,
      pipeline: runWith([json], 'optimized', ['.ttf', '.json']),
    });
    expect(built.json?.scenes.a.fonts?.[0]).toEqual({
      id: 'sans',
      type: 'MTSDF',
      __url: `/aek-assets/${json}.layout.json`,
      __atlasUrl: `/aek-assets/${json}.atlas.ktx2`,
      __bytes: { in: 90, out: 1120 },
      __vramBytes: { in: 64 * 64 * 4, out: 64 * 64 * 4 },
      dynamic: {
        maxPages: 2,
        __subsetUrl: `/aek-assets/${json}.dyn.ttf`,
        __kerningUrl: `/aek-assets/${json}.dyn.json`,
      },
    });
    // Without kerning pairs, no kerning file; without a run, the pages alone
    const noKerning = gather(files, { pipeline: runWith([json], 'optimized', ['.ttf']) });
    expect(noKerning.json?.scenes.a.fonts?.[0].dynamic).toEqual({
      maxPages: 2,
      __subsetUrl: `/aek-assets/${json}.dyn.ttf`,
    });
    expect(gather(files).json?.scenes.a.fonts?.[0].dynamic).toEqual({ maxPages: 2 });
  });

  it('fails a production build whose shipped scene lists a font without an output', () => {
    const { isGathered, logs } = gather(
      { ...font('sans'), ...scene('a', { fonts: ['sans'] }) },
      { isProduction: true, pipeline: runWith(['app/fonts/sans/sans.font.json'], 'encoderMissing') }
    );
    expect(isGathered).toBe(false);
    expect(logs.errors.join('\n')).toMatch(/sans \(.*Font\.woff; a\): encoder missing/);
  });

  it('fails on a font id no font has, one two fonts give, and a missing font file', () => {
    const unknown = gather({ ...scene('a', { fonts: ['nope'] }) });
    expect(unknown.isGathered).toBe(false);
    expect(unknown.logs.errors.join('\n')).toMatch(/lists the font "nope", which no asset JSON/);

    const twice = gather({
      ...font('sans'),
      'app/scenes/x/sans.font.json': { fileName: '../../fonts/sans/Font.woff' },
    });
    expect(twice.isGathered).toBe(false);
    expect(twice.logs.errors.join('\n')).toMatch(/Duplicate font ID found: sans/);

    const missing = gather({ 'app/fonts/a/a.font.json': { fileName: './Gone.woff' } });
    expect(missing.isGathered).toBe(false);
    expect(missing.logs.errors.join('\n')).toMatch(/a\.font\.json: its font file .*Gone\.woff/);
  });
});

describe('a scene’s texts (p392 D2)', () => {
  type TextsJson = { texts?: Record<string, unknown>[]; fonts?: { id: string }[] };
  const textsOf = (json: OutputJson | null, id: string) =>
    json?.scenes[id] as unknown as TextsJson | undefined;

  it('appends the texts’ fonts to the scene’s fonts, once, and puts text in the manifest', () => {
    const { isGathered, json } = gather({
      ...font('sans'),
      ...font('mono'),
      ...scene('a', {
        fonts: ['mono'],
        texts: [
          { id: 'one', font: 'sans', text: 'A' },
          { id: 'two', font: 'sans' },
          { id: 'three', font: 'mono' },
        ],
      }),
      ...scene('b', { texts: [{ id: 'only', font: 'sans' }] }),
    });
    expect(isGathered).toBe(true);
    expect(textsOf(json, 'a')?.fonts?.map((f) => f.id)).toEqual(['mono', 'sans']);
    expect(textsOf(json, 'a')?.texts).toHaveLength(3);
    expect(textsOf(json, 'b')?.fonts?.map((f) => f.id)).toEqual(['sans']);
    expect(json?.scenes.b.__features).toEqual(['text']);
  });

  it('fails on a text’s unknown font and an id twice', () => {
    const unknown = gather({ ...scene('a', { texts: [{ id: 'one', font: 'nope' }] }) });
    expect(unknown.isGathered).toBe(false);
    expect(unknown.logs.errors.join('\n')).toMatch(/lists the font "nope"/);
    const twice = gather({
      ...font('sans'),
      ...scene('a', {
        texts: [
          { id: 'one', font: 'sans' },
          { id: 'one', font: 'sans' },
        ],
      }),
    });
    expect(twice.isGathered).toBe(false);
    expect(twice.logs.errors.join('\n')).toMatch(/The text 'one' is listed more than once/);
  });

  it('merges the scene’s save entry’s texts by id; production drops their debug data', () => {
    const files = {
      ...font('sans'),
      ...scene('a', {
        texts: [
          { id: 'one', font: 'sans', text: 'A', size: 2, entityOpts: { debugData: { name: 'x' } } },
          { id: 'two', font: 'sans', text: 'B' },
        ],
        __saveData: {
          a: [
            {
              texts: [
                { id: 'one', font: 'sans', text: 'Changed' },
                { id: 'added', font: 'sans' },
              ],
            },
          ],
        },
      }),
    };
    const dev = gather(files);
    expect(textsOf(dev.json, 'a')?.texts).toEqual([
      {
        id: 'one',
        font: 'sans',
        text: 'Changed',
        size: 2,
        entityOpts: { debugData: { name: 'x' } },
      },
      { id: 'two', font: 'sans', text: 'B' },
      { id: 'added', font: 'sans' },
    ]);
    const production = gather(files, { isProduction: true });
    expect(textsOf(production.json, 'a')?.texts?.[0]).toEqual({
      id: 'one',
      font: 'sans',
      text: 'Changed',
      size: 2,
      entityOpts: {},
    });
  });

  it('lists a scene’s texts for the collection', () => {
    expect(
      listSceneFontTexts({
        id: 'a',
        sceneFile: '',
        texts: [
          { id: 'one', font: 'sans', text: 'Hi' },
          { id: 'two', font: 'mono' },
        ],
      } as EngineSceneAsset)
    ).toEqual([
      { font: 'sans', text: 'Hi' },
      { font: 'mono', text: '' },
    ]);
  });
});

describe('a scene’s text decals (p397 D5)', () => {
  const wall = { position: { x: 0, y: 0, z: 0 }, normal: { x: 0, y: 0, z: 1 }, target: 'wall' };

  it('appends their fonts to the scene’s fonts, no material, and puts text and decals in the manifest', () => {
    const { isGathered, json } = gather({
      ...font('sans'),
      ...scene('a', {
        decals: [
          { ...wall, id: 'fragile', source: { kind: 'TEXT', text: 'FRAGILE', font: 'sans' } },
          { ...wall, id: 'plate', source: { kind: 'TEXT', text: 'ÆK 397', font: 'sans' } },
        ],
      }),
    });
    expect(isGathered).toBe(true);
    const out = json?.scenes.a as unknown as { fonts?: { id: string }[]; materials?: unknown[] };
    expect(out.fonts?.map((f) => f.id)).toEqual(['sans']);
    expect(out.materials ?? []).toEqual([]);
    expect([...(json?.scenes.a.__features ?? [])].sort()).toEqual(['decals', 'text']);
  });

  it('fails on a text decal’s unknown font, and on one with a material', () => {
    const textDecal = (fields: Record<string, unknown> = {}) => ({
      ...wall,
      id: 'sign',
      source: { kind: 'TEXT', text: 'A', font: 'nope' },
      ...fields,
    });
    expect(gather({ ...scene('a', { decals: [textDecal()] }) }).isGathered).toBe(false);
    const withMaterial = gather({
      ...font('sans'),
      ...scene('a', {
        decals: [textDecal({ source: { kind: 'TEXT', text: 'A', font: 'sans' }, material: 'x' })],
      }),
    });
    expect(withMaterial.isGathered).toBe(false);
    expect(withMaterial.logs.errors.join('\n')).toMatch(/text decal 'sign' takes no 'material'/);
  });

  it('lists their texts for the collection, after the scene’s texts', () => {
    expect(
      listSceneFontTexts({
        id: 'a',
        sceneFile: '',
        texts: [{ id: 'one', font: 'sans', text: 'Hi' }],
        decals: [
          { ...wall, id: 'sign', source: { kind: 'TEXT', text: 'Ä 1', font: 'mono' } },
          {
            ...wall,
            id: 'crack',
            source: { kind: 'ATLAS', atlas: 'walls', cell: 'crack' },
            material: 'm',
          },
        ],
      } as EngineSceneAsset)
    ).toEqual([
      { font: 'sans', text: 'Hi' },
      { font: 'mono', text: 'Ä 1' },
    ]);
  });
});

describe('a material’s text decals (p397 Phase 4)', () => {
  const lot = (text: string, fontId = 'sans') => ({
    source: { kind: 'TEXT', text, font: fontId },
    uv: { center: [0.5, 0.5], size: [0.8, 0.3] },
  });
  const material = (id: string, decals: unknown[]) => ({
    [`app/materials/${id}.material.json`]: { id, type: 'STANDARD', params: {}, decals },
  });
  const crate = (mat: unknown) => ({
    props: { appId: 'crate', geo: { type: 'BOX', params: {} }, mat },
  });

  it('appends their fonts to the scenes using the material, adds no texture, and names text and decals', () => {
    const { isGathered, json, logs } = gather({
      ...font('sans'),
      ...font('mono'),
      ...material('crateLot', [lot('LOT 1'), lot('LOT 2')]),
      ...scene('a', { materials: ['crateLot'] }),
      // A mesh's inline material
      ...scene('b', { meshes: [crate({ id: 'sign', type: 'BASIC', decals: [lot('B', 'mono')] })] }),
      ...scene('c'),
    });
    expect(logs.errors).toEqual([]);
    expect(isGathered).toBe(true);
    const out = json?.scenes as unknown as Record<
      string,
      { fonts?: { id: string }[]; textures?: unknown[]; __features: string[] }
    >;
    expect(out.a.fonts?.map((f) => f.id)).toEqual(['sans']);
    expect(out.a.textures ?? []).toEqual([]);
    expect([...out.a.__features].sort()).toEqual(['decals', 'text']);
    expect(out.b.fonts?.map((f) => f.id)).toEqual(['mono']);
    expect([...out.b.__features].sort()).toEqual(['decals', 'text']);
    expect(out.c.fonts).toBeUndefined();
  });

  it('fails on an unknown font, and refuses a blend and an ATLAS decal’s keys', () => {
    const unknown = gather({
      ...material('m', [lot('A', 'nope')]),
      ...scene('a', { materials: ['m'] }),
    });
    expect(unknown.isGathered).toBe(false);
    expect(unknown.logs.errors.join('\n')).toMatch(/nope/);
    const blend = gather({
      ...font('sans'),
      ...material('m', [{ ...lot('A'), source: { ...lot('A').source, blend: 'CUTOUT' } }]),
    });
    expect(blend.isGathered).toBe(false);
    const roughness = gather({
      ...font('sans'),
      ...material('m', [{ ...lot('A'), roughness: 0.5 }]),
    });
    expect(roughness.isGathered).toBe(false);
    expect(roughness.logs.errors.join('\n')).toMatch(/A text decal takes no 'roughness'/);
  });

  it('lists their texts for the collection, a listed material’s and mesh’s through the registries', () => {
    const { registries: reg } = createRegistries();
    reg.materials.crateLot = {
      id: 'crateLot',
      type: 'STANDARD',
      decals: [lot('LOT 7'), { ...lot('x'), source: { kind: 'ATLAS', atlas: 'a', cell: 'c' } }],
    } as unknown as Registries['materials'][string];
    reg.meshes.sign = crate({
      type: 'BASIC',
      decals: [lot('EXIT', 'mono')],
    }) as unknown as Registries['meshes'][string];
    const data = {
      id: 'a',
      sceneFile: '',
      texts: [{ id: 'one', font: 'sans', text: 'Hi' }],
      materials: ['crateLot', 'unknown', { id: 'inline', type: 'STANDARD', decals: [lot('IN')] }],
      meshes: ['sign', crate({ type: 'STANDARD', matOverrides: undefined })],
    } as unknown as EngineSceneAsset;
    expect(listSceneFontTexts(data, reg)).toEqual([
      { font: 'sans', text: 'Hi' },
      { font: 'sans', text: 'LOT 7' },
      { font: 'sans', text: 'IN' },
      { font: 'mono', text: 'EXIT' },
    ]);
    // Without the registries only the inline ones
    expect(listSceneFontTexts(data)).toEqual([
      { font: 'sans', text: 'Hi' },
      { font: 'sans', text: 'IN' },
    ]);
  });

  it('with the scene id, a listed material’s and mesh’s save entry for it first (p398 Phase 2)', () => {
    const { registries: reg } = createRegistries();
    reg.materials.crateLot = {
      id: 'crateLot',
      type: 'STANDARD',
      decals: [lot('LOT 7')],
      // The material editor's save: the whole list, in the scene's latest entry
      __saveData: { a: [{ decals: [lot('LOT 8'), lot('NEW', 'mono')] }, { decals: [] }] },
    } as unknown as Registries['materials'][string];
    reg.meshes.sign = {
      ...crate({ type: 'BASIC', decals: [lot('EXIT', 'mono')] }),
      __saveData: { a: [{ mat: { type: 'BASIC', decals: [lot('EXIT 2', 'mono')] } }] },
    } as unknown as Registries['meshes'][string];
    const data = {
      id: 'a',
      sceneFile: '',
      materials: ['crateLot'],
      meshes: ['sign'],
    } as unknown as EngineSceneAsset;
    expect(listSceneFontTexts(data, reg, 'a')).toEqual([
      { font: 'sans', text: 'LOT 8' },
      { font: 'mono', text: 'NEW' },
      { font: 'mono', text: 'EXIT 2' },
    ]);
    // Another scene's entries aren't this one's; no scene id: the files as written
    const asWritten = [
      { font: 'sans', text: 'LOT 7' },
      { font: 'mono', text: 'EXIT' },
    ];
    expect(listSceneFontTexts(data, reg, 'b')).toEqual(asWritten);
    expect(listSceneFontTexts(data, reg)).toEqual(asWritten);
  });
});

describe('the collected characters (D5)', () => {
  it('writes the charset file for the collecting fonts, and removes it when none collects', () => {
    const collecting = gather({
      ...font('sans', { charset: { collectFromScenes: true } }),
      ...font('mono'),
      ...scene('a'),
    });
    const file = path.join(collecting.outDir, FONT_CHARSETS_FILENAME);
    // No texts before the text() feature's: the font collects none yet
    expect(fs.readFileSync(file, 'utf8')).toBe('{\n  "sans": ""\n}\n');

    const { outDir } = collecting;
    writeFontCharsets(outDir, new Map());
    expect(fs.existsSync(file)).toBe(false);
  });

  /** Registries with the fonts (`collects`) and scenes (`debug`) the collection reads */
  const registries = (fonts: Record<string, boolean>, scenes: Record<string, boolean>) => {
    const { registries: reg } = createRegistries();
    for (const [id, collects] of Object.entries(fonts)) {
      const source = createFontSource(path.join(path.dirname(FONT), `${id}.font.json`), {
        fileName: `./${path.basename(FONT)}`,
        charset: { presets: ['DIGITS'], collectFromScenes: collects },
      });
      if ('error' in source) throw new Error(source.error);
      reg.fonts[id] = {
        id,
        jsonFile: source.jsonFile,
        sourcePath: '',
        file: source.file,
        font: source.font,
      };
    }
    for (const [id, isDebugScene] of Object.entries(scenes)) {
      reg.scenes.push({
        id,
        data: { id, sceneFile: `${id}.ts`, isDebugScene } as EngineSceneAsset,
        file: { file: '', fullPath: '', sourcePath: '' },
      });
    }
    return reg;
  };

  const TEXTS: Record<string, FontText[]> = {
    a: [
      { font: 'sans', text: 'ä 1+\n' },
      { font: 'mono', text: 'never' },
      { font: 'nope', text: 'x' },
    ],
    b: [{ font: 'sans', text: 'äÖ😀' }],
  };
  const listTexts = (data: EngineSceneAsset) => TEXTS[data.id as string] ?? [];

  it('collects each collecting font’s characters with the scenes writing them, no controls', () => {
    const reg = registries({ sans: true, mono: false }, { a: false, b: true });
    const collected = collectFontChars(reg, listTexts);
    expect([...collected.keys()]).toEqual(['sans']);
    expect([...(collected.get('sans') ?? [])]).toEqual([
      [0x20, new Set(['a'])],
      [0x2b, new Set(['a'])],
      [0x31, new Set(['a'])],
      [0xd6, new Set(['b'])],
      [0xe4, new Set(['a', 'b'])],
      [0x1f600, new Set(['b'])],
    ]);
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aek-gather-fonts-'));
    tempRoots.push(root);
    writeFontCharsets(root, collected);
    expect(JSON.parse(fs.readFileSync(path.join(root, FONT_CHARSETS_FILENAME), 'utf8'))).toEqual({
      sans: ' +1Öä😀',
    });
  });

  it('collects a text a listed material’s save entry writes (p398 Phase 2)', () => {
    const reg = registries({ sans: true }, { a: false, b: false });
    const decal = (text: string) => ({
      source: { kind: 'TEXT', text, font: 'sans' },
      uv: { center: [0.5, 0.5], size: [0.8, 0.3] },
    });
    reg.materials.crateLot = {
      id: 'crateLot',
      type: 'STANDARD',
      decals: [decal('AB')],
      __saveData: { b: [{ decals: [decal('Å')] }] },
    } as unknown as Registries['materials'][string];
    for (const scene of reg.scenes) scene.data.materials = ['crateLot'];
    expect([...(collectFontChars(reg).get('sans') ?? [])]).toEqual([
      [0x41, new Set(['a'])],
      [0x42, new Set(['a'])],
      [0xc5, new Set(['b'])],
    ]);
  });

  /** The log a staleness check writes, with a run whose sans was encoded with `encodedChars` */
  const reportWith = (reg: Registries, encodedChars: string, isProduction: boolean) => {
    const font = reg.fonts.sans;
    const source = createFontSource(
      font.jsonFile,
      { fileName: `./${path.basename(FONT)}`, charset: font.font.charset },
      { collected: [...encodedChars].map((c) => c.codePointAt(0) as number) }
    );
    const pipeline: PipelineRun = {
      results: new Map([
        [
          getFontAssetKey(font.jsonFile),
          { status: 'optimized', asset: { source } } as unknown as PipelineRunResult,
        ],
      ]),
    };
    const messages = { error: [] as string[], warn: [] as string[] };
    const log = {
      error: (message: string) => messages.error.push(message),
      warn: (message: string) => messages.warn.push(message),
    } as unknown as GatherLog;
    reportStaleFonts(
      { isProduction, pipeline, log } as GatherContext,
      reg,
      collectFontChars(reg, listTexts)
    );
    return messages;
  };

  it('warns on a font whose atlas lacks a collected character, naming them and the command', () => {
    const reg = registries({ sans: true }, { a: false, b: true });
    // Space, + and 1 are the DIGITS preset's or always in; ä, Ö and 😀 were collected before
    expect(reportWith(reg, 'äÖ😀', false)).toEqual({ error: [], warn: [] });
    expect(reportWith(reg, 'ä', false)).toEqual({
      error: [],
      warn: [
        'The font "sans" is stale: its atlas lacks 2 character(s) the scenes\' texts write ("Ö" U+00D6, "😀" U+1F600; b). Encode it: yarn assets --only sans (until then they draw its fallback glyph)',
      ],
    });
  });

  it('fails a production build only when a shipped scene writes a missing character', () => {
    const reg = registries({ sans: true }, { a: false, b: true });
    // Ö and 😀 are only the debug scene b's
    expect(reportWith(reg, 'ä', true).error).toEqual([]);
    expect(reportWith(reg, 'ä', true).warn).toHaveLength(1);
    // ä is the shipped scene a's too
    expect(reportWith(reg, '', true).error).toEqual([
      expect.stringMatching(/^The font "sans" is stale: .*"ä" U\+00E4.*; a, b\)/),
    ]);
  });
});
