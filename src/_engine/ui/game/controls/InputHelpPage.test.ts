import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { dispatchKey, stubKitDomAsync } from '../../testing/KitDom';
import { createHudRoot, getHUDRootCMP } from '../../core/HUD';
import { registerIcon } from '../../core/icons/SvgIcon';
import type { ControlsBinding } from './ControlsPageTypes';
import {
  createInputHelpPage,
  type InputHelpData,
  type InputHelpLiveMap,
  type InputHelpPageProps,
  type InputHelpRebind,
} from './InputHelpPage';

const SPACE: ControlsBinding = { device: 'KEYBOARD', keys: [' '] };
const ENTER: ControlsBinding = { device: 'KEYBOARD', keys: ['Enter'] };

/** Two maps as `getInputHelp` gives them: a group across both, each with an action in none */
const makeHelp = (): InputHelpData => ({
  maps: [
    {
      id: 'walk',
      name: 'Walking',
      context: 'GAMEPLAY',
      actions: [
        {
          mapId: 'walk',
          actionId: 'move',
          type: 'AXIS_2D',
          name: 'Move',
          groupId: 'movement',
          bindings: [{ device: 'KEYBOARD', up: ['w'], down: ['s'], left: ['a'], right: ['d'] }],
        },
        {
          mapId: 'walk',
          actionId: 'jump',
          type: 'BUTTON',
          name: 'Jump',
          icon: 'testJump',
          groupId: 'movement',
          bindings: [SPACE],
        },
        {
          mapId: 'walk',
          actionId: 'use',
          type: 'BUTTON',
          name: 'Use',
          description: 'Open, pick up',
          bindings: [{ device: 'KEYBOARD', keys: ['e'] }],
        },
      ],
    },
    {
      id: 'menu',
      context: 'MENU',
      actions: [
        { mapId: 'menu', actionId: 'select', type: 'BUTTON', name: 'Select', bindings: [ENTER] },
        {
          mapId: 'menu',
          actionId: 'back',
          type: 'BUTTON',
          name: 'Back',
          groupId: 'movement',
          bindings: [{ device: 'KEYBOARD', keys: ['e'] }],
        },
      ],
    },
  ],
  groups: [{ id: 'movement', title: 'Movement', description: 'Getting around' }],
});

/** A live map: its bindings by action, its writes counted */
const makeMap = (bindings: Record<string, readonly ControlsBinding[]>) => {
  const setBindings = vi.fn((actionId: string, next: readonly ControlsBinding[]) => {
    bindings[actionId] = next;
  });
  const map: InputHelpLiveMap = {
    getBindings: (actionId) => bindings[actionId] ?? [],
    setBindings,
  };
  return { map, bindings, setBindings };
};

const addPage = (props: Partial<InputHelpPageProps> = {}) => {
  const page = createInputHelpPage({ help: makeHelp(), ...props });
  getHUDRootCMP().add(page.cmp);
  return { page, elem: page.cmp.elem };
};

const sectionsOf = (elem: Element) =>
  [...elem.querySelectorAll('tbody.aekControlsPage__rows')].map((body) => [
    body.querySelector('.aekControlsPage__sectionTitle')?.textContent,
    ...[...body.querySelectorAll('.aekControlsPage__row')].map((row) =>
      row.getAttribute('data-action')
    ),
  ]);

const getSlot = (elem: Element, rowId: string) =>
  elem.querySelector(
    `[data-action="${rowId}"] [data-column="KEYBOARD_MOUSE"] .aekControlsPage__bind`
  ) as HTMLButtonElement | null;

const glyphNames = (elem: Element) =>
  [...elem.querySelectorAll('.aekInputGlyph')].map((glyph) => glyph.getAttribute('aria-label'));

beforeAll(async () => {
  await stubKitDomAsync();
  createHudRoot({ slot: document.getElementById('hudSlot') as HTMLElement });
  registerIcon('testJump', '<svg class="testJump"></svg>');
});

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.runOnlyPendingTimers();
  vi.useRealTimers();
});

