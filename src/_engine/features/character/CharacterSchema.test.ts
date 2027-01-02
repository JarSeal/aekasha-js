import { describe, expect, it } from 'vitest';
import { expandUnionIssues } from '../../../../devTools/gather/gatheredJson';
import { createDynamicCharacterData } from './controllers/dynamic/DynamicCharacterData';
import {
  DEFAULT_DIRECTIONAL_BRAIN_BINDINGS,
  DEFAULT_TANK_BRAIN_BINDINGS,
} from './brains/PlayerBrains';
import {
  applyCharacterSaveEntry,
  CharacterAssetSchema,
  characterSchemaPart,
  DynamicCharacterConfigSchema,
} from './CharacterSchema';

// p846 Phase 2: the character asset's schema. The gather's own tests are
// devTools/gather/characters.test.ts.

const VISUAL = { factory: 'beakedCapsule' };

/** The issues the gather would log for a character JSON, as `path: message` lines */
const getIssues = (value: unknown) => {
  const result = CharacterAssetSchema.safeParse(value);
  if (result.success) return [];
  return expandUnionIssues(result.error.issues).map(
    (issue) => `${issue.path.join('.')}: ${issue.message}`
  );
};

describe('CharacterAssetSchema', () => {
  it('has every key of the dynamic controller’s config, and only those', () => {
    const { config } = createDynamicCharacterData(undefined);
    expect(Object.keys(DynamicCharacterConfigSchema.shape).sort()).toEqual(
      Object.keys(config).sort()
    );
    // Every default is in its own range
    expect(DynamicCharacterConfigSchema.safeParse(config).success).toBe(true);
  });

  it('takes the engine brains’ default bindings and their own', () => {
    for (const kind of ['TANK', 'WORLD_FIXED', 'CAMERA_RELATIVE']) {
      const brain = { kind, params: { bindings: 'default' } };
      expect(
        getIssues({ controller: { kind: 'DYNAMIC_CHARACTER' }, brain, visual: VISUAL })
      ).toEqual([]);
    }
    const asset = (kind: string, bindings: unknown) => ({
      controller: { kind: 'DYNAMIC_CHARACTER' },
      brain: { kind, params: { bindings } },
      visual: VISUAL,
    });
    expect(getIssues(asset('TANK', DEFAULT_TANK_BRAIN_BINDINGS))).toEqual([]);
    expect(getIssues(asset('WORLD_FIXED', DEFAULT_DIRECTIONAL_BRAIN_BINDINGS))).toEqual([]);
    // A directional binding on a TANK axis, an action the brain lacks
    expect(getIssues(asset('TANK', DEFAULT_DIRECTIONAL_BRAIN_BINDINGS))).toEqual([
      'brain.params.bindings: Unrecognized key: "move"',
    ]);
    expect(
      getIssues(
        asset('TANK', {
          turn: [{ device: 'KEYBOARD', up: ['w'], down: ['s'], left: ['a'], right: ['d'] }],
        })
      )
    ).toEqual(['brain.params.bindings.turn.0: A AXIS_2D binding on the AXIS_1D action "turn".']);
  });

  it('refuses an engine kind’s unknown key or a value out of its range, at its path', () => {
    const withConfig = (config: object) => ({
      controller: { kind: 'DYNAMIC_CHARACTER', params: { bodyPlan: 'HUMANOID_CAPSULE', config } },
      visual: VISUAL,
    });
    expect(getIssues(withConfig({ heigth: 1.8 }))).toEqual([
      'controller.params.config: Unrecognized key: "heigth"',
    ]);
    expect(getIssues(withConfig({ airControl: 1.5 }))).toEqual([
      'controller.params.config.airControl: Too big: expected number to be <=1',
    ]);
    expect(
      getIssues({
        controller: { kind: 'DYNAMIC_CHARACTER' },
        brain: { kind: 'WORLD_FIXED', params: { bindings: 'default', sceneId: 'x' } },
        visual: VISUAL,
      })
    ).toEqual(['brain.params: Unrecognized key: "sceneId"']);
  });

  it('needs a player brain’s bindings or input map, not both', () => {
    const asset = (params: object) => ({
      controller: { kind: 'DYNAMIC_CHARACTER' },
      brain: { kind: 'CAMERA_RELATIVE', params },
      visual: VISUAL,
    });
    expect(getIssues(asset({ inputMap: 'walk', cameraEntityId: 'mainCam' }))).toEqual([]);
    expect(getIssues(asset({ runMode: 'HOLD' }))).toEqual([
      "brain.params: A player brain needs its bindings ('default' for the engine's set) or an inputMap.",
    ]);
    expect(getIssues(asset({ bindings: 'default', inputMap: 'walk' }))).toEqual([
      'brain.params.inputMap: A player brain reads bindings or an inputMap, not both.',
    ]);
  });

  it('names what’s wrong with a kind spec', () => {
    const withController = (controller: object) => ({ controller, visual: VISUAL });
    expect(getIssues(withController({ kind: 'HOVER', params: 3 }))).toEqual([
      'controller.params: Invalid input: expected record, received number',
    ]);
    expect(getIssues(withController({ kind: 'DYNAMIC_CHARACTER', extra: 1 }))).toEqual([
      'controller: Unrecognized key: "extra"',
    ]);
    expect(getIssues(withController({ params: {} }))).toEqual([
      'controller.kind: Invalid input: expected string, received undefined',
    ]);
  });

  it('passes an app kind’s params through', () => {
    const asset = {
      controller: { kind: 'HOVER_CONTROLLER', params: { anything: [1, 2] } },
      brain: { kind: 'COURSE_SCRIPT', params: { script: [{ steps: 10, moveForward: 1 }] } },
      visual: { mesh: 'capsuleMesh' },
      worldBounds: { action: 'DISABLE' },
    };
    expect(getIssues(asset)).toEqual([]);
    expect(CharacterAssetSchema.parse(asset).brain?.params).toEqual(asset.brain.params);
  });

  it('takes a save entry with a controller’s config', () => {
    expect(
      getIssues({
        controller: { kind: 'DYNAMIC_CHARACTER' },
        visual: VISUAL,
        __saveData: {
          sceneA: [
            {
              controller: { kind: 'DYNAMIC_CHARACTER', params: { config: { jumpAmount: 6 } } },
              __meta: { date: 1 },
            },
          ],
        },
      })
    ).toEqual([]);
  });

  it('takes an animation graph and clip sets by id, each set once (p384 G19)', () => {
    const asset = (animation: unknown) => ({
      controller: { kind: 'DYNAMIC_CHARACTER' },
      visual: { mesh: 'aekashaMannequin' },
      animation,
    });
    expect(getIssues(asset({ graph: 'walkRun', clipSets: ['base', 'tired'] }))).toEqual([]);
    expect(getIssues(asset({ graph: 'walkRun' }))).toEqual([]);
    expect(getIssues(asset({ clipSets: ['base'] }))).toEqual([
      'animation.graph: Invalid input: expected string, received undefined',
    ]);
    expect(getIssues(asset({ graph: 'walkRun', clipSets: ['base', 'base'] }))).toEqual([
      "animation.clipSets.1: The clip set 'base' is listed more than once.",
    ]);
    // Inline in a scene, and in a save entry
    expect(
      characterSchemaPart.scene.characters.safeParse([
        { id: 'a', character: asset({ graph: 'walkRun' }) },
      ]).success
    ).toBe(true);
    expect(
      getIssues({
        ...asset({ graph: 'walkRun' }),
        __saveData: { sceneA: [{ animation: { graph: 'other' }, __meta: { date: 1 } }] },
      })
    ).toEqual([]);
  });

  it('takes a ragdoll: its mode, mass, hands, default get-up, tumbles and deaths (p406 Phases 4-5)', () => {
    const asset = (ragdoll: unknown) => ({
      controller: { kind: 'DYNAMIC_CHARACTER' },
      visual: { mesh: 'aekashaMannequin' },
      animation: { graph: 'humanoidLocomotion' },
      ragdoll,
    });
    expect(getIssues(asset({ mode: 'VISUAL' }))).toEqual([]);
    expect(
      getIssues(asset({ mode: 'SIMULATED', totalMass: 80, hands: true, getUp: 'AT_REST' }))
    ).toEqual([]);
    expect(getIssues(asset({ getUp: 'MANUAL' }))).toEqual([
      'ragdoll.mode: Invalid option: expected one of "VISUAL"|"SIMULATED"',
    ]);
    expect(
      getIssues(asset({ mode: 'VISUAL', totalMass: 0, getUp: 'SOON', onTumble: true }))
    ).toEqual([
      'ragdoll.totalMass: Too small: expected number to be >0',
      'ragdoll.getUp: Invalid option: expected one of "MANUAL"|"AT_REST"',
      'ragdoll.onTumble: Invalid input: expected "VISUAL"',
    ]);
    // Phase 5 (T8): the tumbles shown as a VISUAL ragdoll, and the deaths' defaults
    expect(
      getIssues(
        asset({
          mode: 'VISUAL',
          onTumble: 'VISUAL',
          onDeath: {
            slot: 'fall',
            notify: 'limp',
            rest: 'SLEEP',
            atRest: { minTime: 2, still: 0.01 },
          },
        })
      )
    ).toEqual([]);
    expect(getIssues(asset({ mode: 'SIMULATED', onDeath: {} }))).toEqual([]);
    expect(getIssues(asset({ mode: 'SIMULATED', onTumble: 'VISUAL' }))).toEqual([
      "ragdoll.onTumble: a tumble is shown as a VISUAL ragdoll (the capsule tumbles on), and the character's ragdoll is SIMULATED",
    ]);
    expect(
      getIssues(
        asset({
          mode: 'VISUAL',
          onDeath: { slot: '', rest: 'FROZEN', atRest: { still: 0 }, at: 1 },
        })
      )
    ).toEqual([
      'ragdoll.onDeath.slot: Too small: expected string to have >=1 characters',
      'ragdoll.onDeath.rest: Invalid option: expected one of "FREEZE"|"SLEEP"',
      'ragdoll.onDeath.atRest.still: Too small: expected number to be >0',
      'ragdoll.onDeath: Unrecognized key: "at"',
    ]);
    // Inline in a scene, and in a save entry
    expect(
      characterSchemaPart.scene.characters.safeParse([
        { id: 'a', character: asset({ mode: 'VISUAL' }) },
      ]).success
    ).toBe(true);
    expect(
      getIssues({
        ...asset({ mode: 'VISUAL' }),
        __saveData: { sceneA: [{ ragdoll: { mode: 'SIMULATED' }, __meta: { date: 1 } }] },
      })
    ).toEqual([]);
  });
});

