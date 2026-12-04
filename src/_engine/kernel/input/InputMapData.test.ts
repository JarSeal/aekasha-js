import { beforeEach, describe, expect, expectTypeOf, it } from 'vitest';
import type { InputMapDef } from '../../schemas/InputMapSchema';
import { setAppData, type AppData } from '../scene/AppData';
import type { InputHelpData, InputHelpLiveMap } from '../../ui/game/controls/InputHelpPage';
import type { getActionMap } from './Actions';
import type { ActionBinding, ActionMap, ActionMapById } from './ActionTypes';
import {
  getAppInputMapDefs,
  getInputHelp,
  getInputMapDef,
  type InputMapDefById,
  type InputMapDefOf,
} from './InputMapData';

const walk: InputMapDef = {
  id: 'walk',
  name: 'Walking',
  groups: [
    { id: 'move', title: 'Movement', orderNr: 1 },
    { id: 'secret', title: 'Secret', hidden: true },
  ],
  actions: {
    move: { type: 'AXIS_2D', name: 'Move', groupId: 'move' },
    jump: { type: 'BUTTON', name: 'Jump', groupId: 'move', icon: 'jump' },
    noclip: { type: 'BUTTON', name: 'No clip', groupId: 'secret' },
    peek: { type: 'BUTTON', name: 'Peek', listed: false },
    use: { type: 'BUTTON', name: 'Use', groupId: 'items' },
  },
  bindings: {
    move: [{ device: 'KEYBOARD', up: ['w'], down: ['s'], left: ['a'], right: ['d'] }],
    jump: [{ device: 'KEYBOARD', keys: [' '] }],
  },
};

const vehicle: InputMapDef = {
  id: 'vehicle',
  context: 'VEHICLE',
  groups: [{ id: 'items', title: 'Items', orderNr: 0 }],
  actions: { horn: { type: 'BUTTON', name: 'Horn', groupId: 'items' } },
};

const cheats: InputMapDef = {
  id: 'cheats',
  listed: false,
  actions: { god: { type: 'BUTTON', name: 'God mode' } },
};

const menu: InputMapDef = {
  id: 'menu',
  context: 'MENU',
  actions: { open: { type: 'BUTTON', name: 'Open the menu' } },
};

const allUnlisted: InputMapDef = {
  id: 'allUnlisted',
  actions: { a: { type: 'BUTTON', name: 'A', listed: false } },
};

/** Each scene's data holds its own copy of a map (JSON), so `walk` is copied per scene. */
const createData = (): AppData => ({
  json: {
    scenes: {
      town: { id: 'town', inputMaps: [structuredClone(walk), cheats] },
      road: { id: 'road', inputMaps: [structuredClone(walk), vehicle, allUnlisted] },
      empty: { id: 'empty' },
    },
    appInputMaps: [menu],
  },
  sceneFiles: {},
  tslMaterialFiles: {},
  postFxFiles: {},
});

beforeEach(() => setAppData(createData()));

describe('getInputMapDef', () => {
  it('finds a scene’s map and an app-wide one, and none for an unknown id', () => {
    expect(getInputMapDef('walk')?.name).toBe('Walking');
    expect(getInputMapDef('menu')?.context).toBe('MENU');
    expect(getInputMapDef('nope')).toBeUndefined();
  });

  it('reads the data set last (a new data is indexed again)', () => {
    setAppData({ ...createData(), json: { scenes: {} } });
    expect(getInputMapDef('walk')).toBeUndefined();
    expect(getAppInputMapDefs()).toEqual([]);
  });
});

