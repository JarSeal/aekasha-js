import { beforeAll, describe, expect, it, vi } from 'vitest';

// localStorage before anything reads it (the storage helpers check it once): items as own
// properties, as the browser's
const ls = vi.hoisted(() => {
  type Items = { [key: string]: string };
  const storage = Object.create({
    getItem(this: Items, key: string) {
      return Object.prototype.hasOwnProperty.call(this, key) ? this[key] : null;
    },
    setItem(this: Items, key: string, value: string) {
      this[key] = String(value);
    },
    removeItem(this: Items, key: string) {
      delete this[key];
    },
  }) as Storage & Items;
  vi.stubGlobal('localStorage', storage);
  return storage;
});
vi.mock(import('../../../kernel/scene/Scene'), async (importOriginal) => ({
  ...(await importOriginal()),
  getCurrentSceneId: () => 'charScene',
}));

import { initEnvironment } from '../../../kernel/config/Config';
import type { CharacterObject } from '../CharacterTypes';
import {
  _applySavedCharacterConfig,
  CHAR_CONFIG_LS_KEY,
  clearSavedCharacterConfigKeys,
  getAllSavedCharacterConfigs,
  getSavedCharacterConfig,
} from './_dbg__CharacterConfigOverrides';

// p072 D4: a value saved under `inTheAirDiminisher` applies to `airControl`, and moves there

beforeAll(() => {
  initEnvironment({ search: '?isDebug=true', env: { VITE_APP_ENV: 'development' } });
});

const createCharacter = () => {
  const values: Record<string, unknown> = { airControl: 0.6, maxVelocity: 3.7 };
  const config = {
    values,
    initial: { ...values },
    bakedKeys: new Set<string>(),
    onChange: vi.fn(),
  };
  return { id: 'hero', controller: { config } } as unknown as CharacterObject & {
    controller: { config: typeof config };
  };
};

const save = (saved: Record<string, number>) =>
  ls.setItem(CHAR_CONFIG_LS_KEY, JSON.stringify({ charScene: { hero: saved } }));
const readSaved = () => JSON.parse(ls.getItem(CHAR_CONFIG_LS_KEY) ?? '{}').charScene?.hero;

describe('a saved inTheAirDiminisher', () => {
  it('applies to airControl and is saved under it', () => {
    save({ _inTheAirDiminisher: 0.1, _maxVelocity: 5 });
    const character = createCharacter();
    _applySavedCharacterConfig(character);
    expect(character.controller.config.values.airControl).toBe(0.1);
    expect(character.controller.config.onChange).toHaveBeenCalledWith('airControl');
    expect(readSaved()).toEqual({ _airControl: 0.1, _maxVelocity: 5 });
    expect(getSavedCharacterConfig(character)).toEqual({ airControl: 0.1, maxVelocity: 5 });
  });

  it('loses to a saved airControl, and goes', () => {
    save({ _airControl: 0.9, _inTheAirDiminisher: 0.1 });
    const character = createCharacter();
    expect(getSavedCharacterConfig(character)).toEqual({ airControl: 0.9 });
    _applySavedCharacterConfig(character);
    expect(character.controller.config.values.airControl).toBe(0.9);
    expect(readSaved()).toEqual({ _airControl: 0.9 });
  });
});

// p846 D4: the "Character config" save source's reads and clears
describe('every scene’s saved overrides', () => {
  it('reads them by configuration key, an empty character left out', () => {
    ls.setItem(
      CHAR_CONFIG_LS_KEY,
      JSON.stringify({
        charScene: { hero: { _inTheAirDiminisher: 0.1, _maxVelocity: 5 }, empty: {} },
        other: { villain: { _jumpAmount: 6 } },
      })
    );
    expect(getAllSavedCharacterConfigs()).toEqual({
      charScene: { hero: { airControl: 0.1, maxVelocity: 5 } },
      other: { villain: { jumpAmount: 6 } },
    });
  });

  it('clears the keys a save wrote, a renamed key’s old name too, keeping the rest', () => {
    save({ _inTheAirDiminisher: 0.1, _maxVelocity: 5, _jumpAmount: 6 });
    clearSavedCharacterConfigKeys('charScene', 'hero', ['airControl', 'maxVelocity']);
    expect(readSaved()).toEqual({ _jumpAmount: 6 });
    clearSavedCharacterConfigKeys('charScene', 'hero', ['jumpAmount']);
    expect(ls.getItem(CHAR_CONFIG_LS_KEY)).toBeNull();
  });
});