describe('applyCharacterSaveEntry (p846 Phase 3)', () => {
  const character = {
    name: 'Runner',
    controller: {
      kind: 'DYNAMIC_CHARACTER' as const,
      params: { bodyPlan: 'HUMANOID_CAPSULE', config: { height: 1.8, jumpAmount: 5 } },
    },
    brain: {
      kind: 'WORLD_FIXED' as const,
      params: { bindings: 'default' as const, releaseGraceMs: 40 },
    },
    visual: VISUAL,
    worldBounds: { action: 'DELETE' as const },
  };

  it('returns the character itself without an entry', () => {
    expect(applyCharacterSaveEntry(character)).toBe(character);
  });

  it('merges a controller’s params and its config key by key, replacing the other fields', () => {
    const result = applyCharacterSaveEntry(character, {
      name: 'Saved',
      controller: { kind: 'DYNAMIC_CHARACTER', params: { config: { jumpAmount: 6 } } },
      worldBounds: { action: 'DISABLE' },
      __meta: { date: 1 },
    });
    expect(result).toEqual({
      ...character,
      name: 'Saved',
      controller: {
        kind: 'DYNAMIC_CHARACTER',
        params: { bodyPlan: 'HUMANOID_CAPSULE', config: { height: 1.8, jumpAmount: 6 } },
      },
      worldBounds: { action: 'DISABLE' },
    });
    expect(result).not.toHaveProperty('__meta');
    // The asset is unchanged
    expect(character.controller.params.config.jumpAmount).toBe(5);
  });

  it('merges a brain’s params of its kind, a player brain’s input replacing both inputs', () => {
    expect(
      applyCharacterSaveEntry(character, {
        brain: { kind: 'WORLD_FIXED', params: { inputMap: 'walk' } },
      }).brain
    ).toEqual({ kind: 'WORLD_FIXED', params: { inputMap: 'walk', releaseGraceMs: 40 } });
    expect(
      applyCharacterSaveEntry(character, {
        brain: { kind: 'WORLD_FIXED', params: { releaseGraceMs: 0 } },
      }).brain
    ).toEqual({ kind: 'WORLD_FIXED', params: { bindings: 'default', releaseGraceMs: 0 } });
  });

  it('replaces the ragdoll whole (p406 Phase 4)', () => {
    const falling = { ...character, ragdoll: { mode: 'VISUAL' as const, totalMass: 80 } };
    expect(applyCharacterSaveEntry(falling, { ragdoll: { mode: 'SIMULATED' } }).ragdoll).toEqual({
      mode: 'SIMULATED',
    });
    expect(applyCharacterSaveEntry(falling, { name: 'x' }).ragdoll).toBe(falling.ragdoll);
  });

  it('replaces the animation whole (p384 G19)', () => {
    const animated = { ...character, animation: { graph: 'walkRun', clipSets: ['base', 'tired'] } };
    expect(applyCharacterSaveEntry(animated, { animation: { graph: 'other' } }).animation).toEqual({
      graph: 'other',
    });
  });

  it('replaces a controller or brain of another kind whole', () => {
    const result = applyCharacterSaveEntry(character, {
      controller: { kind: 'HOVER', params: { height: 2 } },
      brain: { kind: 'TANK', params: { inputMap: 'tank' } },
    });
    expect(result.controller).toEqual({ kind: 'HOVER', params: { height: 2 } });
    expect(result.brain).toEqual({ kind: 'TANK', params: { inputMap: 'tank' } });
  });
});

