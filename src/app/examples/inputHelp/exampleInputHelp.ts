import * as THREE from 'three/webgpu';
import {
  applyBindingOverrides,
  createMeshEntity,
  createSceneMainLooper,
  existsOrThrow,
  getActionMap,
  getBindingOverrides,
  getECSWorld,
  getInputHelp,
  registerOnSceneExit,
  setActionContextEnabled,
} from 'aekasha';
import type { ActionMap, BindingOverrides } from 'aekasha';
import {
  arrowClockwiseIcon,
  closeDraggableWindow,
  createInputHelpPage,
  createInputPrompt,
  openDialog,
  registerIcon,
  rocketTakeoffIcon,
  speedometerIcon,
} from 'aekasha/ui';
import { createExampleHud } from '../exampleHud';

// The input help example: a walker and a menu, each an input map JSON the scene JSON names
// (exampleInputHelpWalk, exampleInputHelpMenu), a help page built from them with every action
// rebindable, and the rebinds kept in the browser as each map's differences from its JSON.

const SCENE_ID = 'exampleInputHelp';
const HELP_DIALOG_ID = 'exampleInputHelpDialog';
/** The menu map's context (exampleInputHelpMenu.inputMap.json) */
const MENU_CONTEXT = 'MENU';
const BINDINGS_KEY = 'exampleInputHelp.bindings';
/** The yard's half side: the walker stays inside */
const HALF = 9;
const WALKER_Y = 0.6;
const WALK_SPEED = 3;
const HOP_SEC = 0.5;
const HOP_HEIGHT = 1.2;
const SPIN_SEC = 0.6;
const Y_AXIS = new THREE.Vector3(0, 1, 0);

let isHelpOpen = false;

// #region input-help-overrides (shown in the Hub: hub/pages/examples/input-help/)
/** The saved rebinds: each map's overrides by its id */
type SavedBindings = { [mapId: string]: BindingOverrides };

const readSavedBindings = (): SavedBindings => {
  // Private windows and blocked site data throw, or keep nothing
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(BINDINGS_KEY) ?? 'null');
    return saved && typeof saved === 'object' ? (saved as SavedBindings) : {};
  } catch {
    return {};
  }
};

/** Keeps a map's differences from its JSON: an action not rebound gets a new default of the JSON */
const saveBindings = (map: ActionMap) => {
  const saved = readSavedBindings();
  saved[map.id] = getBindingOverrides(map);
  try {
    localStorage.setItem(BINDINGS_KEY, JSON.stringify(saved));
  } catch {
    // Not kept: the rebind still applies for this visit
  }
};

/** The scene load made the maps from their JSONs, with their defaults: the saved rebinds over
 * them (applyBindingOverrides checks what it reads) */
const applySavedBindings = (maps: ActionMap[]) => {
  const saved = readSavedBindings();
  for (const map of maps) applyBindingOverrides(map, saved[map.id]);
};
// #endregion input-help-overrides

// #region input-help-page (shown in the Hub: hub/pages/examples/input-help/)
/** The help page: the scene's maps from their JSONs (getInputHelp), a section per group and one
 * for the menu's map, every action rebound through its live map and saved */
const createHelpPage = (onBindingsChange: () => void) =>
  createInputHelpPage({
    help: getInputHelp(SCENE_ID),
    getMap: getActionMap,
    // The menu's map is on during play too: its key may not be one of the walker's
    conflictGroup: () => 'all',
    onRebind: ({ mapId }) => {
      const map = getActionMap(mapId);
      if (map) saveBindings(map);
      onBindingsChange();
    },
    // A gamepad's press while a slot waits for one reaches the maps too: the menu's is off
    onCaptureChange: (capturing) => setActionContextEnabled(MENU_CONTEXT, !capturing),
  }).cmp;

/** The help page in a dialog, the walker's keys off while it's open (Escape, its close button or
 * the menu's key close it) */
const toggleHelp = (onBindingsChange: () => void) => {
  if (isHelpOpen) {
    closeDraggableWindow(HELP_DIALOG_ID);
    return;
  }
  isHelpOpen = true;
  setActionContextEnabled('GAMEPLAY', false);
  openDialog({
    id: HELP_DIALOG_ID,
    title: 'Controls',
    content: () => createHelpPage(onBindingsChange),
    size: { w: 640, h: 560 },
    closeOnEscape: true,
    removeOnClose: true,
    removeOnSceneChange: true,
    onClose: () => {
      isHelpOpen = false;
      setActionContextEnabled('GAMEPLAY', true);
    },
  });
};
// #endregion input-help-page

/** The HUD's prompts, each an action's bindings as the map has them now */
const createPrompts = (walk: ActionMap, menu: ActionMap) => {
  const prompts = [
    { map: walk, actionId: 'move', label: 'Move' },
    { map: walk, actionId: 'run', label: 'Run' },
    { map: walk, actionId: 'jump', label: 'Jump' },
    { map: walk, actionId: 'spin', label: 'Spin' },
    { map: menu, actionId: 'controls', label: 'Controls' },
  ].map(({ map, actionId, label }) => ({
    map,
    actionId,
    prompt: createInputPrompt({ bindings: map.getBindings(actionId), label }),
  }));
  // The kit's dark theme: the example's panel is dark whatever the system's theme
  const row = createExampleHud('').add({
    style: { display: 'flex', gap: '16px', alignItems: 'center' },
    attr: { 'data-aek-theme': 'dark' },
  });
  for (const { prompt } of prompts) row.add(prompt.cmp);
  // After a rebind: each reads its bindings again
  return () => {
    for (const { map, actionId, prompt } of prompts) prompt.setBindings(map.getBindings(actionId));
  };
};

