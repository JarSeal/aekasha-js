import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi, type MockInstance } from 'vitest';
import { gatherSceneData } from '../gatherAppData';
import { GENERATED_APP_DATA_FILENAME } from './output';

// p396 Phase 3: a scene's placed decals through the gather, and D2: a material's decals, on small
// trees in a temp folder (as gather.test.ts' own).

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

/** A `DECAL` atlas `signs` (cells `stripe`, `arrow`; its slots `albedoAlpha`, `normalRough`) and a
 * material `crate` with `decals`, listed by scene `s` */
const materialFiles = (
  material: Record<string, unknown>,
  sceneFields: Record<string, unknown> = { materials: ['crate'] }
) => ({
  ...files(sceneFields),
  'app/textures/signs.textureAtlas.json': {
    id: 'signs',
    size: [512, 256],
    padding: 8,
    slots: { albedoAlpha: {}, normalRough: {} },
    cells: ['stripe', 'arrow'].map((id, i) => ({
      id,
      rect: [i * 256, 0, 256, 256],
      sources: { albedoAlpha: 'rock', normalRough: 'rock' },
    })),
  },
  'app/materials/crate.material.json': { id: 'crate', type: 'STANDARD', ...material },
});

const stripe = {
  source: { kind: 'ATLAS', atlas: 'signs', cell: 'stripe' },
  uv: { center: [0.5, 0.7], size: [0.3, 0.1] },
};

describe("p396 D2: a material's decals", () => {
  it('keeps them, adds the slots its type samples to the textures and names decals', () => {
    const decals = [stripe, { ...stripe, roughness: null, emissive: '#ff8000' }];
    const { isGathered, out } = gather(materialFiles({ decals }));
    expect(isGathered).toBe(true);
    const [crate] = out?.materials as { decals?: unknown }[];
    expect(crate.decals).toEqual(decals);
    expect(ids(out?.textures)).toEqual(['signs.albedoAlpha', 'signs.normalRough']);
    expect(out?.__features).toEqual(['decals']);
  });

  it("a basic material's decals sample the albedo slot alone", () => {
    const { out } = gather(materialFiles({ type: 'BASIC', decals: [stripe] }));
    expect(ids(out?.textures)).toEqual(['signs.albedoAlpha']);
  });

  it("reads a mesh's inline material, and a save entry's decals replace the material's", () => {
    const inline = {
      meshes: [
        { props: { geo: { type: 'BOX' }, mat: { id: 'm', type: 'BASIC', decals: [stripe] } } },
      ],
    };
    const { out } = gather(materialFiles({}, inline));
    expect(ids(out?.textures)).toEqual(['signs.albedoAlpha']);
    expect(out?.__features).toEqual(['decals']);

    const arrow = { ...stripe, source: { ...stripe.source, cell: 'arrow' } };
    const saved = gather(
      materialFiles({ decals: [stripe], __saveData: { s: [{ decals: [arrow] }] } })
    );
    expect((saved.out?.materials as { decals?: unknown }[])[0].decals).toEqual([arrow]);
  });

  // p398 D1: the material editor saves its decal list whole
  it("a save entry's decals replace the list whole: removed, reordered or emptied", () => {
    const arrow = { ...stripe, source: { ...stripe.source, cell: 'arrow' } };
    const savedDecals = (entryDecals: unknown[]) =>
      (
        gather(
          materialFiles({ decals: [stripe, arrow], __saveData: { s: [{ decals: entryDecals }] } })
        ).out?.materials as { decals?: unknown }[]
      )[0].decals;
    expect(savedDecals([arrow])).toEqual([arrow]);
    expect(savedDecals([arrow, stripe])).toEqual([arrow, stripe]);
    expect(savedDecals([])).toEqual([]);
  });

  it("a mesh save entry's material decals replace its inline material's whole", () => {
    const arrow = { ...stripe, source: { ...stripe.source, cell: 'arrow' } };
    const files = {
      ...materialFiles({}, { meshes: ['m'] }),
      'app/m.mesh.json': {
        props: {
          geo: { type: 'BOX' },
          mat: { id: 'm', type: 'STANDARD', decals: [stripe, arrow] },
        },
        __saveData: { s: [{ mat: { decals: [arrow] } }] },
      },
    };
    const { isGathered, out } = gather(files);
    expect(isGathered).toBe(true);
    const [mesh] = out?.meshes as { props: { mat: { decals?: unknown } } }[];
    expect(mesh.props.mat.decals).toEqual([arrow]);
  });

  it('names no feature for a material without decals', () => {
    expect(gather(materialFiles({ decals: [] })).out?.__features).toEqual([]);
  });

  it("fails on an atlas, slot or cell pass 1 hasn't, a type that takes none and more than 8", () => {
    const withSource = (fields: Record<string, unknown>) => ({
      decals: [{ ...stripe, source: { ...stripe.source, ...fields } }],
    });
    let result = gather(materialFiles(withSource({ atlas: 'nope' })));
    expect(result.isGathered).toBe(false);
    expect(result.errors).toMatch(/the material "crate"'s decal 0: no texture atlas .* "nope"/);
    result = gather(materialFiles(withSource({ cell: 'nope' })));
    expect(result.errors).toMatch(/has no cell "nope" \(cells: stripe, arrow\)/);
    // walls has an albedo slot alone: no albedoAlpha
    result = gather(materialFiles(withSource({ atlas: 'walls', cell: 'crack' })));
    expect(result.errors).toMatch(/the texture atlas "walls" has no slot "albedoAlpha"/);
    result = gather(materialFiles({ type: 'LINEBASIC', decals: [stripe] }));
    expect(result.isGathered).toBe(false);
    expect(result.errors).toMatch(/is a LINEBASIC material, which takes no decals/);
    expect(gather(materialFiles({ decals: Array(9).fill(stripe) })).isGathered).toBe(false);
  });
});

describe("p398 D3: a material's baked decals", () => {
  const baked = {
    source: { kind: 'BAKED', albedo: 'rock', normalRough: 'rockNr' },
    uv: { set: 1, center: [0.5, 0.5], size: [1, 1] },
  };
  /** The material files with the baked textures `rock` (in files()) and `rockNr` */
  const bakedFiles = (fields: Record<string, unknown>) => ({
    ...materialFiles(fields),
    'app/textures/rockNr.texture.json': { id: 'rockNr', fileName: albedo },
  });

  it('adds the textures its type samples, and keeps decalsSource out of a production build', () => {
    const decalsSource = [stripe];
    let result = gather(bakedFiles({ decals: [baked], decalsSource }));
    expect(result.isGathered).toBe(true);
    expect(ids(result.out?.textures)).toEqual(['rock', 'rockNr']);
    // decalsSource's atlas isn't loaded: only the decals are built
    expect(result.out?.__features).toEqual(['decals']);
    const [crate] = result.out?.materials as { decalsSource?: unknown }[];
    expect(crate.decalsSource).toEqual(decalsSource);

    result = gather(bakedFiles({ decals: [baked], decalsSource }), { isProduction: true });
    expect(result.isGathered).toBe(true);
    expect((result.out?.materials as { decalsSource?: unknown }[])[0].decalsSource).toBeUndefined();

    result = gather(bakedFiles({ type: 'BASIC', decals: [baked] }));
    expect(ids(result.out?.textures)).toEqual(['rock']);
  });

  it('fails on a baked texture no asset JSON has', () => {
    const result = gather(
      bakedFiles({ decals: [{ ...baked, source: { kind: 'BAKED', albedo: 'nope' } }] })
    );
    expect(result.isGathered).toBe(false);
    expect(result.errors).toMatch(/"nope"/);
  });
});
