import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import {
  ANIMATION_EDITOR_LS_KEY,
  keepTransportSettings,
  readAnimationEditorState,
  writeAnimationEditorState,
} from './_dbg__AnimationEditorStore';
import { createTransport, DEFAULT_TRANSPORT } from './_dbg__Transport';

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
  skeleton: { isShown: true, isOnTop: true, hasSockets: true, tickLength: 0.02 },
  rootMotion: { isFollowing: true, hasPath: true, hasCurves: true },
  bone: null,
  materials: {},
  clips: {},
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
    skeleton: { isShown: false, isOnTop: false, hasSockets: true, tickLength: 0.1 },
    rootMotion: { isFollowing: false, hasPath: true, hasCurves: false },
    bone: 'hand_r',
    materials: { hero: 'gold' },
    clips: {
      hero: {
        'moves/Walk': {
          mode: 'PING_PONG' as const,
          speed: 0.5,
          range: { start: 0.2, end: 0.8 },
          isTravelling: true as const,
          clipSet: 'heroMoves',
        },
      },
    },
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
    skeleton: { isShown: false, tickLength: 'long' },
    rootMotion: { hasPath: false, hasCurves: 'no' },
    bone: 7,
    materials: { hero: 'gold', horse: 3 },
    clips: {
      hero: {
        'a/b': {
          mode: 'BOUNCE',
          speed: 2,
          range: { start: 1, end: 0 },
          isTravelling: 'yes',
          clipSet: 4,
        },
        'a/c': 5,
      },
      horse: 'fast',
    },
    selector: { isOpen: 'no', height: 120 },
    drawer: { isOpen: true, scrollPos: { a: 'x', b: 2 } },
  });
  expect(readAnimationEditorState()).toEqual({
    ...DEFAULTS,
    turntable: { isOn: false, speed: 60 },
    skeleton: { ...DEFAULTS.skeleton, isShown: false },
    rootMotion: { ...DEFAULTS.rootMotion, hasPath: false },
    materials: { hero: 'gold' },
    clips: { hero: { 'a/b': { speed: 2 } } },
    selector: { height: 120 },
    drawer: { isOpen: true, scrollPos: { b: 2 } },
  });
});

test("a clip's transport, travel and clip set are kept per model, only what differs from the defaults", () => {
  const state = readAnimationEditorState();
  const transport = createTransport();
  transport.setClip({ duration: 2, frameRate: 30 }, { ...DEFAULT_TRANSPORT, speed: 0.5 });
  transport.setRange({ start: 0.5, end: 2 });
  keepTransportSettings(state, 'hero', 'moves/Walk', transport);
  expect(state.clips).toEqual({
    hero: { 'moves/Walk': { speed: 0.5, range: { start: 0.5, end: 2 } } },
  });
  transport.setSettings({ speed: 1, mode: 'ONCE', isReversed: true });
  transport.setRange({ start: 0, end: 2 });
  keepTransportSettings(state, 'hero', 'moves/Walk', transport);
  expect(state.clips.hero).toEqual({ 'moves/Walk': { mode: 'ONCE', isReversed: true } });
  transport.setSettings(DEFAULT_TRANSPORT);
  keepTransportSettings(state, 'hero', 'moves/Walk', transport, {
    isTravelling: true,
    clipSet: 'heroMoves',
  });
  expect(state.clips).toEqual({
    hero: { 'moves/Walk': { isTravelling: true, clipSet: 'heroMoves' } },
  });
  keepTransportSettings(state, 'hero', 'moves/Walk', transport);
  expect(state.clips).toEqual({});
});
