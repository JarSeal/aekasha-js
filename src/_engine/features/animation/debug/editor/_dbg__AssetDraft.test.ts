import { describe, expect, test } from 'vitest';
import {
  createAssetDrafts,
  createDraftOverlay,
  isFileUnchanged,
  isSameJson,
  listChangedPaths,
  parseAssetDrafts,
  pruneAssetDrafts,
  readJsonPath,
  setDraftValue,
  toWrittenJson,
  writeJsonPath,
} from './_dbg__AssetDraft';

const RIG = {
  importedAsset: 'hero',
  roles: { HIPS: 'pelvis', HEAD: 'head' },
  sockets: { weaponR: { role: 'RIGHT_HAND', position: { x: 0, y: 0.1, z: 0 } } },
  id: 'heroRig',
};

describe('JSON values and paths', () => {
  test('the same JSON: keys in any order, an undefined key as none, arrays in order', () => {
    expect(isSameJson({ a: 1, b: [1, { c: 2 }] }, { b: [1, { c: 2 }], a: 1 })).toBe(true);
    expect(isSameJson({ a: 1, b: undefined }, { a: 1 })).toBe(true);
    expect(isSameJson([1, 2], [2, 1])).toBe(false);
    expect(isSameJson({ a: null }, { a: undefined })).toBe(false);
    expect(isSameJson({ a: [] }, { a: {} })).toBe(false);
  });

  test('a value read and written at a path, the rest shared', () => {
    expect(readJsonPath(RIG, ['sockets', 'weaponR', 'position', 'y'])).toBe(0.1);
    expect(readJsonPath(RIG, ['roles', 0])).toBeUndefined();
    const next = writeJsonPath(RIG, ['sockets', 'weaponR', 'role'], 'LEFT_HAND') as typeof RIG;
    expect(next.sockets.weaponR.role).toBe('LEFT_HAND');
    expect(RIG.sockets.weaponR.role).toBe('RIGHT_HAND');
    expect(next.roles).toBe(RIG.roles);
    expect(next.sockets.weaponR.position).toBe(RIG.sockets.weaponR.position);
    // undefined takes the key out
    expect(writeJsonPath(RIG, ['roles', 'HEAD'], undefined)).toMatchObject({
      roles: { HIPS: 'pelvis' },
    });
    expect(writeJsonPath(RIG, [], { a: 1 })).toEqual({ a: 1 });
  });

  test('an array item is replaced, never added or removed by its index', () => {
    const json = { list: [1, 2, 3] };
    expect(writeJsonPath(json, ['list', 1], 5)).toEqual({ list: [1, 5, 3] });
    expect(() => writeJsonPath(json, ['list', 3], 4)).toThrow(/edited whole/);
    expect(() => writeJsonPath(json, ['list', 0], undefined)).toThrow(/edited whole/);
    expect(writeJsonPath(json, ['list'], [1, 3])).toEqual({ list: [1, 3] });
    // A key taken out of an item is no removal of the item (a field back at its default)
    const rows = { rows: [{ a: 1, b: 2 }] };
    expect(writeJsonPath(rows, ['rows', 0, 'b'], undefined)).toEqual({ rows: [{ a: 1 }] });
    expect(rows.rows[0]).toEqual({ a: 1, b: 2 });
    expect(() => writeJsonPath(json, ['gone', 'a'], 1)).toThrow(/no object/);
  });
});

describe('a draft', () => {
  test('begins at the file, takes each edit, and is dropped back at its base', () => {
    const drafts = createAssetDrafts();
    setDraftValue(drafts, 'rigs', 'heroRig', RIG, ['roles', 'HEAD'], 'head_01');
    expect(drafts.rigs.heroRig.base).toBe(RIG);
    expect(drafts.rigs.heroRig.json.roles).toEqual({ HIPS: 'pelvis', HEAD: 'head_01' });
    setDraftValue(drafts, 'rigs', 'heroRig', RIG, ['roles', 'NECK'], 'neck');
    expect(Object.keys(drafts.rigs.heroRig.json.roles as object)).toEqual(['HIPS', 'HEAD', 'NECK']);
    setDraftValue(drafts, 'rigs', 'heroRig', RIG, ['roles', 'NECK'], undefined);
    setDraftValue(drafts, 'rigs', 'heroRig', RIG, ['roles', 'HEAD'], 'head');
    expect(drafts.rigs).toEqual({});
    expect(() => setDraftValue(drafts, 'rigs', 'heroRig', RIG, [], [])).toThrow(/JSON object/);
  });

  test('pruned when the file holds it or is gone, kept when the file changed otherwise', () => {
    const drafts = createAssetDrafts();
    const edited = { ...RIG, roles: { HIPS: 'root' } };
    drafts.rigs = {
      saved: { base: RIG, json: edited },
      gone: { base: RIG, json: edited },
      changed: { base: RIG, json: edited },
    };
    const files: Record<string, object | null> = {
      saved: { ...edited },
      gone: null,
      changed: { ...RIG, importedAsset: 'other' },
    };
    expect(pruneAssetDrafts(drafts, (_, id) => files[id] as never)).toEqual([
      { type: 'rigs', id: 'saved', reason: 'SAVED' },
      { type: 'rigs', id: 'gone', reason: 'GONE' },
    ]);
    expect(Object.keys(drafts.rigs)).toEqual(['changed']);
  });

  test('read back from localStorage: only drafts of known types with both documents', () => {
    expect(
      parseAssetDrafts({
        rigs: { a: { base: { x: 1 }, json: { x: 2 } }, b: { base: { x: 1 } }, c: 4 },
        clipSets: 'no',
        animGraphs: { g: { base: { layers: [] }, json: { layers: [], name: 'G' } } },
        meshes: { m: { base: {}, json: {} } },
      })
    ).toEqual({
      rigs: { a: { base: { x: 1 }, json: { x: 2 } } },
      clipSets: {},
      animGraphs: { g: { base: { layers: [] }, json: { layers: [], name: 'G' } } },
    });
    expect(parseAssetDrafts(null)).toEqual(createAssetDrafts());
  });
});

