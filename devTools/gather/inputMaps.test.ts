import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi, type MockInstance } from 'vitest';
import { gatherSceneData } from '../gatherAppData';
import type { SbpProfile } from '../sbp/config';
import { INPUT_MAPS_DECLARATION_FILENAME } from './inputMaps';
import { GENERATED_APP_DATA_FILENAME, PROFILES_DIR_NAME } from './output';

// p771 Phase 1: the input maps through the gather, on small trees in a temp folder (as
// gather.test.ts' own).

const tempRoots: string[] = [];
let errorSpy: MockInstance<typeof console.error>;
let warnSpy: MockInstance<typeof console.warn>;

type MapData = { id: string; listed?: boolean; __sourcePath?: string; actions: object };
type Json = {
  scenes: Record<string, { inputMaps?: MapData[] }>;
  appInputMaps?: MapData[];
};

/** Gathers a tree (path from src/ → JSON value or text; no pipeline) into a temp folder */
const gather = (
  files: Record<string, unknown>,
  opts: { isProduction?: boolean; profiles?: SbpProfile[] } = {}
) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aek-gather-inputmaps-'));
  tempRoots.push(root);
  const srcDir = path.join(root, 'src');
  for (const [file, content] of Object.entries(files)) {
    const fullPath = path.join(srcDir, file);
    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    fs.writeFileSync(fullPath, typeof content === 'string' ? content : JSON.stringify(content));
  }
  const outDir = path.join(root, 'out');
  errorSpy.mockClear();
  warnSpy.mockClear();
  const { isGathered, changedFiles } = gatherSceneData({
    srcDir,
    outDir,
    profiles: opts.profiles ?? [],
    isProduction: !!opts.isProduction,
  });
  const read = (file: string) =>
    fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, 'utf8')) as Json) : undefined;
  const declarationFile = path.join(outDir, INPUT_MAPS_DECLARATION_FILENAME);
  return {
    isGathered,
    changedFiles,
    outDir,
    json: read(path.join(outDir, GENERATED_APP_DATA_FILENAME)),
    profileJson: (id: string) =>
      read(path.join(outDir, PROFILES_DIR_NAME, id, GENERATED_APP_DATA_FILENAME)),
    declaration: fs.existsSync(declarationFile) ? fs.readFileSync(declarationFile, 'utf8') : null,
    errors: errorSpy.mock.calls.flat().join('\n'),
    warnings: warnSpy.mock.calls.flat().join('\n'),
  };
};

const scene = (id: string, fields: Record<string, unknown> = {}) => ({
  [`app/scenes/${id}/${id}.scene.json`]: { id, sceneFile: `scenes/${id}/${id}.ts`, ...fields },
  [`app/scenes/${id}/${id}.ts`]: 'export const scene = async () => {};\n',
});

/** A map whose id is its file name's (`walk`), named by scene `a` */
const walk = {
  name: 'Walking',
  groups: [{ id: 'move', title: 'Moving' }],
  actions: {
    move: { type: 'AXIS_2D', name: 'Move', groupId: 'move' },
    jump: { type: 'BUTTON', name: 'Jump' },
    'debug-step': { type: 'BUTTON', name: 'Step', listed: false },
  },
  bindings: { jump: [{ device: 'KEYBOARD', keys: [' '] }] },
};
/** An app-wide map: no scene names it */
const menu = {
  id: 'menu',
  context: 'MENU',
  actions: { open: { type: 'BUTTON', name: 'Open the menu' } },
  bindings: { open: [{ device: 'KEYBOARD', keys: ['Escape'] }] },
};
/** A map no help view lists */
const cheats = {
  id: 'cheats',
  listed: false,
  actions: { god: { type: 'BUTTON', name: 'God mode' } },
};

const files = {
  ...scene('a', { inputMaps: ['walk', 'cheats', 'walk'] }),
  ...scene('b'),
  'app/scenes/a/walk.inputMap.json': walk,
  'app/inputMaps/menu.inputMap.json': menu,
  'app/scenes/a/cheats.inputMap.json': cheats,
};

