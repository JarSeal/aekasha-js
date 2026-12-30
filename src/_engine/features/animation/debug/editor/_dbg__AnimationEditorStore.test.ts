import { createBodyControls } from './_dbg__BodyControls';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import {
  ANIMATION_EDITOR_LS_KEY,
  createSavedCrossfade,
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
  socketItem: { item: null, socket: null, boxSize: 0.1 },
  clipSetTab: { setId: null, slot: null, filter: '' },
  graphDataTab: { graphId: null, selected: {} },
  bone: null,
  materials: {},
  clips: {},
  drafts: {},
  assetDrafts: { rigs: {}, clipSets: {}, animGraphs: {} },
  sandbox: {
    isOn: false,
    speed: 1,
    models: {},
    body: createBodyControls(),
    facts: {},
    targets: {},
  },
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
    socketItem: { item: 'pistol', socket: 'weaponR', boxSize: 0.3 },
    clipSetTab: { setId: 'heroMoves', slot: 'walk', filter: 'run' },
    graphDataTab: {
      graphId: 'heroGraph',
      selected: { layers: 'upper', states: 'aim', points: '2' },
      isMachineView: true,
    },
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
          crossfade: {
            isOn: true,
            clip: { importId: 'moves', name: 'Stop' },
            duration: 0.3,
            start: 0.6,
            from: 0.1,
            isFirstLooping: false,
            range: { start: 0.2, end: 1 },
          },
        },
      },
    },
    drafts: {
      heroMoves: {
        'moves/Walk': { markers: [{ name: 'footL', time: 0.1 }], speed: null },
      },
    },
    assetDrafts: {
      rigs: {
        heroRig: {
          base: { importedAsset: 'hero', roles: {} },
          json: { importedAsset: 'hero', roles: { HIPS: 'pelvis' } },
        },
      },
      clipSets: {},
      animGraphs: {},
    },
    sandbox: {
      isOn: true,
      speed: 0.5,
      models: { hero: { graph: 'locomotion', clipSets: ['base', 'pistol'] } },
      body: {
        ...createBodyControls(),
        stick: { x: 0.5, y: -1 },
        turnsToMove: false,
        isCrouching: true,
      },
      facts: { locomotion: { stance: 'PISTOL', aimYaw: 0.5 } },
      targets: {
        armReach: {
          reach: {
            isOn: true,
            position: { x: 0.4, y: 1.2, z: 0.6 },
            rotation: { x: 0, y: 90, z: 0 },
            socket: null,
            offset: { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } },
          },
          // p403 Phase 2: on a socket, with an offset in its frame
          barrel: {
            isOn: true,
            position: { x: 0, y: 1, z: 0.4 },
            rotation: { x: 0, y: 0, z: 0 },
            socket: 'weaponR',
            offset: { position: { x: 0, y: 0.06, z: 0.2 }, rotation: { x: 0, y: 3, z: 0 } },
          },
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
    socketItem: { item: 4, boxSize: 50 },
    clipSetTab: { setId: '', slot: 3 },
    graphDataTab: { graphId: 4, selected: { layers: 'upper', states: 2 }, isMachineView: 'yes' },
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
          crossfade: { isOn: 'yes', duration: -1, start: 0.5 },
        },
        'a/c': 5,
      },
      horse: 'fast',
    },
    sandbox: {
      targets: {
        arm: {
          reach: { position: 'here' },
          grip: { isOn: 1, position: { x: 1, y: 2, z: 3 }, socket: '', offset: { position: 2 } },
        },
        empty: { reach: 3 },
      },
    },
    selector: { isOpen: 'no', height: 120 },
    drawer: { isOpen: true, scrollPos: { a: 'x', b: 2 } },
  });
  expect(readAnimationEditorState()).toEqual({
    ...DEFAULTS,
    turntable: { isOn: false, speed: 60 },
    skeleton: { ...DEFAULTS.skeleton, isShown: false },
    rootMotion: { ...DEFAULTS.rootMotion, hasPath: false },
    socketItem: { ...DEFAULTS.socketItem, boxSize: 1 },
    graphDataTab: { graphId: null, selected: { layers: 'upper' } },
    materials: { hero: 'gold' },
    clips: {
      hero: {
        'a/b': {
          speed: 2,
          // What's missing or wrong of a crossfade is the default's
          crossfade: { ...createSavedCrossfade(), start: 0.5 },
        },
      },
    },
    sandbox: {
      ...DEFAULTS.sandbox,
      targets: {
        arm: {
          grip: {
            isOn: false,
            position: { x: 1, y: 2, z: 3 },
            rotation: { x: 0, y: 0, z: 0 },
            socket: null,
            offset: { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } },
          },
        },
      },
    },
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

test("a crossfade's loop range is its own while it plays, the clip's kept", () => {
  const state = readAnimationEditorState();
  const transport = createTransport();
  transport.setClip({ duration: 2, frameRate: 30 }, DEFAULT_TRANSPORT);
  transport.setRange({ start: 0.5, end: 2 });
  keepTransportSettings(state, 'hero', 'moves/Walk', transport);
  const crossfade = { ...createSavedCrossfade(), isOn: true };
  transport.setRange({ start: 1, end: 1.5 });
  keepTransportSettings(state, 'hero', 'moves/Walk', transport, { crossfade, isCrossfading: true });
  expect(state.clips.hero['moves/Walk']).toEqual({
    range: { start: 0.5, end: 2 },
    crossfade: { ...crossfade, range: { start: 1, end: 1.5 } },
  });
  // Off again: the clip's own range from the transport, the crossfade's kept as it was given
  transport.setRange({ start: 0, end: 2 });
  keepTransportSettings(state, 'hero', 'moves/Walk', transport, { crossfade });
  expect(state.clips.hero['moves/Walk']).toEqual({ crossfade });
});
