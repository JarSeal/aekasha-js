import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi, type MockInstance } from 'vitest';
import { gatherSceneData } from '../gatherAppData';
import { validateGatheredJson } from './gatheredJson';
import { GENERATED_APP_DATA_FILENAME } from './output';

// p846 Phase 2: the character assets through the gather, on small trees in a temp folder (as
// inputMaps.test.ts' own). The schema's own cases: src/_engine/features/character/CharacterSchema.test.ts.

const tempRoots: string[] = [];
let errorSpy: MockInstance<typeof console.error>;

type CharacterData = Record<string, unknown> & { id: string; __sourcePath?: string };
type IndexRow = { type: string; id: string; name?: string; sourcePath: string };
type Json = {
  scenes: Record<string, unknown>;
  characters?: Record<string, CharacterData>;
  __index?: IndexRow[];
};

/** Gathers a tree (path from src/ → JSON value or text; no pipeline) into a temp folder */
const gather = (files: Record<string, unknown>, opts: { isProduction?: boolean } = {}) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aek-gather-characters-'));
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
  return {
    isGathered,
    json: fs.existsSync(dataFile)
      ? (JSON.parse(fs.readFileSync(dataFile, 'utf8')) as Json)
      : undefined,
    errors: errorSpy.mock.calls.flat().join('\n'),
  };
};

const SCENE = {
  'app/scenes/a/a.scene.json': { id: 'a', sceneFile: 'scenes/a/a.ts' },
  'app/scenes/a/a.ts': 'export const scene = async () => {};\n',
};
const DYNAMIC = { kind: 'DYNAMIC_CHARACTER' };
const VISUAL = { factory: 'beakedCapsule', params: { beakColor: '#333' } };

/** A character per engine brain kind, and one on an app's kinds */
const files = {
  ...SCENE,
  'app/scenes/a/walk.inputMap.json': {
    actions: { move: { type: 'AXIS_2D', name: 'Move' }, jump: { type: 'BUTTON', name: 'Jump' } },
  },
  'app/scenes/a/capsule.mesh.json': { props: { appId: 'capsule', geo: 'ball', mat: 'm' } },
  'app/characters/tanker.character.json': {
    $schema: '../../../.schemas/character.schema.json',
    name: 'Tanker',
    controller: {
      kind: 'DYNAMIC_CHARACTER',
      params: { bodyPlan: 'HUMANOID_CAPSULE', config: { height: 1.8, maxWalkableAngle: 0.7 } },
    },
    brain: { kind: 'TANK', params: { bindings: 'default', runMode: 'HOLD' } },
    visual: VISUAL,
    worldBounds: { action: 'DELETE' },
  },
  'app/characters/walker.character.json': {
    id: 'northWalker',
    controller: DYNAMIC,
    brain: { kind: 'WORLD_FIXED', params: { inputMap: 'walk', releaseGraceMs: 0 } },
    visual: { mesh: 'capsule' },
  },
  'app/characters/follower.character.json': {
    controller: DYNAMIC,
    brain: {
      kind: 'CAMERA_RELATIVE',
      params: {
        bindings: { move: [{ device: 'GAMEPAD', stick: 'RIGHT' }] },
        cameraEntityId: 'followCam',
      },
    },
    visual: VISUAL,
  },
  'app/characters/scripted.character.json': {
    controller: { kind: 'HOVER_CONTROLLER', params: { hoverHeight: 0.5, modes: ['A', 'B'] } },
    brain: { kind: 'COURSE_SCRIPT', params: { script: [{ steps: 30, moveForward: 1 }] } },
    visual: VISUAL,
  },
};

