import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import {
  ANIMATION_EDITOR_LS_KEY,
  readAnimationEditorState,
  writeAnimationEditorState,
} from './_dbg__AnimationEditorStore';

/** The storage, its items own properties as a browser's are */
let items: Record<string, unknown>;

beforeEach(() => {
  items = {
    getItem: (key: string) => items[key] ?? null,
    setItem: (key: string, value: string) => void (items[key] = value),
    removeItem: (key: string) => void delete items[key],
  };
  vi.stubGlobal('localStorage', items);
});
afterEach(() => vi.unstubAllGlobals());

const DEFAULTS = {
  modelId: null,
  clip: null,
  clipFilter: '',
  turntable: { isOn: false, speed: 30 },
  materials: {},
  selector: {},
  drawer: { scrollPos: {} },
};

test('nothing saved, or a broken value, is the defaults', () => {
  expect(readAnimationEditorState()).toEqual(DEFAULTS);
  for (const value of ['not json', '[1]', 'null']) {
    items[ANIMATION_EDITOR_LS_KEY] = value;
    expect(readAnimationEditorState()).toEqual(DEFAULTS);
  }
});

test('what is written is read back', () => {
  const state = {
    modelId: 'hero',
    clip: { importId: 'moves', name: 'Walk' },
    clipFilter: 'walk',
    turntable: { isOn: true, speed: -45 },
    materials: { hero: 'gold' },
    selector: { isOpen: false, filterText: 'he', scrollTop: 10, height: 200 },
    drawer: { isOpen: true, currentTabId: 'animEditorStage', scrollPos: { a: 5 }, width: 500 },
  };
  writeAnimationEditorState(state);
  expect(readAnimationEditorState()).toEqual(state);
});

test('values of another type are left out, the others kept', () => {
  items[ANIMATION_EDITOR_LS_KEY] = JSON.stringify({
    modelId: 5,
    clip: { importId: 'moves' },
    turntable: { isOn: 'yes', speed: 60 },
    materials: { hero: 'gold', horse: 3 },
    selector: { isOpen: 'no', height: 120 },
    drawer: { isOpen: true, scrollPos: { a: 'x', b: 2 } },
  });
  expect(readAnimationEditorState()).toEqual({
    ...DEFAULTS,
    turntable: { isOn: false, speed: 60 },
    materials: { hero: 'gold' },
    selector: { height: 120 },
    drawer: { isOpen: true, scrollPos: { b: 2 } },
  });
});
