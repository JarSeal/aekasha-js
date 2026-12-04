import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { dispatchKey, stubKitDomAsync } from '../ui/testing/KitDom';

// The dialog's content is captured from openDialog; the bindings are this test's
const dialog = vi.hoisted(() => ({ props: null as { content: () => unknown } | null }));
vi.mock(import('../ui/overlays/windows/DialogWindow'), () => ({
  openDialog: (props: unknown) => {
    dialog.props = props as { content: () => unknown };
  },
}));
const closed = vi.hoisted(() => ({ ids: [] as string[] }));
vi.mock(import('../ui/overlays/windows/DraggableWindow'), async (importOriginal) => ({
  ...(await importOriginal()),
  closeDraggableWindow: (id: string) => {
    closed.ids.push(id);
  },
}));
vi.mock(import('../kernel/scene/Scene'), async (importOriginal) => ({
  ...(await importOriginal()),
  getCurrentSceneId: () => 'sceneA',
}));
// CONFIG.ts' debugKeyBindings, over the defaults; getters keep the env flags live bindings
const config = vi.hoisted(() => ({ value: {} as object }));
vi.mock(import('../kernel/config/Config'), async (importOriginal) => {
  const original = await importOriginal();
  return Object.defineProperties(
    { ...original, getConfig: () => ({ ...original.getConfig(), ...config.value }) },
    {
      IS_DEBUG_ENV: { get: () => original.IS_DEBUG_ENV, enumerable: true },
      IS_PROD_TEST_MODE: { get: () => original.IS_PROD_TEST_MODE, enumerable: true },
    }
  );
});
const input = vi.hoisted(() => ({
  keyBindings: [] as unknown[],
  maps: [] as unknown[],
}));
vi.mock(import('../kernel/input/KeyboardInput'), async (importOriginal) => ({
  ...(await importOriginal()),
  getKeyBindings: () => input.keyBindings as never,
}));
// The registered editor views and the active one
const views = vi.hoisted(() => ({ list: [] as unknown[], activeId: 'runtime' }));
vi.mock(import('../kernel/render/Views'), async (importOriginal) => ({
  ...(await importOriginal()),
  getViews: () => views.list as never,
  getActiveViewId: () => views.activeId,
}));
vi.mock(import('../kernel/input/Actions'), async (importOriginal) => ({
  ...(await importOriginal()),
  getActionMaps: () => input.maps as never,
  getActionMap: (id: string) =>
    (input.maps as { id: string }[]).find((map) => map.id === id) as never,
}));

import type { CMPHandle } from '../ui/core/CMPTypes';
import { CMP } from '../ui/core/CMP';
import type { ActionBinding } from '../kernel/input/ActionTypes';
import type { InputGroupDef } from '../kernel/input/InputSharedTypes';
import { registerBuiltInIcons } from '../ui/core/icons/SvgIcon';
import type { DebugKeyListEntry } from './DefaultDebugKeyBindings';
import { MATERIAL_EDITOR_VIEW_ID } from './MaterialEditor';
import { getDebugKeysActionMapId, getDefaultDebugKeyBindings } from './DefaultDebugKeyBindings';
import { RUNTIME_VIEW_ID } from '../kernel/render/Views';
import { getAppData, setAppData } from '../kernel/scene/AppData';
import type { SceneData } from '../kernel/scene/Scene';
import type { InputMapDef } from '../schemas/InputMapSchema';
import {
  cycleDebugKeyShortcutsDialog,
  openDebugKeyShortcutsDialog,
} from './_dbg__DebugKeyShortcuts';

type FakeAction = { name?: string; type?: string; groupId?: string; bindings: ActionBinding[] };

/** An action map as the dialog reads it */
const createMap = (
  id: string,
  actions: { [id: string]: FakeAction },
  opts: { sceneId?: string; context?: string; groups?: InputGroupDef[] } = {}
) => ({
  id,
  sceneId: opts.sceneId,
  context: opts.context ?? 'GAME',
  actions: Object.fromEntries(
    Object.entries(actions).map(([key, a]) => [
      key,
      { name: a.name, type: a.type ?? 'BUTTON', groupId: a.groupId },
    ])
  ),
  getBindings: (actionId: string) => actions[actionId]?.bindings ?? [],
  getGroups: () => opts.groups ?? [],
  isActive: () => true,
});

