import { beforeEach, describe, expect, it, vi } from 'vitest';

// p398 D2: the placed decals' save source: the changes it collects from `AEK_debugDecals` and the
// scene entry items it builds. The kept edits and the generated data are this test's.
const m = vi.hoisted(() => ({
  store: {} as Record<string, unknown>,
  scenes: {} as Record<string, unknown>,
}));
vi.mock(import('../../../utils/LocalAndSessionStorage'), async (importOriginal) => ({
  ...(await importOriginal()),
  lsGetItem: (key: string) => structuredClone(m.store[key] ?? {}) as never,
}));
vi.mock(import('../../../kernel/scene/Scene'), async (importOriginal) => ({
  ...(await importOriginal()),
  getGeneratedAppData: () => ({ scenes: m.scenes }) as never,
}));

import type { DecalEntityDef } from '../DecalSchema';
import { LS_DECALS_KEY, type DecalDebugEdits } from './DecalDebugStorage';
import { collectDecalChanges } from './_dbg__DecalSave';

const PATH = 'src/app/scenes/demo/demo.scene.json';

const crack = (fields: Partial<DecalEntityDef> = {}): DecalEntityDef => ({
  id: 'crack',
  target: 'wall',
  position: { x: 0, y: 0, z: 0 },
  normal: { x: 0, y: 0, z: 1 },
  source: { kind: 'ATLAS', atlas: 'walls', cell: 'crack' },
  material: 'walls_cutout',
  ...fields,
});
const stain = crack({ id: 'stain', source: { kind: 'ATLAS', atlas: 'walls', cell: 'stain' } });

/** The scene's file and its development data (the file with its latest entry applied) */
const setScene = (file: Record<string, unknown>, devDecals = file.decals) => {
  m.scenes = { demo: { __sourcePath: PATH, decals: devDecals } };
  return file;
};

const keep = (decals: Record<string, DecalDebugEdits>) => {
  m.store[LS_DECALS_KEY] = { demo: decals };
};

/** The one change's write for the file */
const build = (file: unknown) => {
  const changes = collectDecalChanges();
  expect(changes).toHaveLength(1);
  return changes[0].build({ json: file } as never) as {
    saveData: { sceneId: string; entry: { decals?: unknown[] } };
  } | null;
};

beforeEach(() => {
  m.store = {};
  m.scenes = {};
});

describe('collectDecalChanges', () => {
  it("collects each kept decal's changed keys, skips edits back to the scene's values, and names an unsaveable one", () => {
    setScene({ decals: [crack({ opacity: 0.5 })] });
    keep({
      crack: { opacity: 0.8, color: '#ffffff', up: { x: 0, y: 1, z: 0 } },
      gone: { opacity: 0.2 },
    });
    const changes = collectDecalChanges();
    expect(
      changes.map((change) => [change.id, change.summary, change.unsaveable, change.path])
    ).toEqual([
      ['demo:crack', ['decals.crack.opacity'], undefined, PATH],
      ['demo:gone', ['decals.gone.opacity'], "not in the scene JSON's decals", null],
    ]);
    keep({ crack: { opacity: 0.5 } });
    expect(collectDecalChanges()).toEqual([]);
  });
});

describe('the entry item', () => {
  it("repeats the required fields and holds the changed ones, the list's other items kept", () => {
    const file = setScene({
      decals: [crack(), stain],
      __saveData: { demo: [{ decals: [{ ...stain, opacity: 0.3 }] }] },
    });
    keep({ crack: { position: { x: 0.5, y: 0, z: 0 }, rotation: 0.4, color: '#ff0000' } });
    expect(build(file)?.saveData).toEqual({
      sceneId: 'demo',
      entry: {
        decals: [
          { ...stain, opacity: 0.3 },
          {
            id: 'crack',
            target: 'wall',
            position: { x: 0.5, y: 0, z: 0 },
            normal: { x: 0, y: 0, z: 1 },
            source: { kind: 'ATLAS', atlas: 'walls', cell: 'crack' },
            material: 'walls_cutout',
            rotation: 0.4,
            color: '#ff0000',
          },
        ],
      },
    });
  });

  it('writes null for a field the file writes that an edit set back to its default, and nothing for one it leaves out', () => {
    const file = setScene({ decals: [crack({ size: 0.6 })] }, [crack({ size: 0.6 })]);
    keep({ crack: { size: null, depth: null } });
    const [item] = build(file)!.saveData.entry.decals as Record<string, unknown>[];
    expect(item.size).toBeNull();
    expect(item).not.toHaveProperty('depth');
  });

  it("puts disabled into the file's entity options, and gives a text decal over the file's atlas one a null material", () => {
    const file = setScene({
      decals: [crack({ entityOpts: { userData: { a: 1 } } })],
    });
    keep({
      crack: { disabled: true, source: { kind: 'TEXT', text: 'HI', font: 'plexMono' } },
    });
    const [item] = build(file)!.saveData.entry.decals as Record<string, unknown>[];
    expect(item).toEqual({
      id: 'crack',
      target: 'wall',
      position: { x: 0, y: 0, z: 0 },
      normal: { x: 0, y: 0, z: 1 },
      source: { kind: 'TEXT', text: 'HI', font: 'plexMono' },
      material: null,
      entityOpts: { userData: { a: 1 }, disabled: true },
    });
  });

  it("drops the item, and an emptied list, when the edits are the file's (a colour by its value)", () => {
    const file = setScene(
      {
        decals: [crack({ color: { r: 255, g: 0, b: 0 } })],
        __saveData: { demo: [{ decals: [crack({ opacity: 0.4 })] }] },
      },
      [crack({ color: { r: 255, g: 0, b: 0 }, opacity: 0.4 })]
    );
    keep({ crack: { opacity: 1, color: '#ff0000' } });
    expect(build(file)?.saveData).toEqual({ sceneId: 'demo', entry: {} });
  });
});
