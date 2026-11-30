import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi, type MockInstance } from 'vitest';
import { gatherSceneData } from '../gatherAppData';
import { GENERATED_APP_DATA_FILENAME } from './output';

// p396 Phase 3: a scene's placed decals through the gather, on small trees in a temp folder (as
// gather.test.ts' own).

const tempRoots: string[] = [];
let errorSpy: MockInstance<typeof console.error>;

/** Gathers a tree (path from src/ → JSON value or text; no profiles, no pipeline) */
const gather = (files: Record<string, unknown>, opts: { isProduction?: boolean } = {}) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aek-gather-decals-'));
  tempRoots.push(root);
  const srcDir = path.join(root, 'src');
  for (const [file, content] of Object.entries(files)) {
    const fullPath = path.join(srcDir, file);
    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    fs.writeFileSync(fullPath, typeof content === 'string' ? content : JSON.stringify(content));
  }
  const outDir = path.join(root, 'out');
  errorSpy.mockClear();
  const { isGathered } = gatherSceneData({
    srcDir,
    outDir,
    profiles: [],
    isProduction: !!opts.isProduction,
  });
  const dataFile = path.join(outDir, GENERATED_APP_DATA_FILENAME);
  const json = fs.existsSync(dataFile)
    ? (JSON.parse(fs.readFileSync(dataFile, 'utf8')) as {
        scenes: Record<string, Record<string, unknown>>;
      })
    : undefined;
  return { isGathered, out: json?.scenes.s, errors: errorSpy.mock.calls.flat().join('\n') };
};

const albedo = '/debugger/assets/testTextures/Poliigon_MetalRust_7642_BaseColor.jpg';
const crack = {
  id: 'crack',
  target: 'wall',
  position: { x: 0, y: 1, z: 0.1 },
  normal: { x: 0, y: 0, z: 1 },
  source: { kind: 'ATLAS', atlas: 'walls', cell: 'crack' },
  material: 'wallDecals',
};

/** An atlas `walls` (cells `crack`, `leak`), a material `wallDecals`, and scene `s` */
const files = (sceneFields: Record<string, unknown>) => ({
  'app/textures/rock.texture.json': { id: 'rock', fileName: albedo },
  'app/textures/walls.textureAtlas.json': {
    id: 'walls',
    size: [512, 512],
    padding: 8,
    slots: { albedo: {} },
    cells: [
      { id: 'crack', rect: [0, 0, 256, 256], sources: { albedo: 'rock' } },
      { id: 'leak', rect: [256, 0, 256, 256], sources: { albedo: 'rock' } },
    ],
  },
  'app/materials/wallDecals.material.json': { id: 'wallDecals', type: 'BASIC' },
  'app/scenes/s/s.scene.json': { id: 's', sceneFile: 'scenes/s/s.ts', ...sceneFields },
  'app/scenes/s/s.ts': 'export const scene = async () => {};\n',
});

const ids = (list: unknown) =>
  ((list ?? []) as ({ id?: string } | string)[]).map((entry) =>
    typeof entry === 'string' ? entry : entry.id
  );

beforeAll(() => {
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

afterAll(() => {
  vi.restoreAllMocks();
  for (const root of tempRoots) fs.rmSync(root, { recursive: true, force: true });
});

describe("p396 Phase 3: a scene's decals", () => {
  it('writes them as written, adds their material once, and names decals in the manifest', () => {
    const leak = {
      ...crack,
      id: 'leak',
      source: { kind: 'ATLAS', atlas: 'walls', cell: ['crack', 'leak'] },
      entityOpts: { debugData: { name: 'A leak' } },
    };
    const { isGathered, out } = gather(files({ decals: [crack, leak] }));
    expect(isGathered).toBe(true);
    expect(out?.decals).toEqual([crack, leak]);
    expect(ids(out?.materials)).toEqual(['wallDecals']);
    expect(out?.__features).toEqual(['decals']);
  });

  it('drops their debug data in production', () => {
    const decal = { ...crack, entityOpts: { disabled: true, debugData: { name: 'A crack' } } };
    const { out } = gather(files({ decals: [decal] }), { isProduction: true });
    expect(out?.decals).toEqual([{ ...crack, entityOpts: { disabled: true } }]);
  });

  it("merges the scene's save entry's decals by id, field by field, a new one appended", () => {
    const saved = { ...crack, id: 'saved', position: { x: 1, y: 1, z: 0.1 } };
    const { out } = gather(
      files({
        decals: [crack],
        __saveData: { s: [{ decals: [{ ...crack, opacity: 0.5 }, saved] }] },
      })
    );
    expect(out?.decals).toEqual([{ ...crack, opacity: 0.5 }, saved]);
  });

  it("fails on an atlas or cell pass 1 hasn't, an unknown material, an id twice and a decal without its target", () => {
    const source = (fields: Record<string, unknown>) => ({
      decals: [{ ...crack, source: { ...crack.source, ...fields } }],
    });
    let result = gather(files(source({ atlas: 'nope' })));
    expect(result.isGathered).toBe(false);
    expect(result.errors).toMatch(/decal "crack": no texture atlas .* "nope"/);
    result = gather(files(source({ cell: ['leak', 'nope'] })));
    expect(result.isGathered).toBe(false);
    expect(result.errors).toMatch(/has no cell "nope" \(cells: crack, leak\)/);
    expect(gather(files({ decals: [{ ...crack, material: 'nope' }] })).isGathered).toBe(false);
    expect(gather(files({ decals: [crack, crack] })).isGathered).toBe(false);
    const { target: _target, ...noTarget } = crack;
    expect(gather(files({ decals: [noTarget] })).isGathered).toBe(false);
  });
});