/** An editor view as the dialog reads it */
const createView = (id: string, title: string, debugKeys?: DebugKeyListEntry[]) => ({
  id,
  title,
  icon: 'material',
  debugKeys,
});

/** The engine's debug keys' map, bound as defined */
const createDebugMap = () =>
  createMap(
    getDebugKeysActionMapId(RUNTIME_VIEW_ID),
    Object.fromEntries(
      getDefaultDebugKeyBindings().debug.keys.map((def) => [
        def.id,
        {
          bindings: [
            {
              device: 'KEYBOARD',
              keys: Array.isArray(def.chord) ? def.chord : [def.chord],
            } as ActionBinding,
          ],
        },
      ])
    ),
    { context: 'DEBUG' }
  );

let root: CMPHandle;

/** The dialog's content as the last openDialog call builds it, in the page */
const mountDialog = () => {
  // The dialog passes its tab (the asked one, else the active view's) as its data
  const props = dialog.props as { data: unknown; content: (data?: unknown) => CMPHandle };
  root = props.content(props.data);
  document.body.appendChild(root.elem);
  return root.elem;
};
const open = (tab?: string) => {
  root?.remove();
  openDebugKeyShortcutsDialog(tab);
  return mountDialog();
};
const getTabs = (elem: HTMLElement) => [...elem.querySelectorAll<HTMLElement>('[role="tab"]')];
const getShownPanel = (elem: HTMLElement) =>
  elem.querySelector<HTMLElement>('[role="tabpanel"]:not([hidden])') as HTMLElement;
/** A tab's or a section's label (an icon's SVG has text nodes of its own) */
const getLabel = (elem: Element | null | undefined) =>
  elem?.querySelector('.aekTabs__label, .aekAccordion__title')?.textContent;
const getTabLabels = (elem: HTMLElement) => getTabs(elem).map(getLabel);
const getHeadings = (elem: HTMLElement) =>
  [...getShownPanel(elem).querySelectorAll('h4')].map(getLabel);
/** A section's header button by its title */
const getSectionTrigger = (elem: HTMLElement, title: string) =>
  [...getShownPanel(elem).querySelectorAll<HTMLElement>('.aekAccordion__trigger')].find(
    (t) => getLabel(t.parentElement) === title
  ) as HTMLElement;
/** The title of the section a row is in */
const getRowSection = (row: HTMLElement) =>
  getLabel(row.closest('.aekAccordion__item')?.querySelector('h4'));
/** A row's element by its name's text (without its id) */
const getRow = (elem: HTMLElement, name: string) =>
  [...getShownPanel(elem).querySelectorAll<HTMLElement>('.aekList__row')].find(
    (row) => row.querySelector('p')?.firstChild?.textContent === name
  ) as HTMLElement;
const getKbds = (row: HTMLElement) =>
  [...row.querySelectorAll('kbd.aekKbd')].map((kbd) =>
    [...kbd.querySelectorAll('kbd.aekKbd__key')].map((key) => key.textContent).join('+')
  );
const getBadges = (row: HTMLElement) =>
  [...row.querySelectorAll('.aekBadge')].map((badge) => badge.textContent);

beforeAll(async () => {
  await stubKitDomAsync();
  registerBuiltInIcons();
  // The keys' names as on Windows and Linux (Node's navigator says the host's platform: on macOS
  // the hints would be ⌃ ⇧ ⌥ ⌘)
  Object.defineProperty(globalThis.navigator, 'platform', {
    value: 'Linux x86_64',
    configurable: true,
  });
  // A root for the dialog's content (the overlay stack's listeners need a kit root's element)
  document.body.appendChild(CMP({ id: 'hudRoot', idAttr: true, class: 'aekUi' }).elem);
});

beforeEach(() => {
  config.value = {};
  input.keyBindings = [];
  input.maps = [createDebugMap()];
  closed.ids = [];
  views.list = [];
  views.activeId = RUNTIME_VIEW_ID;
});