describe('getInputHelp', () => {
  it('lists a scene’s maps, then the app-wide ones, without what isn’t listed', () => {
    const help = getInputHelp('town');
    // cheats is listed: false
    expect(help.maps.map((map) => map.id)).toEqual(['walk', 'menu']);
    const walkHelp = help.maps[0];
    // noclip's group is hidden, peek isn't listed
    expect(walkHelp.actions.map((action) => action.actionId)).toEqual(['move', 'jump', 'use']);
    expect(walkHelp.actions[1]).toEqual({
      mapId: 'walk',
      actionId: 'jump',
      type: 'BUTTON',
      name: 'Jump',
      description: undefined,
      icon: 'jump',
      groupId: 'move',
      bindings: [{ device: 'KEYBOARD', keys: [' '] }],
    });
    expect(walkHelp.sceneIds).toEqual(['town', 'road']);
    expect(walkHelp.context).toBe('GAMEPLAY');
    expect(help.maps[1].sceneIds).toEqual([]);
  });

  it('merges the groups across maps: another map’s group applies, sorted', () => {
    // use names vehicle's items group, which town doesn't name
    const help = getInputHelp('town');
    expect(help.maps[0].actions[2].groupId).toBe('items');
    expect(help.groups.map((group) => group.id)).toEqual(['items', 'move']);
  });

  it('lists an action naming no defined group with its map', () => {
    setAppData({
      ...createData(),
      json: {
        scenes: {
          solo: {
            id: 'solo',
            inputMaps: [{ ...menu, actions: { x: { type: 'BUTTON', name: 'X', groupId: 'no' } } }],
          },
        },
      },
    });
    const help = getInputHelp('solo');
    expect(help.maps[0].actions[0].groupId).toBeUndefined();
    expect(help.groups).toEqual([]);
  });

  it('lists every scene’s maps once without a scene id, then the app-wide ones', () => {
    const help = getInputHelp();
    // allUnlisted has no listed action
    expect(help.maps.map((map) => map.id)).toEqual(['walk', 'vehicle', 'menu']);
    expect(help.maps[1].sceneIds).toEqual(['road']);
  });

  it('lists only the app-wide maps for a scene without any or not in the data', () => {
    expect(getInputHelp('empty').maps.map((map) => map.id)).toEqual(['menu']);
    expect(getInputHelp('codeOnly').maps.map((map) => map.id)).toEqual(['menu']);
  });

  it('is a new object every call', () => {
    expect(getInputHelp('town')).not.toBe(getInputHelp('town'));
    expect(getInputHelp('town')).toEqual(getInputHelp('town'));
  });
});

describe('the types by id', () => {
  type Defs = {
    walk: { move: { type: 'AXIS_2D' }; jump: { type: 'BUTTON' } };
  };
  type WalkActions = Defs['walk'];

  it('types a declared map by its actions', () => {
    expectTypeOf<ActionMapById<'walk', Defs>>().toEqualTypeOf<ActionMap<WalkActions>>();
    expectTypeOf<InputMapDefById<'walk', Defs>>().toEqualTypeOf<InputMapDefOf<WalkActions>>();
    expectTypeOf<
      InputMapDefById<'walk', Defs>['actions']['jump']['type']
    >().toEqualTypeOf<'BUTTON'>();
    const read = (map: ActionMapById<'walk', Defs>) => {
      map.read('jump');
      // @ts-expect-error: not one of walk's actions
      map.read('fly');
      // @ts-expect-error: a key binding on the AXIS_2D action
      map.setBindings('move', [{ device: 'KEYBOARD', keys: ['w'] }]);
    };
    expect(read).toBeTypeOf('function');
  });

  it('types an undeclared id, or any string, as a map of any actions', () => {
    expectTypeOf<ActionMapById<'other', Defs>>().toEqualTypeOf<ActionMap>();
    expectTypeOf<ActionMapById<string, Defs>>().toEqualTypeOf<ActionMap>();
    expectTypeOf<InputMapDefById<'other', Defs>>().toEqualTypeOf<InputMapDefOf>();
  });

  it('fits the UI kit’s help page: the help as its data, getActionMap as its getMap', () => {
    // The kit imports no kernel code: its types are copies these must keep fitting
    expectTypeOf(getInputHelp).returns.toExtend<InputHelpData<ActionBinding>>();
    const getMap = (
      fn: typeof getActionMap
    ): ((mapId: string) => InputHelpLiveMap<ActionBinding> | undefined) => fn;
    expect(getMap).toBeTypeOf('function');
  });
});
