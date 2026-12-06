import { describe, expect, it } from 'vitest';
import { expandUnionIssues } from '../../../../devTools/gather/gatheredJson';
import { createDynamicCharacterData } from './controllers/dynamic/DynamicCharacterData';
import {
  DEFAULT_DIRECTIONAL_BRAIN_BINDINGS,
  DEFAULT_TANK_BRAIN_BINDINGS,
} from './brains/PlayerBrains';
import { CharacterAssetSchema, DynamicCharacterConfigSchema } from './CharacterSchema';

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
});