beforeAll(() => {
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

afterAll(() => {
  vi.restoreAllMocks();
  for (const root of tempRoots) fs.rmSync(root, { recursive: true, force: true });
});

describe('the character assets in the gather (p846 Phase 2)', () => {
  it('registers a character per brain kind in the development data, by id', () => {
    const { isGathered, json, errors } = gather(files);
    expect(errors).toBe('');
    expect(isGathered).toBe(true);
    const characters = json?.characters ?? {};
    // The id from the JSON, else the file name
    expect(Object.keys(characters).sort()).toEqual([
      'follower',
      'northWalker',
      'scripted',
      'tanker',
    ]);
    expect(characters.tanker).toEqual({
      id: 'tanker',
      name: 'Tanker',
      controller: {
        kind: 'DYNAMIC_CHARACTER',
        params: { bodyPlan: 'HUMANOID_CAPSULE', config: { height: 1.8, maxWalkableAngle: 0.7 } },
      },
      brain: { kind: 'TANK', params: { bindings: 'default', runMode: 'HOLD' } },
      visual: VISUAL,
      worldBounds: { action: 'DELETE' },
      __sourcePath: 'src/app/characters/tanker.character.json',
    });
    expect(characters.northWalker.brain).toEqual({
      kind: 'WORLD_FIXED',
      params: { inputMap: 'walk', releaseGraceMs: 0 },
    });
    expect(characters.follower.brain).toMatchObject({
      kind: 'CAMERA_RELATIVE',
      params: { cameraEntityId: 'followCam' },
    });
  });

  it("passes an app kind's params through as written", () => {
    const characters = gather(files).json?.characters ?? {};
    expect(characters.scripted.controller).toEqual(
      files['app/characters/scripted.character.json'].controller
    );
    expect(characters.scripted.brain).toEqual(
      files['app/characters/scripted.character.json'].brain
    );
  });

  it('lists each character in the dev index, and leaves both out of production', () => {
    const rows = (gather(files).json?.__index ?? []).filter((row) => row.type === 'character');
    expect(rows).toContainEqual({
      type: 'character',
      id: 'tanker',
      name: 'Tanker',
      sourcePath: 'src/app/characters/tanker.character.json',
    });
    expect(rows.map((row) => row.id).sort()).toEqual([
      'follower',
      'northWalker',
      'scripted',
      'tanker',
    ]);
    const { json } = gather(files, { isProduction: true });
    expect(json).not.toHaveProperty('characters');
    expect(json).not.toHaveProperty('__index');
  });

  it('fails on a config key the controller lacks, naming the file and the key', () => {
    const { isGathered, errors } = gather({
      ...SCENE,
      'app/characters/typo.character.json': {
        controller: { kind: 'DYNAMIC_CHARACTER', params: { config: { heigth: 1.8 } } },
        visual: VISUAL,
      },
    });
    expect(isGathered).toBe(false);
    expect(errors).toContain(
      'Validation error inside character file app/characters/typo.character.json'
    );
    expect(errors).toContain('[controller.params.config]: Unrecognized key: "heigth"');
  });

  it('fails on a visual mesh or an input map no JSON has, its save entries’ too', () => {
    const { isGathered, errors } = gather({
      ...SCENE,
      'app/characters/lost.character.json': {
        controller: DYNAMIC,
        brain: { kind: 'TANK', params: { inputMap: 'nowhere' } },
        visual: { mesh: 'noMesh' },
        __saveData: {
          a: [{ brain: { kind: 'WORLD_FIXED', params: { inputMap: 'gone' } } }],
        },
      },
    });
    expect(isGathered).toBe(false);
    expect(errors).toContain(
      'app/characters/lost.character.json: visual.mesh: no *.mesh.json or *.importedAsset.json has the id "noMesh"'
    );
    expect(errors).toContain('brain.params.inputMap: no *.inputMap.json has the id "nowhere"');
    expect(errors).toContain(
      '__saveData.a[0].brain.params.inputMap: no *.inputMap.json has the id "gone"'
    );
  });

  it('fails on an id two files give', () => {
    const { isGathered, errors } = gather({
      ...files,
      'app/characters/other.character.json': { id: 'tanker', controller: DYNAMIC, visual: VISUAL },
    });
    expect(isGathered).toBe(false);
    expect(errors).toContain('Duplicate character ID found: tanker');
  });

  it("validates a character JSON as the dev file server's writes do", () => {
    expect(
      validateGatheredJson('src/app/characters/x.character.json', {
        controller: DYNAMIC,
        visual: VISUAL,
      })
    ).toBeNull();
    expect(
      validateGatheredJson('src/app/characters/x.character.json', {
        controller: { kind: 'DYNAMIC_CHARACTER', params: { config: { airControl: 2 } } },
        visual: VISUAL,
      })
    ).toEqual([
      {
        path: 'controller.params.config.airControl',
        message: 'Too big: expected number to be <=1',
      },
    ]);
  });
});

// p846 Phase 3: a scene's `characters`
describe("a scene's characters in the gather (p846 Phase 3)", () => {
  /** Scene `a` with its fields, over the four characters above */
  const withScene = (
    sceneFields: Record<string, unknown>,
    extra: Record<string, unknown> = {}
  ) => ({
    ...files,
    'app/scenes/a/a.scene.json': { id: 'a', sceneFile: 'scenes/a/a.ts', ...sceneFields },
    'app/scenes/a/ball.geometry.json': { id: 'ball', geoProps: { type: 'SPHERE' } },
    'app/scenes/a/m.material.json': { id: 'm', type: 'BASIC' },
    ...extra,
  });
  const sceneOf = (json: Json | undefined) =>
    json?.scenes.a as Record<string, unknown> & { characters?: Record<string, unknown>[] };

  it('writes each listed asset with its id, name, pose and brain, and names character in the manifest', () => {
    const { isGathered, json, errors } = gather(
      withScene({
        characters: [
          {
            id: 'tank1',
            character: 'tanker',
            name: 'Tank one',
            position: { x: 1, y: 0, z: 2 },
            rotation: { x: 0, y: 1.5, z: 0 },
          },
          { id: 'tank2', character: 'tanker', brain: null },
          {
            id: 'tank3',
            character: 'tanker',
            brain: { kind: 'WORLD_FIXED', params: { inputMap: 'walk' } },
          },
        ],
      })
    );
    expect(errors).toBe('');
    expect(isGathered).toBe(true);
    const scene = sceneOf(json);
    const { $schema, ...tanker } = files['app/characters/tanker.character.json'];
    expect(scene.characters).toEqual([
      {
        ...tanker,
        id: 'tank1',
        character: 'tanker',
        name: 'Tank one',
        position: { x: 1, y: 0, z: 2 },
        rotation: { x: 0, y: 1.5, z: 0 },
      },
      (({ brain, ...rest }) => ({ ...rest, id: 'tank2', character: 'tanker' }))(tanker),
      {
        ...tanker,
        id: 'tank3',
        character: 'tanker',
        brain: { kind: 'WORLD_FIXED', params: { inputMap: 'walk' } },
      },
    ]);
    expect(scene.__features).toEqual(['character']);
  });

  it("applies the asset's save entry for the scene, and writes an inline character", () => {
    const { json, errors } = gather(
      withScene(
        {
          characters: [
            { id: 'saved', character: 'tanker' },
            {
              id: 'inline',
              character: { id: 'ignored', controller: DYNAMIC, visual: VISUAL },
            },
          ],
        },
        {
          'app/characters/tanker.character.json': {
            ...files['app/characters/tanker.character.json'],
            __saveData: {
              a: [
                {
                  controller: { kind: 'DYNAMIC_CHARACTER', params: { config: { height: 2 } } },
                  __meta: { date: 1 },
                },
              ],
              other: [{ name: 'Not this scene' }],
            },
          },
        }
      )
    );
    expect(errors).toBe('');
    const [saved, inline] = sceneOf(json).characters ?? [];
    expect(saved.name).toBe('Tanker');
    expect(saved.controller).toEqual({
      kind: 'DYNAMIC_CHARACTER',
      params: { bodyPlan: 'HUMANOID_CAPSULE', config: { height: 2, maxWalkableAngle: 0.7 } },
    });
    expect(saved).not.toHaveProperty('__saveData');
    expect(saved).not.toHaveProperty('__sourcePath');
    expect(inline).toEqual({ id: 'inline', controller: DYNAMIC, visual: VISUAL });
  });

  it("writes a mesh visual's mesh, appending its geometry and material once", () => {
    const { json, errors } = gather(
      withScene({ materials: ['m'], characters: [{ id: 'walker1', character: 'northWalker' }] })
    );
    expect(errors).toBe('');
    const scene = sceneOf(json);
    expect(scene.characters?.[0].visual).toEqual({
      mesh: 'capsule',
      __mesh: { props: { appId: 'capsule', geo: 'ball', mat: 'm' } },
    });
    expect((scene.geometries as { id: string }[]).map((geo) => geo.id)).toEqual(['ball']);
    expect((scene.materials as { id: string }[]).map((mat) => mat.id)).toEqual(['m']);
  });

  it('writes an imported asset visual, appending its import and material', () => {
    const { json, errors } = gather(
      withScene(
        { characters: [{ id: 'crateMan', character: 'importedVisual' }] },
        {
          'app/scenes/a/crate.importedAsset.json': { id: 'crate', fileName: 'crate.glb' },
          'app/scenes/a/crate.glb': '',
          'app/characters/importedVisual.character.json': {
            controller: DYNAMIC,
            visual: { mesh: 'crate', material: 'm' },
          },
        }
      )
    );
    expect(errors).toBe('');
    const scene = sceneOf(json);
    expect(scene.characters?.[0].visual).toEqual({
      mesh: 'crate',
      material: 'm',
      __imported: true,
    });
    expect((scene.importedAssets as { id: string }[]).map((asset) => asset.id)).toEqual(['crate']);
    expect((scene.materials as { id: string }[]).map((mat) => mat.id)).toEqual(['m']);
  });

  it('fails on an unknown character or material, and a visual mesh with a body or a material', () => {
    const { isGathered, errors } = gather(
      withScene(
        {
          characters: [
            { id: 'lost', character: 'nobody' },
            { id: 'heavy', character: 'heavyVisual' },
            { id: 'painted', character: 'paintedVisual' },
          ],
        },
        {
          'app/scenes/a/heavy.mesh.json': {
            props: {
              appId: 'heavy',
              geo: 'ball',
              mat: 'm',
              physics: { colliders: [{ type: 'BALL' }] },
            },
          },
          'app/characters/heavyVisual.character.json': {
            controller: DYNAMIC,
            visual: { mesh: 'heavy' },
          },
          'app/characters/paintedVisual.character.json': {
            controller: DYNAMIC,
            visual: { mesh: 'capsule', material: 'm' },
          },
          'app/characters/unpainted.character.json': {
            controller: DYNAMIC,
            visual: { mesh: 'capsule', material: 'noMaterial' },
          },
        }
      )
    );
    expect(isGathered).toBe(false);
    expect(errors).toContain('nobody');
    expect(errors).toContain(
      `Scene "a": the character "heavy"'s visual "heavy" has a body (physics)`
    );
    expect(errors).toContain(
      `Scene "a": the character "painted"'s visual "capsule" is a mesh, which has its own material`
    );
    expect(errors).toContain('visual.material: no *.material.json has the id "noMaterial"');
  });
});