describe('the file', () => {
  test("unchanged: its $schema aside, a missing id as the asset's", () => {
    const { id: _, ...file } = RIG;
    expect(isFileUnchanged(RIG, { $schema: '../x.json', ...file }, 'heroRig')).toBe(true);
    expect(isFileUnchanged(RIG, { ...file, id: 'heroRig' }, 'heroRig')).toBe(true);
    expect(isFileUnchanged(RIG, { ...file, id: 'other' }, 'heroRig')).toBe(false);
    expect(isFileUnchanged(RIG, { ...file, roles: {} }, 'heroRig')).toBe(false);
  });

  test("written in the file's key order, its $schema first, an id it had none of left out", () => {
    const file = {
      $schema: '../rig.schema.json',
      sockets: { weaponR: { position: { x: 0, y: 0.1, z: 0 }, role: 'RIGHT_HAND' } },
      importedAsset: 'hero',
      roles: { HEAD: 'head', HIPS: 'pelvis' },
    };
    const json = { ...RIG, roles: { HIPS: 'pelvis', HEAD: 'head', NECK: 'neck' } };
    const written = toWrittenJson(json, file, 'heroRig');
    expect(JSON.stringify(written)).toBe(
      JSON.stringify({
        $schema: '../rig.schema.json',
        sockets: { weaponR: { position: { x: 0, y: 0.1, z: 0 }, role: 'RIGHT_HAND' } },
        importedAsset: 'hero',
        roles: { HEAD: 'head', HIPS: 'pelvis', NECK: 'neck' },
      })
    );
    // A file with its id keeps it, one renamed in the draft is written
    expect(toWrittenJson(json, { ...file, id: 'heroRig' }, 'heroRig').id).toBe('heroRig');
    expect(toWrittenJson({ ...json, id: 'x' }, file, 'heroRig').id).toBe('x');
  });

  test('the changed paths, each the shallowest naming one change, four parts deep at most', () => {
    const json = writeJsonPath(
      writeJsonPath(RIG, ['sockets', 'weaponR', 'position', 'y'], 0.2),
      ['roles', 'NECK'],
      'neck'
    );
    expect(listChangedPaths(RIG, json)).toEqual(['roles.NECK', 'sockets.weaponR.position.y']);
    const graph = { layers: [{ states: { idle: { motion: { slot: 'idle' } } } }] };
    const deep = writeJsonPath(graph, ['layers', 0, 'states', 'idle', 'motion', 'slot'], 'rest');
    expect(listChangedPaths(graph, deep)).toEqual(['layers.0.states.idle']);
    // An array of another length is one change
    expect(listChangedPaths({ list: [1] }, { list: [1, 2] })).toEqual(['list']);
    expect(listChangedPaths(RIG, RIG)).toEqual([]);
  });
});

describe("the drafts over the project's data", () => {
  test('a drafted entry its document with its path, the same objects while nothing changed', () => {
    const overlay = createDraftOverlay();
    const data = {
      rigs: { heroRig: { ...RIG, __sourcePath: 'src/app/hero.rig.json' }, other: { id: 'other' } },
      clipSets: { base: { id: 'base', clips: {} } },
    };
    const drafts = createAssetDrafts();
    expect(overlay(data, drafts)).toBe(data);
    setDraftValue(drafts, 'rigs', 'heroRig', RIG, ['roles', 'HEAD'], 'head_01');
    // A draft of an id the data lacks is left out
    drafts.animGraphs.gone = { base: {}, json: { layers: [] } };
    const shown = overlay(data, drafts);
    expect(shown).not.toBe(data);
    expect(shown.rigs.heroRig).toEqual({
      ...RIG,
      roles: { HIPS: 'pelvis', HEAD: 'head_01' },
      __sourcePath: 'src/app/hero.rig.json',
    });
    expect(shown.rigs.other).toBe(data.rigs.other);
    expect(shown.clipSets).toBe(data.clipSets);
    expect(shown).not.toHaveProperty('animGraphs');
    expect(overlay(data, drafts)).toBe(shown);
    // Another document: a new entry for it, the others' kept
    const before = shown.rigs.heroRig;
    setDraftValue(drafts, 'rigs', 'heroRig', RIG, ['roles', 'HEAD'], 'head_02');
    const next = overlay(data, drafts);
    expect(next).not.toBe(shown);
    expect(next.rigs.heroRig).not.toBe(before);
    expect(next.rigs.other).toBe(data.rigs.other);
  });
});
