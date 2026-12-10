import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import z from 'zod';
import { expandUnionIssues, isGatheredJsonFile, validateGatheredJson } from './gatheredJson';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SRC = path.join(REPO_ROOT, 'src');

// Every gathered asset JSON in src/, as the gatherer walks it
const assetFiles = (fs.readdirSync(SRC, { recursive: true }) as string[])
  .filter((file) => isGatheredJsonFile(file))
  .map((file) => path.relative(REPO_ROOT, path.join(SRC, file)))
  .sort();

const readJson = (file: string) =>
  JSON.parse(fs.readFileSync(path.join(REPO_ROOT, file), 'utf8')) as Record<string, unknown>;

const omit = (json: Record<string, unknown>, key: string) =>
  Object.fromEntries(Object.entries(json).filter(([k]) => k !== key));

/** The first repo asset with this suffix, to break one thing in */
const firstOf = (suffix: string) => {
  const file = assetFiles.find((f) => f.endsWith(suffix));
  if (!file) throw new Error(`No ${suffix} in src/ to derive a bad fixture from`);
  return { file, json: readJson(file) };
};

describe('the repo’s asset JSONs', () => {
  test('there are some', () => {
    expect(assetFiles.length).toBeGreaterThan(50);
  });

  test.each(assetFiles)('%s passes its schema', (file) => {
    expect(validateGatheredJson(file, readJson(file))).toBeNull();
  });
});

describe('bad assets fail', () => {
  // Each is a repo asset with one thing broken, and must fail at the broken path or inside it (the
  // unions discriminate on `type`, so a light's bad field is reported at the field).
  const cases: [string, string, string, (json: Record<string, unknown>) => unknown][] = [
    ['a scene without an id', '.scene.json', 'id', (json) => omit(json, 'id')],
    ['a scene without a sceneFile', '.scene.json', 'sceneFile', (json) => omit(json, 'sceneFile')],
    ['a camera without camProps', '.camera.json', 'camProps', (json) => omit(json, 'camProps')],
    [
      'a light of an unknown type',
      '.light.json',
      'lightProps.type',
      (json) => ({ ...json, lightProps: { ...(json.lightProps as object), type: 'LASER' } }),
    ],
    [
      'a light with a string intensity',
      '.light.json',
      'lightProps.intensity',
      (json) => ({ ...json, lightProps: { ...(json.lightProps as object), intensity: 'bright' } }),
    ],
    [
      'a shadow map size that isn’t a pair',
      '.light.json',
      'lightProps.shadowMapSize',
      (json) => ({ ...json, lightProps: { type: 'DIRECTIONAL', shadowMapSize: [1024, 1024, 1] } }),
    ],
    [
      'a spot light whose map isn’t a texture id',
      '.light.json',
      'lightProps.map',
      (json) => ({ ...json, lightProps: { type: 'SPOT', map: { image: 'x' } } }),
    ],
    [
      'a camera with a string fov',
      '.camera.json',
      'camProps.fov',
      (json) => ({ ...json, camProps: { type: 'PERSPECTIVE', fov: 'wide' } }),
    ],
    [
      'a geometry with a string param',
      '.geometry.json',
      'geoProps.params.radius',
      (json) => ({ ...json, geoProps: { type: 'SPHERE', params: { radius: 'big' } } }),
    ],
    [
      'an impostor of an unknown kind',
      '.impostor.json',
      'kind',
      (json) => ({ ...json, kind: 'SPHERE' }),
    ],
    ['a material that is an array', '.material.json', '', () => []],
    [
      'a material of an unknown type',
      '.material.json',
      'type',
      (json) => ({ ...omit(json, 'tslFile'), type: 'GLASS' }),
    ],
    [
      'a TSL material without its tslFile',
      '.material.json',
      'tslFile',
      (json) => ({ ...omit(json, 'tslFile'), type: 'STANDARDNODEMATERIAL' }),
    ],
    [
      'a scene with an inline mesh without props',
      '.scene.json',
      'meshes.0',
      (json) => ({ ...json, meshes: [{ entityOpts: {} }] }),
    ],
    [
      'a scene with an inline mesh whose geometry has a bad param',
      '.scene.json',
      'meshes.0.props.geo',
      (json) => ({
        ...json,
        meshes: [{ props: { geo: { type: 'BOX', params: { width: 'wide' } }, mat: 'grey' } }],
      }),
    ],
    [
      'a scene with an inline import without a fileName',
      '.scene.json',
      'importedAssets.0',
      (json) => ({ ...json, importedAssets: [{ id: 'x' }] }),
    ],
    [
      'a scene with an inline import of a file relative to the JSON',
      '.scene.json',
      'importedAssets.0',
      (json) => ({ ...json, importedAssets: [{ fileName: './model.glb' }] }),
    ],
    [
      'a save entry that is not a list',
      '.scene.json',
      '__saveData.someScene',
      (json) => ({ ...json, __saveData: { someScene: { id: 'x' } } }),
    ],
  ];

  test.each(cases)('%s', (_name, suffix, issuePath, breakIt) => {
    const { file, json } = firstOf(suffix);
    const issues = validateGatheredJson(file, breakIt(json));
    const paths = issues?.map((issue) => issue.path) ?? [];
    expect(
      paths.some((p) => p === issuePath || !issuePath || p.startsWith(`${issuePath}.`)),
      `issues at ${JSON.stringify(paths)}`
    ).toBe(true);
  });

  test('a file that isn’t a gathered type isn’t validated', () => {
    expect(validateGatheredJson('src/app/notes.json', { anything: true })).toBeNull();
  });
});