/** The ground, a few crates, and the walker (returned) */
const createYard = () => {
  createMeshEntity({
    geo: {
      id: 'exampleInputHelpGround',
      type: 'BOX',
      params: { width: HALF * 2 + 2, height: 0.2, depth: HALF * 2 + 2 },
    },
    mat: { id: 'exampleInputHelpGround', type: 'STANDARD', params: { color: '#59606e' } },
    position: { y: -0.1 },
    receiveShadow: true,
  });
  for (const [x, z] of [
    [-5, -4],
    [6, -3],
    [-3, 5],
    [5, 6],
  ]) {
    createMeshEntity({
      geo: { id: 'exampleInputHelpCrate', type: 'BOX', params: { width: 1, height: 1, depth: 1 } },
      mat: { id: 'exampleInputHelpCrate', type: 'STANDARD', params: { color: '#7cc46b' } },
      position: { x, y: 0.5, z },
      castShadow: true,
      receiveShadow: true,
    });
  }
  return createMeshEntity({
    geo: {
      id: 'exampleInputHelpWalker',
      type: 'BOX',
      params: { width: 0.8, height: 1.2, depth: 0.5 },
    },
    mat: { id: 'exampleInputHelpWalker', type: 'STANDARD', params: { color: '#e8833a' } },
    position: { y: WALKER_Y },
    castShadow: true,
  });
};

// #region input-help-walk (shown in the Hub: hub/pages/examples/input-help/)
/** The walker read from its map every frame: no physics, so a scene looper moves it */
const driveWalker = (walk: ActionMap, walker: number) => {
  const world = getECSWorld();
  const pos = { x: 0, y: WALKER_Y, z: 0 };
  const rot = new THREE.Quaternion();
  let heading = 0;
  let hopTime = -1;
  let spinTime = -1;
  // At the press: what starts an animation, not a simulation's input
  walk.onPressed('jump', () => {
    if (hopTime < 0) hopTime = 0;
  });
  walk.onPressed('spin', () => {
    if (spinTime < 0) spinTime = 0;
  });
  // listed: false in its JSON: it works, but isn't on the help page
  walk.onPressed('recenter', () => {
    pos.x = 0;
    pos.z = 0;
  });
  createSceneMainLooper((delta) => {
    const move = walk.read('move');
    const speed = WALK_SPEED * (walk.read('run').isDown ? 2 : 1);
    if (move.value > 0) {
      // Up is North, -Z; the walker faces where it goes
      pos.x = THREE.MathUtils.clamp(pos.x + move.x * speed * delta, -HALF, HALF);
      pos.z = THREE.MathUtils.clamp(pos.z - move.y * speed * delta, -HALF, HALF);
      heading = Math.atan2(-move.x, move.y);
    }
    pos.y = WALKER_Y;
    if (hopTime >= 0) {
      hopTime += delta;
      pos.y += Math.sin(Math.PI * Math.min(1, hopTime / HOP_SEC)) * HOP_HEIGHT;
      if (hopTime >= HOP_SEC) hopTime = -1;
    }
    let spin = 0;
    if (spinTime >= 0) {
      spinTime += delta;
      spin = Math.PI * 2 * Math.min(1, spinTime / SPIN_SEC);
      if (spinTime >= SPIN_SEC) spinTime = -1;
    }
    rot.setFromAxisAngle(Y_AXIS, heading + spin);
    world.setTransform(walker, { pos, rot });
  }, SCENE_ID);
};
// #endregion input-help-walk

export const scene = async () => {
  isHelpOpen = false;
  // The help page's icons, named by the walker's JSON (`icon`): a production build registers only
  // the icons the app registers
  registerIcon('exampleInputHelpRun', speedometerIcon);
  registerIcon('exampleInputHelpJump', rocketTakeoffIcon);
  registerIcon('exampleInputHelpSpin', arrowClockwiseIcon);

  // The scene JSON names both maps, so the load created them before this code runs
  const walk = existsOrThrow(getActionMap('exampleInputHelpWalk'), 'No exampleInputHelpWalk map');
  const menu = existsOrThrow(getActionMap('exampleInputHelpMenu'), 'No exampleInputHelpMenu map');
  applySavedBindings([walk, menu]);

  const walker = createYard();
  driveWalker(walk, walker);
  const updatePrompts = createPrompts(walk, menu);
  menu.onPressed('controls', () => toggleHelp(updatePrompts));
  // A scene load removes the dialog without closing it: the contexts back on
  registerOnSceneExit(SCENE_ID, () => {
    isHelpOpen = false;
    setActionContextEnabled('GAMEPLAY', true);
    setActionContextEnabled(MENU_CONTEXT, true);
  });
};