describe("a scene's characters (p846 Phase 3)", () => {
  const { characters } = characterSchemaPart.scene;
  const getSceneIssues = (value: unknown) => {
    const result = characters.safeParse(value);
    if (result.success) return [];
    return expandUnionIssues(result.error.issues).map(
      (issue) => `${issue.path.join('.')}: ${issue.message}`
    );
  };

  it('takes an asset id or a character inline, a pose and a brain or null', () => {
    expect(
      getSceneIssues([
        {
          id: 'runner1',
          character: 'beakedRunner',
          position: { x: 1, y: 0, z: -2 },
          rotation: { x: 0, y: Math.PI, z: 0 },
          brain: null,
        },
        {
          id: 'runner2',
          name: 'Second',
          character: { controller: { kind: 'DYNAMIC_CHARACTER' }, visual: VISUAL },
          brain: { kind: 'TANK', params: { bindings: 'default' } },
        },
      ])
    ).toEqual([]);
  });

  it('refuses an id twice, an inline save entry and a brain’s bad params', () => {
    const inline = { controller: { kind: 'DYNAMIC_CHARACTER' }, visual: VISUAL };
    expect(
      getSceneIssues([
        { id: 'a', character: 'x' },
        { id: 'a', character: 'x' },
      ])
    ).toEqual(["1.id: The character 'a' is listed more than once."]);
    expect(getSceneIssues([{ id: 'a', character: { ...inline, __saveData: {} } }])).toEqual([
      '0.character: Unrecognized key: "__saveData"',
    ]);
    expect(
      getSceneIssues([{ id: 'a', character: 'x', brain: { kind: 'TANK', params: {} } }])
    ).toEqual([
      "0.brain.params: A player brain needs its bindings ('default' for the engine's set) or an inputMap.",
    ]);
  });
});