describe('an id from the file name', () => {
  test.each(['app/fogs/valley.fog.json', 'app/skyboxes/clear.skybox.json'])(
    '%s without an id passes, one with a number for an id fails',
    (file) => {
      const json = file.endsWith('.fog.json')
        ? { mode: 'LINEAR' }
        : { base: { type: 'COLOR', color: '#000000' } };
      expect(validateGatheredJson(file, json)).toBeNull();
      expect(validateGatheredJson(file, { ...json, id: 5 })).not.toBeNull();
    }
  );
});

describe('expandUnionIssues', () => {
  const messages = (schema: z.ZodType, value: unknown) => {
    const result = schema.safeParse(value);
    return result.success
      ? []
      : expandUnionIssues(result.error.issues).map((i) => `${i.path.join('.')}: ${i.message}`);
  };
  const spec = z.union([
    z.discriminatedUnion('kind', [
      z.strictObject({ kind: z.literal('A'), size: z.number().optional() }),
      z.strictObject({ kind: z.literal('B') }),
    ]),
    z.strictObject({ kind: z.string(), params: z.record(z.string(), z.unknown()).optional() }),
  ]);

  test('shows the one branch past its type check', () => {
    const optimize = z.union([z.literal(false), z.strictObject({ level: z.number() })]);
    expect(messages(optimize, { level: 'x' })).toEqual([
      'level: Invalid input: expected number, received string',
    ]);
  });

  test('takes an unknown discriminator as a mismatch (p846)', () => {
    expect(messages(spec, { kind: 'C', params: 3 })).toEqual([
      'params: Invalid input: expected record, received number',
    ]);
  });

  test('shows branches failing the same way once (p846)', () => {
    // Both branches take kind A, and both refuse the key
    expect(messages(spec, { kind: 'A', extra: 1 })).toEqual([': Unrecognized key: "extra"']);
    const twoShapes = z.union([
      z.strictObject({ a: z.number() }),
      z.strictObject({ a: z.number(), b: z.string().optional() }),
    ]);
    expect(messages(twoShapes, { a: 1, c: 1 })).toEqual([': Unrecognized key: "c"']);
    // A branch that knows every key over one that doesn't (p384 Phase 4)
    expect(messages(twoShapes, { a: 1, b: 2 })).toEqual([
      'b: Invalid input: expected string, received number',
    ]);
  });

  test('takes strict objects with a key they don’t know as mismatches (p384 Phase 4)', () => {
    const slot = z.union([
      z.string(),
      z.strictObject({ importId: z.string(), name: z.string() }),
      z.strictObject({ clip: z.string(), markers: z.array(z.object({ time: z.number() })) }),
      z.strictObject({ variants: z.array(z.string()) }),
    ]);
    expect(messages(slot, { clip: 'walk', markers: [{}] })).toEqual([
      'markers.0.time: Invalid input: expected number, received undefined',
    ]);
    // Every branch refusing a key: the union's
    expect(messages(slot, { clip: 'walk', variants: [] })).toEqual([': Invalid input']);
  });
});