describe('input help page (p771 D6)', () => {
  it('lists a section per group, then one per map for its actions in no group', () => {
    const { page, elem } = addPage();
    expect(sectionsOf(elem)).toEqual([
      ['Movement', 'walk/move', 'walk/jump', 'menu/back'],
      ['Walking', 'walk/use'],
      // A map without a name: its id
      ['menu', 'menu/select'],
    ]);
    expect(elem.querySelector('.aekControlsPage__sectionDescription')?.textContent).toBe(
      'Getting around'
    );
    expect(
      elem.querySelector('[data-action="walk/use"] .aekControlsPage__actionDescription')
        ?.textContent
    ).toBe('Open, pick up');
    // An action's icon is the registered one
    expect(elem.querySelector('[data-action="walk/jump"] .testJump')).not.toBeNull();
    page.cmp.remove();
  });

  it('is a read-only page of the defaults without maps', () => {
    const { page, elem } = addPage();
    expect(elem.querySelector('.aekControlsPage__bind')).toBeNull();
    expect(glyphNames(elem.querySelector('[data-action="walk/jump"]') as Element)).toEqual([
      'Space',
    ]);
    expect(elem.querySelector('.aekControlsPage__reset')).toBeNull();
    expect(page.getBindings('walk', 'jump')).toEqual([SPACE]);
    page.cmp.remove();
  });

  it('rebinds through the live map, reporting the map and action after it took them', () => {
    const defaults = Object.fromEntries(
      makeHelp().maps[0].actions.map((action) => [action.actionId, action.bindings])
    );
    const walk = makeMap({ ...defaults, jump: [{ device: 'KEYBOARD', keys: ['j'] }] });
    const onRebind = vi.fn<(change: InputHelpRebind) => void>();
    const { page, elem } = addPage({
      // The menu's map isn't there: its rows are the defaults, not rebindable
      getMap: (id) => (id === 'walk' ? walk.map : undefined),
      onRebind,
    });
    // The live bindings, not the defaults
    expect(glyphNames(getSlot(elem, 'walk/jump') as Element)).toEqual(['J']);
    expect(getSlot(elem, 'menu/select')).toBeNull();
    expect(elem.querySelector('.aekControlsPage__reset')).not.toBeNull();
    (getSlot(elem, 'walk/jump') as HTMLButtonElement).click();
    dispatchKey(document.body, 'keydown', 'f');
    expect(walk.setBindings).toHaveBeenCalledWith('jump', [{ device: 'KEYBOARD', keys: ['f'] }]);
    expect(onRebind).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'walk/jump', mapId: 'walk', actionId: 'jump' })
    );
    // Reset puts the JSON's defaults back, through the map
    page.reset();
    expect(walk.bindings.jump).toEqual([SPACE]);
    expect(onRebind).toHaveBeenCalledTimes(2);
    expect(onRebind).toHaveBeenLastCalledWith(
      expect.objectContaining({ mapId: 'walk', actionId: 'jump', reason: 'reset' })
    );
    page.cmp.remove();
  });

  it('collides only within a map’s context, or the group conflictGroup gives', () => {
    const walk = makeMap({ use: [{ device: 'KEYBOARD', keys: ['e'] }], jump: [SPACE] });
    const menu = makeMap({ back: [{ device: 'KEYBOARD', keys: ['e'] }], select: [ENTER] });
    const maps: Record<string, InputHelpLiveMap> = { walk: walk.map, menu: menu.map };
    const { page, elem } = addPage({ getMap: (id) => maps[id] });
    // E is the menu's Back too: no question, another context
    (getSlot(elem, 'walk/jump') as HTMLButtonElement).click();
    dispatchKey(document.body, 'keydown', 'e');
    expect(elem.querySelector('.aekControlsPage__conflict')?.textContent).toContain('Use');
    page.cancelCapture();
    (getSlot(elem, 'menu/select') as HTMLButtonElement).click();
    dispatchKey(document.body, 'keydown', 'e');
    expect(elem.querySelector('.aekControlsPage__conflict')?.textContent).toContain('Back');
    page.cancelCapture();
    page.cmp.remove();
    // Maps that are on together: one group
    const together = addPage({ getMap: (id) => maps[id], conflictGroup: () => 'all' });
    (getSlot(together.elem, 'menu/select') as HTMLButtonElement).click();
    dispatchKey(document.body, 'keydown', ' ');
    expect(together.elem.querySelector('.aekControlsPage__conflict')?.textContent).toContain(
      'Jump'
    );
    together.page.cancelCapture();
    together.page.cmp.remove();
  });

  it('reads the maps again on refresh, and lists other help', () => {
    const walk = makeMap({ jump: [SPACE] });
    let isWalkThere = false;
    const { page, elem } = addPage({
      getMap: (id) => (id === 'walk' && isWalkThere ? walk.map : undefined),
    });
    expect(getSlot(elem, 'walk/jump')).toBeNull();
    // A scene load made the map: its rows become rebindable
    isWalkThere = true;
    page.refresh();
    expect(getSlot(elem, 'walk/jump')).not.toBeNull();
    // Bindings changed elsewhere (overrides applied): shown in place, the focus kept
    const slot = getSlot(elem, 'walk/jump') as HTMLButtonElement;
    slot.focus();
    walk.bindings.jump = [{ device: 'KEYBOARD', keys: ['k'] }];
    page.refresh();
    expect(glyphNames(getSlot(elem, 'walk/jump') as Element)).toEqual(['K']);
    expect(document.activeElement).toBe(getSlot(elem, 'walk/jump'));
    // A group the help doesn't list: the action is in its map's section
    page.setHelp({ maps: [makeHelp().maps[1]], groups: [] });
    expect(sectionsOf(elem)).toEqual([['menu', 'menu/select', 'menu/back']]);
    page.cmp.remove();
  });
});