beforeAll(() => {
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

afterAll(() => {
  vi.restoreAllMocks();
  for (const root of tempRoots) fs.rmSync(root, { recursive: true, force: true });
});

describe('the input maps in the gather (p771 Phase 1)', () => {
  it("writes a scene's maps into its data, once each, in place of the ids", () => {
    const { isGathered, json } = gather(files);
    expect(isGathered).toBe(true);
    const maps = json?.scenes.a.inputMaps ?? [];
    expect(maps.map((map) => map.id)).toEqual(['walk', 'cheats']);
    // The id from the file name, the file in development data, `listed: false` kept: it works
    expect(maps[0]).toMatchObject({
      id: 'walk',
      name: 'Walking',
      groups: [{ id: 'move', title: 'Moving' }],
      bindings: { jump: [{ device: 'KEYBOARD', keys: [' '] }] },
      __sourcePath: 'src/app/scenes/a/walk.inputMap.json',
    });
    expect(maps[0]).not.toHaveProperty('$schema');
    expect(maps[1]).toMatchObject({ id: 'cheats', listed: false });
    expect(json?.scenes.b.inputMaps).toBeUndefined();
  });

  it('writes the maps no scene names as the app-wide ones', () => {
    const { json } = gather(files);
    expect(json?.appInputMaps?.map((map) => map.id)).toEqual(['menu']);
  });

  it('writes no app-wide section without one', () => {
    const { json } = gather({
      ...scene('a', { inputMaps: ['walk'] }),
      'app/walk.inputMap.json': walk,
    });
    expect(json).not.toHaveProperty('appInputMaps');
  });

  it('ships the same maps in production, without their files', () => {
    const { json } = gather(files, { isProduction: true });
    expect(json?.scenes.a.inputMaps?.map((map) => map.id)).toEqual(['walk', 'cheats']);
    expect(json?.scenes.a.inputMaps?.[0]).not.toHaveProperty('__sourcePath');
    expect(json?.scenes.a.inputMaps?.[0]).toHaveProperty('name', 'Walking');
    expect(json?.appInputMaps?.map((map) => map.id)).toEqual(['menu']);
    expect(json?.appInputMaps?.[0]).not.toHaveProperty('__sourcePath');
  });

  it("keeps a map only a debug scene names out of a production build's app-wide ones", () => {
    const debugOnly = {
      ...scene('a'),
      ...scene('dbg', { isDebugScene: true, inputMaps: ['walk'] }),
      'app/walk.inputMap.json': walk,
    };
    expect(gather(debugOnly, { isProduction: true }).json).not.toHaveProperty('appInputMaps');
    expect(gather(debugOnly).json?.scenes.dbg.inputMaps?.[0]).toHaveProperty('id', 'walk');
  });

  it("follows the scene's save entry", () => {
    const { json } = gather({
      ...files,
      ...scene('a', { inputMaps: ['walk'], __saveData: { a: [{ inputMaps: ['menu'] }] } }),
    });
    expect(json?.scenes.a.inputMaps?.map((map) => map.id)).toEqual(['menu']);
    expect(json?.appInputMaps?.map((map) => map.id).sort()).toEqual(['cheats', 'walk']);
  });

  it('fails on an id no input map has, and on an id two maps give', () => {
    const unknown = gather({ ...files, ...scene('b', { inputMaps: ['fly'] }) });
    expect(unknown.isGathered).toBe(false);
    expect(unknown.errors).toContain(`Scene "b" lists the input map "fly"`);

    const twice = gather({ ...files, 'app/other/walk.inputMap.json': walk });
    expect(twice.isGathered).toBe(false);
    expect(twice.errors).toContain('Duplicate input map ID found: walk');
  });

  it('fails on an invalid map, naming the file and the binding', () => {
    const { isGathered, errors } = gather({
      ...files,
      'app/scenes/a/walk.inputMap.json': {
        ...walk,
        bindings: { jump: [{ device: 'GAMEPAD', stick: 'LEFT' }] },
      },
    });
    expect(isGathered).toBe(false);
    expect(errors).toContain('input map file app/scenes/a/walk.inputMap.json');
  });

  it("warns on an action's group no map defines", () => {
    const { isGathered, warnings } = gather({
      ...files,
      'app/inputMaps/menu.inputMap.json': {
        ...menu,
        actions: { open: { type: 'BUTTON', name: 'Open', groupId: 'nowhere' } },
      },
    });
    expect(isGathered).toBe(true);
    expect(warnings).toContain('the action "open" names the group "nowhere"');
    // Another map's group is the action's
    const shared = gather({
      ...files,
      'app/inputMaps/menu.inputMap.json': {
        ...menu,
        actions: { open: { type: 'BUTTON', name: 'Open', groupId: 'move' } },
      },
    });
    expect(shared.warnings).not.toContain('names the group');
  });

  it("declares every map's action types for aekasha's InputMapDefs", () => {
    const { declaration, changedFiles, outDir } = gather(files);
    expect(declaration).toContain("declare module 'aekasha' {\n  interface InputMapDefs {\n");
    expect(declaration).toContain(
      "    walk: {\n      move: { type: 'AXIS_2D' };\n      jump: { type: 'BUTTON' };\n      \"debug-step\": { type: 'BUTTON' };\n    };\n"
    );
    // Sorted by id, whatever the walk's order
    const ids = [...(declaration ?? '').matchAll(/^ {4}(\w+): \{$/gm)].map((match) => match[1]);
    expect(ids).toEqual(['cheats', 'menu', 'walk']);
    expect(changedFiles).toContain(path.join(outDir, INPUT_MAPS_DECLARATION_FILENAME));
  });

  it('writes no declaration without a map', () => {
    expect(gather(scene('a')).declaration).toBeNull();
  });

  it("gives an embed profile the app's maps", () => {
    const { profileJson } = gather(files, {
      profiles: [{ id: 'tiny', entry: 'src/app/profiles/tiny/tiny.embed.ts', scenes: ['b'] }],
    });
    expect(profileJson('tiny')?.appInputMaps?.map((map) => map.id)).toEqual(['menu']);
    expect(Object.keys(profileJson('tiny')?.scenes ?? {})).toEqual(['b']);
  });
});