// p388 D12
describe("a character asset's animation LOD", () => {
  const withLod = (lod: unknown) => ({
    controller: { kind: 'DYNAMIC_CHARACTER' },
    visual: { mesh: 'mannequin' },
    animation: { graph: 'humanoidLocomotion', lod },
  });
  const isValid = (lod: unknown) => CharacterAssetSchema.safeParse(withLod(lod)).success;

  it("takes a def, its defaults left out, and 'NONE'", () => {
    expect(
      isValid({
        levels: [
          { screenSize: 0.25, rate: 1 },
          { screenSize: 0, rate: 4 },
        ],
        offScreen: { rate: 4 },
        hysteresis: 0.1,
      })
    ).toBe(true);
    expect(isValid({ levels: [{ screenSize: 0, rate: 2 }] })).toBe(true);
    expect(isValid('NONE')).toBe(true);
  });

  it("takes a level's drop in a Bone mask's syntax", () => {
    const drop = (entries: unknown[]) =>
      isValid({ levels: [{ screenSize: 0, rate: 1, drop: entries }] });
    expect(drop([])).toBe(true);
    expect(
      drop([
        { role: 'LEFT_INDEX_1' },
        { role: 'LEFT_UPPER_ARM_TWIST', children: false },
        { bone: 'jaw', weight: 1 },
        { role: 'HEAD', children: false, weight: 0 },
      ])
    ).toBe(true);
    expect(getIssues(withLod({ levels: [{ screenSize: 0, rate: 1, drop: [{}] }] }))).toEqual([
      'animation.lod.levels.0.drop.0: Give the bone by role or by bone, one.',
    ]);
    expect(drop([{ role: 'HEAD', bone: 'head' }])).toBe(false);
    expect(drop([{ role: 'HEAD', weight: 2 }])).toBe(false);
    expect(drop([{ role: 'HEAD', children: 'yes' }])).toBe(false);
    expect(drop([{ role: 'HEAD', keep: true }])).toBe(false);
  });

  it("refuses what setAnimationLod refuses, and keys it doesn't know", () => {
    expect(getIssues(withLod({ levels: [] }))).toEqual([
      'animation.lod.levels: Too small: expected array to have >=1 items',
    ]);
    expect(
      getIssues(
        withLod({
          levels: [
            { screenSize: 0.1, rate: 1 },
            { screenSize: 0.2, rate: 2 },
          ],
        })
      )
    ).toEqual(["animation.lod.levels.1.screenSize: Level 1's screenSize isn't below level 0's."]);
    expect(isValid({ levels: [{ screenSize: 0, rate: 0 }] })).toBe(false);
    expect(isValid({ levels: [{ screenSize: 0, rate: 1.5 }] })).toBe(false);
    expect(isValid({ levels: [{ screenSize: -0.1, rate: 1 }] })).toBe(false);
    expect(isValid({ levels: [{ screenSize: 0, rate: 1 }], offScreen: { rate: 0 } })).toBe(false);
    expect(isValid({ levels: [{ screenSize: 0, rate: 1 }], hysteresis: 1 })).toBe(false);
    expect(isValid('FULL')).toBe(false);
  });
});