describe('the key shortcuts dialog (p806 D10)', () => {
  it('is a kit tab per view with debug keys and App, the asked one selected, with a kit close button', () => {
    const elem = open(RUNTIME_VIEW_ID);
    const tabs = getTabs(elem);
    expect(getTabLabels(elem)).toEqual(['Runtime', 'App (current scene)']);
    expect(tabs.map((t) => t.getAttribute('aria-selected'))).toEqual(['true', 'false']);
    expect(tabs[0].querySelector('.aekTabs__icon svg')).toBeTruthy();
    expect(elem.querySelector('[role="tablist"]')?.getAttribute('aria-label')).toBe(
      'Key shortcuts'
    );
    expect(getHeadings(elem)).toEqual([
      'Debugger',
      'Camera',
      'Loops and modes',
      'Viewport helpers and tools',
      'Production test mode',
      'Pointer and context',
    ]);
    const close = [...elem.querySelectorAll<HTMLElement>('button.aekButton')].find(
      (b) => b.textContent === 'Close'
    ) as HTMLElement;
    close.click();
    expect(closed.ids).toEqual(['debugKeyShortcutsDialog']);
  });

  // p770 D10
  it("lists CONFIG.ts' groups in their order, an unknown group's key under Other, a hidden group's none", () => {
    config.value = {
      debugKeyBindings: {
        runtimeView: {
          groups: [
            { id: 'aek:camera', title: 'Cameras', orderNr: -1 },
            { id: 'aek:viewport', hidden: true },
          ],
          keys: [
            { id: 'sc-toggle-profiler', groupId: 'nowhere' },
            { id: 'sc-toggle-env-ball', groupId: 'aek:debugger' },
          ],
        },
      },
    };
    const elem = open(RUNTIME_VIEW_ID);
    expect(getHeadings(elem)).toEqual([
      'Cameras',
      'Debugger',
      'Loops and modes',
      'Production test mode',
      'Pointer and context',
      'Other',
    ]);
    expect(getRow(elem, 'Open / close the profiler window')).toBeTruthy();
    expect(getRow(elem, 'Toggle environment ball')).toBeTruthy();
    expect(getRow(elem, 'Toggle axes gizmo')).toBeUndefined();
  });

  it("shows an engine key's chord as key hints, its state as a badge and the app's sharing as a note", () => {
    input.keyBindings = [
      { id: 'appH', name: 'App help', type: 'KEY_UP', chord: { key: 'h' }, fn: () => {} },
    ];
    const elem = open(RUNTIME_VIEW_ID);
    const row = getRow(elem, 'Toggle debug drawer (an editor view: its own drawer)');
    expect(getKbds(row)).toEqual(['H']);
    expect(row.querySelector('.aekKbd')?.tagName).toBe('KBD');
    // The key cap's name (the kit's), the id after the name, set as text
    expect(row.textContent).toContain('sc-toggle-debug-drawer');
    expect(getBadges(row)).toEqual(['Shared with app']);
    expect(row.querySelector('.aekBadge')?.getAttribute('data-tone')).toBe('warning');
    expect(row.textContent).toContain('Also bound by the app: “App help” (both run).');
    // Shared, not inactive: both run
    expect(row.firstElementChild?.hasAttribute('data-inactive')).toBe(false);
  });

  it('marks a key the app unbound inactive, its badge saying why', () => {
    const map = createDebugMap();
    const getBindings = map.getBindings;
    map.getBindings = (id) => (id === 'sc-toggle-debug-drawer' ? [] : getBindings(id));
    input.maps = [map];
    const row = getRow(
      open(RUNTIME_VIEW_ID),
      'Toggle debug drawer (an editor view: its own drawer)'
    );
    expect(getBadges(row)).toEqual(['Unbound by app']);
    expect(row.querySelector('[data-inactive]')).toBeTruthy();
  });

  it('writes pointer input as text and a context key as a key hint', () => {
    const elem = open(RUNTIME_VIEW_ID);
    const orbit = getRow(elem, 'Pan the debug camera');
    expect(getKbds(orbit)).toEqual([]);
    expect(orbit.textContent).toContain('Right drag');
    expect(getBadges(orbit)).toEqual(['Debug camera']);
    expect(getKbds(getRow(elem, 'Cancel the pick'))).toEqual(['Esc']);
    // Each chord its own key hint, so the column wraps between them
    const undo = getRow(elem, 'Undo debugger action');
    expect(getKbds(undo).length).toBe(2);
    const between = undo.querySelector('kbd.aekKbd')?.nextElementSibling;
    expect(between?.tagName).toBe('SPAN');
    expect(between?.textContent).toBe('or');
  });

  it("lists the app's keys by scope, an action's bindings with 'or' between them", () => {
    input.keyBindings = [
      {
        id: 'jump',
        name: 'Jump',
        type: 'KEY_DOWN',
        chord: { key: 'j' },
        sceneId: 'sceneA',
        description: 'Up we go',
        fn: () => {},
      },
      {
        id: 'mute',
        type: 'KEY_UP',
        chord: { key: 'm', ctrl: true },
        enabled: false,
        fn: () => {},
      },
      { id: 'other', type: 'KEY_UP', chord: { key: 'q' }, sceneId: 'sceneB', fn: () => {} },
    ];
    input.maps.push(
      createMap('game', {
        fire: {
          name: 'Fire',
          bindings: [
            { device: 'KEYBOARD', keys: ['f'] } as ActionBinding,
            { device: 'MOUSE', button: 'LEFT' } as ActionBinding,
          ],
        },
      })
    );
    const elem = open('APP');
    expect(getHeadings(elem)).toEqual([
      'This scene (sceneA)',
      'All scenes',
      'Debug keys (CONFIG.ts)',
    ]);
    const jump = getRow(elem, 'Jump');
    expect(getKbds(jump)).toEqual(['J']);
    expect(jump.textContent).toContain('Up we go');
    expect(getBadges(jump)).toEqual(['Key down', 'Works with debug camera']);
    // Named by its id: no id after it
    const mute = getRow(elem, 'mute');
    expect(getKbds(mute)).toEqual(['Ctrl+M']);
    expect(getBadges(mute)).toContain('Disabled');
    expect(mute.querySelector('[data-inactive]')).toBeTruthy();
    const fire = getRow(elem, 'Fire');
    expect(getKbds(fire)).toEqual(['F']);
    expect(fire.textContent).toContain('orMouse left');
    expect(getShownPanel(elem).textContent).toContain('1 key of other scenes not listed.');
    expect(getShownPanel(elem).textContent).toContain('No key bindings.');
  });

  it('builds a tab again on each selection, and the arrows move between the tabs', () => {
    const elem = open(RUNTIME_VIEW_ID);
    const [runtimeTab, appTab] = getTabs(elem);
    runtimeTab.focus();
    dispatchKey(runtimeTab, 'keydown', 'ArrowRight');
    expect(document.activeElement).toBe(appTab);
    expect(appTab.getAttribute('aria-selected')).toBe('true');
    expect(getRow(elem, 'Late')).toBeUndefined();
    input.keyBindings = [{ id: 'late', name: 'Late', type: 'KEY_UP', chord: { key: 'l' } }];
    dispatchKey(appTab, 'keydown', 'ArrowLeft');
    dispatchKey(runtimeTab, 'keydown', 'ArrowRight');
    expect(getRow(elem, 'Late')).toBeTruthy();
  });

  // p770 D11
  it("has the editor views' tabs in their order, opening on the active view's", () => {
    views.list = [
      createView(MATERIAL_EDITOR_VIEW_ID, 'Material editor'),
      createView('noKeys', 'No keys'),
      createView('terrain', 'Terrain editor', [
        { type: 'GROUP', id: 'brush', title: 'Brush' },
        { id: 'grow', groupId: 'brush', type: 'KEY_DOWN', chord: { key: ']' }, fn: () => {} },
      ]),
    ];
    views.activeId = MATERIAL_EDITOR_VIEW_ID;
    const elem = open();
    const tabs = getTabs(elem);
    expect(getTabLabels(elem)).toEqual([
      'Runtime',
      'Material editor',
      'Terrain editor',
      'App (current scene)',
    ]);
    expect(tabs[1].getAttribute('aria-selected')).toBe('true');
    // Its own list: no debug camera, prod test keys or internal keys
    expect(getHeadings(elem)).toEqual([
      'Debugger',
      'Loops and modes',
      'Viewport helpers and tools',
      'Pointer and context',
    ]);
    expect(getRow(elem, 'Pause / play the view')).toBeTruthy();
    expect(getRow(elem, 'Toggle debug camera')).toBeUndefined();
    // A view without a list has no tab: its dialog opens on the Runtime view's
    views.activeId = 'noKeys';
    expect(getTabs(open())[0].getAttribute('aria-selected')).toBe('true');
    expect(getRow(open('terrain'), 'grow')).toBeTruthy();
  });

  it("I opens the dialog on the active view's tab, then selects the next tab, wrapping", () => {
    views.list = [createView(MATERIAL_EDITOR_VIEW_ID, 'Material editor')];
    views.activeId = MATERIAL_EDITOR_VIEW_ID;
    root?.remove();
    cycleDebugKeyShortcutsDialog();
    expect(dialog.props).toMatchObject({
      title: 'Key shortcuts',
      data: { tab: MATERIAL_EDITOR_VIEW_ID },
    });
    const elem = mountDialog();
    const selected = () =>
      getLabel(getTabs(elem).find((t) => t.getAttribute('aria-selected') === 'true'));
    expect(selected()).toBe('Material editor');
    // Open: the next tab, in place (no openDialog), focused
    dialog.props = null;
    cycleDebugKeyShortcutsDialog();
    expect(dialog.props).toBeNull();
    expect(selected()).toBe('App (current scene)');
    expect(getLabel(document.activeElement)).toBe('App (current scene)');
    cycleDebugKeyShortcutsDialog();
    expect(selected()).toBe('Runtime');
    // From a tab the pointer chose; the focus in a panel goes to the new tab
    getTabs(elem)[1].click();
    getSectionTrigger(elem, 'Debugger').focus();
    cycleDebugKeyShortcutsDialog();
    expect(selected()).toBe('App (current scene)');
    expect(getLabel(document.activeElement)).toBe('App (current scene)');
    // Closed again: opens it
    root.remove();
    cycleDebugKeyShortcutsDialog();
    expect(dialog.props).toMatchObject({ data: { tab: MATERIAL_EDITOR_VIEW_ID } });
  });

  it("an editor view's tab notes only the app's CONFIG.ts debug keys, which run in every view", () => {
    views.list = [createView(MATERIAL_EDITOR_VIEW_ID, 'Material editor')];
    input.keyBindings = [
      { id: 'appH', name: 'App help', type: 'KEY_UP', chord: { key: 'h' }, fn: () => {} },
    ];
    const name = 'Toggle debug drawer (an editor view: its own drawer)';
    expect(getBadges(getRow(open(MATERIAL_EDITOR_VIEW_ID), name))).toEqual(['Default']);
    input.maps.push(
      createMap(
        'aek:appDebugKeys',
        { appDrawer: { bindings: [{ device: 'KEYBOARD', keys: ['h'] } as ActionBinding] } },
        { context: 'DEBUG' }
      )
    );
    expect(getBadges(getRow(open(MATERIAL_EDITOR_VIEW_ID), name))).toEqual(['Shared with app']);
  });

  it('lists a key CONFIG.ts adds, in its group', () => {
    config.value = {
      debugKeyBindings: {
        runtimeView: {
          keys: [
            { id: 'my-key', name: 'My key', groupId: 'aek:camera', chord: { key: 'k' }, fn() {} },
          ],
        },
        prodTest: {
          keys: [{ id: 'my-prod-key', name: 'My prod key', chord: { key: 'F4' }, fn() {} }],
        },
      },
    };
    // The Runtime view's map as the engine makes it from the configured list
    const map = createDebugMap();
    map.actions['my-key'] = { name: 'My key', type: 'BUTTON', groupId: 'aek:camera' };
    const getBindings = map.getBindings;
    map.getBindings = (id) =>
      id === 'my-key'
        ? [{ device: 'KEYBOARD', keys: [{ key: 'k' }] } as ActionBinding]
        : getBindings(id);
    input.maps = [map];
    const elem = open(RUNTIME_VIEW_ID);
    const row = getRow(elem, 'My key');
    expect(getKbds(row)).toEqual(['K']);
    expect(getBadges(row)).toEqual(['Added']);
    expect(row.textContent).toContain('Added in CONFIG.ts (debugKeyBindings).');
    expect(getRowSection(row)).toBe('Camera');
    // Without a group: Other
    const prodRow = getRow(elem, 'My prod key');
    expect(getRowSection(prodRow)).toBe('Other');
  });

  it("a group's icon is in its heading, and a collapsed group starts shut", () => {
    config.value = {
      debugKeyBindings: {
        runtimeView: { groups: [{ id: 'aek:camera', icon: 'camera', collapsed: true }] },
      },
    };
    const elem = open(RUNTIME_VIEW_ID);
    const camera = getSectionTrigger(elem, 'Camera');
    expect(camera.querySelector('.aekAccordion__icon svg')).toBeTruthy();
    expect(camera.getAttribute('aria-expanded')).toBe('false');
    expect(getSectionTrigger(elem, 'Debugger').getAttribute('aria-expanded')).toBe('true');
  });

  it("lists the app's grouped keys by group, merged across maps, the rest by scope", () => {
    const pad = (keys: string[]) => [{ device: 'KEYBOARD', keys } as ActionBinding];
    const move: InputGroupDef = { id: 'move', title: 'Movement', orderNr: 1 };
    input.keyBindings = [
      {
        id: 'mapKey',
        name: 'Map',
        type: 'KEY_UP',
        chord: { key: 'm' },
        group: { id: 'ui', title: 'Interface', orderNr: 2, description: 'Menus.' },
        fn: () => {},
      },
      {
        id: 'zoom',
        name: 'Zoom',
        type: 'KEY_UP',
        chord: { key: 'z' },
        group: 'move',
        fn: () => {},
      },
      { id: 'loose', name: 'Loose', type: 'KEY_UP', chord: { key: 'l' }, fn: () => {} },
    ];
    input.maps.push(
      createMap(
        'walk',
        { run: { name: 'Run', groupId: 'move', bindings: pad(['r']) } },
        { groups: [move] }
      ),
      createMap(
        'fly',
        {
          climb: { name: 'Climb', groupId: 'move', bindings: pad(['c']) },
          secret: { name: 'Secret', groupId: 'dev', bindings: pad(['x']) },
          fire: { name: 'Fire', bindings: pad(['f']) },
        },
        {
          sceneId: 'sceneA',
          groups: [
            { id: 'move', title: 'Flying' },
            { id: 'dev', title: 'Dev', hidden: true },
          ],
        }
      )
    );
    const elem = open('APP');
    expect(getHeadings(elem)).toEqual([
      'Movement',
      'Interface',
      'This scene (sceneA)',
      'All scenes',
    ]);
    expect(getShownPanel(elem).textContent).toContain('Menus.');
    expect(getBadges(getRow(elem, 'Run'))).toContain('All scenes');
    expect(getBadges(getRow(elem, 'Climb'))).toContain('This scene');
    expect(getRowSection(getRow(elem, 'Zoom'))).toBe('Movement');
    expect(getRowSection(getRow(elem, 'Fire'))).toBe('This scene (sceneA)');
    expect(getRow(elem, 'Loose')).toBeTruthy();
    expect(getRow(elem, 'Secret')).toBeUndefined();
  });

  it('lists the input map JSONs whose maps aren’t there as declared, inactive, by group or scope', () => {
    const key = (keys: string[]) => [{ device: 'KEYBOARD' as const, keys }];
    const walk: InputMapDef = {
      id: 'walk',
      actions: { run: { type: 'BUTTON', name: 'Run' } },
      bindings: { run: key(['r']) },
    };
    const cave: InputMapDef = {
      id: 'cave',
      groups: [{ id: 'light', title: 'Light' }],
      actions: {
        torch: { type: 'BUTTON', name: 'Torch', groupId: 'light' },
        crawl: { type: 'BUTTON', name: 'Crawl', description: 'Low tunnels.' },
      },
      bindings: { torch: key(['t']) },
    };
    const menu: InputMapDef = {
      id: 'menu',
      actions: { pause: { type: 'BUTTON', name: 'Pause' } },
      bindings: { pause: key(['Escape']) },
    };
    const sceneA: SceneData = { id: 'sceneA', sceneFile: '', inputMaps: [walk, cave] };
    const before = getAppData();
    setAppData({ ...before, json: { ...before.json, scenes: { sceneA }, appInputMaps: [menu] } });
    // walk's map is there: listed live, once; cave's and the app-wide menu's aren't
    input.maps.push(
      createMap('walk', { run: { name: 'Run', bindings: key(['r']) } }, { sceneId: 'sceneA' })
    );
    const elem = open('APP');
    expect(getHeadings(elem)).toEqual(['Light', 'This scene (sceneA)', 'All scenes']);
    expect(getBadges(getRow(elem, 'Run'))).not.toContain('Declared, not created');
    const torch = getRow(elem, 'Torch');
    expect(getRowSection(torch)).toBe('Light');
    expect(getBadges(torch)).toEqual([
      'Button',
      'Action map cave',
      'Declared, not created',
      'This scene',
    ]);
    expect(getKbds(torch)).toEqual(['T']);
    expect(torch.querySelector('[data-inactive]')).toBeTruthy();
    expect(getRowSection(getRow(elem, 'Crawl'))).toBe('This scene (sceneA)');
    expect(getRow(elem, 'Crawl').textContent).toContain('Low tunnels.');
    expect(getRowSection(getRow(elem, 'Pause'))).toBe('All scenes');
    setAppData(before);
  });
});
