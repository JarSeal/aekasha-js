// The input maps in the gathered data (p771 D2, D4): each scene's (its `inputMaps`, resolved by the
// gather) and the app-wide ones (the data's `appInputMaps`). The definitions ship in every build,
// since the scene load creates the maps from them, so they are the help data too: getInputHelp
// reads them, leaving out what's `listed: false`. No import of the action layer: a help page
// doesn't need it, and the action layer's debug warning reads getInputMapDef.
import type { InputMapAction, InputMapDef } from '../../schemas/InputMapSchema';
import { getAppData, type AppData } from '../scene/AppData';
import type { SceneData } from '../scene/Scene';
import type {
  ActionBinding,
  ActionBindings,
  ActionContext,
  ActionDefs,
  ActionMapId,
  ActionType,
  InputMapDefs,
} from './ActionTypes';
import { addInputGroups, sortInputGroups } from './InputGroups';
import type { InputGroupDef } from './InputSharedTypes';

/**
 * An input map's definition (`*.inputMap.json`, as the gathered data holds it) with its actions'
 * types and bindings typed by `TActions`.
 * @template TActions the map's action types by action id
 */
export type InputMapDefOf<TActions extends ActionDefs = ActionDefs> = Omit<
  InputMapDef,
  'actions' | 'bindings'
> & {
  /** Its actions by id. */
  actions: { readonly [K in keyof TActions]: InputMapAction & { type: TActions[K]['type'] } };
  /** Each action's default bindings by action id. */
  bindings?: ActionBindings<TActions>;
};

/**
 * The input map definition an id names: typed by its actions when `TDefs` (default
 * {@link InputMapDefs}) has the id. What {@link getInputMapDef} returns.
 * @template TId what `getInputMapDef` was given
 * @template TDefs the maps' action types by id
 */
export type InputMapDefById<TId extends string, TDefs = InputMapDefs> = TId extends keyof TDefs
  ? TDefs[TId] extends ActionDefs
    ? InputMapDefOf<TDefs[TId]>
    : InputMapDefOf
  : InputMapDefOf;

/** An action a help view lists ({@link InputHelpMap.actions}). */
export type InputHelpAction = {
  /** Its map's id. */
  mapId: string;
  /** Its id in its map. */
  actionId: string;
  type: ActionType;
  /** Its readable name ("Jump"). */
  name: string;
  description?: string;
  /** A registered icon's name (`registerIcon`, `aekasha/ui`). */
  icon?: string;
  /** The id of its group in {@link InputHelp.groups}. None: it's listed with its map (it names no
   * group, or one no input map defines). */
  groupId?: string;
  /** Its default bindings, as its input map JSON declares them (a player's rebinds are the live
   * map's, `getBindings`). */
  bindings: readonly ActionBinding[];
};

/** A map a help view lists ({@link InputHelp.maps}). */
export type InputHelpMap = {
  id: string;
  /** Its name, a help view's heading. */
  name?: string;
  description?: string;
  /** The context that enables or suspends it. */
  context: ActionContext;
  /** The scenes whose JSON names it. Empty: an app-wide map, active in every scene. */
  sceneIds: readonly string[];
  /** Its listed actions, in its JSON's order (none in a hidden group). */
  actions: InputHelpAction[];
};

/** The controls a help view lists, from the input map JSONs ({@link getInputHelp}). */
export type InputHelp = {
  /** The listed maps that have a listed action: the scenes' (in the data's order), then the
   * app-wide ones. */
  maps: InputHelpMap[];
  /** The groups the listed actions name, each id once (its first definition in the data), sorted
   * by `orderNr`, then `title`. */
  groups: InputGroupDef[];
};

type InputMapIndex = {
  data: AppData;
  /** Every map by id (a map several scenes name is one definition) */
  byId: Map<string, InputMapDef>;
  /** The scenes' maps by scene id, in each scene's order */
  byScene: Map<string, InputMapDef[]>;
  /** The scenes naming each map, by map id */
  sceneIdsByMap: Map<string, string[]>;
  /** The data's `appInputMaps` */
  appWide: InputMapDef[];
  /** Every map's groups, the first definition of an id kept */
  groups: Map<string, InputGroupDef>;
};

let index: InputMapIndex | null = null;

/** The data's input maps, indexed once per data (the boot sets it once). */
const getIndex = (): InputMapIndex => {
  const data = getAppData();
  if (index?.data === data) return index;
  const byId = new Map<string, InputMapDef>();
  const byScene = new Map<string, InputMapDef[]>();
  const sceneIdsByMap = new Map<string, string[]>();
  for (const [sceneId, scene] of Object.entries(data.json.scenes)) {
    const defs = (scene as SceneData).inputMaps;
    if (!defs?.length) continue;
    byScene.set(sceneId, defs);
    for (const def of defs) {
      if (!byId.has(def.id)) byId.set(def.id, def);
      const sceneIds = sceneIdsByMap.get(def.id);
      if (sceneIds) sceneIds.push(sceneId);
      else sceneIdsByMap.set(def.id, [sceneId]);
    }
  }
  const appWide = (data.json.appInputMaps as InputMapDef[] | undefined) ?? [];
  for (const def of appWide) byId.set(def.id, def);
  const groups = new Map<string, InputGroupDef>();
  for (const def of byId.values()) addInputGroups(groups, def.groups ?? []);
  index = { data, byId, byScene, sceneIdsByMap, appWide, groups };
  return index;
};

/**
 * The app-wide input maps: the ones no scene's JSON names, active in every scene.
 * @internal
 */
export const getAppInputMapDefs = (): readonly InputMapDef[] => getIndex().appWide;

/**
 * The input maps a scene's JSON names (`inputMaps`), in its order: the ones its load creates.
 * @internal
 */
export const getSceneInputMapDefs = (sceneId: string): readonly InputMapDef[] =>
  getIndex().byScene.get(sceneId) ?? [];

/**
 * An input map's definition from the gathered data (`*.inputMap.json`), typed by its actions: its
 * names, groups and default bindings. Undefined for an id no input map JSON has, also for a map
 * made only in code.
 * @template TId the id given, which picks the definition's type
 * @example
 * const def = getInputMapDef('player');
 * if (def) console.log(def.name, def.actions.jump.name, def.bindings?.jump);
 */
export const getInputMapDef = <TId extends ActionMapId>(
  id: TId
): InputMapDefById<TId> | undefined => getIndex().byId.get(id) as InputMapDefById<TId> | undefined;

/** A map's listed actions, `null` when the map isn't listed or has none. */
const toHelpMap = (def: InputMapDef, { groups, sceneIdsByMap }: InputMapIndex) => {
  if (def.listed === false) return null;
  const actions: InputHelpAction[] = [];
  for (const [actionId, action] of Object.entries(def.actions)) {
    if (action.listed === false) continue;
    const group = action.groupId === undefined ? undefined : groups.get(action.groupId);
    if (group?.hidden) continue;
    actions.push({
      mapId: def.id,
      actionId,
      type: action.type,
      name: action.name,
      description: action.description,
      icon: action.icon,
      groupId: group?.id,
      bindings: (def.bindings?.[actionId] ?? []) as readonly ActionBinding[],
    });
  }
  if (!actions.length) return null;
  const map: InputHelpMap = {
    id: def.id,
    name: def.name,
    description: def.description,
    context: def.context ?? 'GAMEPLAY',
    sceneIds: sceneIdsByMap.get(def.id) ?? [],
    actions,
  };
  return map;
};

/**
 * The controls a help view lists, from the input map JSONs: one scene's (the maps its JSON names,
 * then the app-wide ones, which are active in it too), or with no `sceneId` the whole app's, each
 * map with the scenes it belongs to. A map, an action or a group that's `listed: false` (a
 * group: `hidden`) is left out; a map made only in code isn't in it. A new object every call.
 * @example
 * const help = getInputHelp('myScene');
 * for (const map of help.maps) {
 *   console.log(map.name ?? map.id, map.actions.map((action) => action.name));
 * }
 */
export const getInputHelp = (sceneId?: string): InputHelp => {
  const idx = getIndex();
  // By id: each scene's data holds its own copy of a map several scenes name
  const defs = new Map<string, InputMapDef>();
  const sceneDefs =
    sceneId === undefined ? [...idx.byScene.values()].flat() : idx.byScene.get(sceneId) ?? [];
  for (const def of [...sceneDefs, ...idx.appWide]) if (!defs.has(def.id)) defs.set(def.id, def);
  const maps: InputHelpMap[] = [];
  const groups = new Map<string, InputGroupDef>();
  for (const def of defs.values()) {
    const map = toHelpMap(def, idx);
    if (!map) continue;
    maps.push(map);
    for (const { groupId } of map.actions) {
      const group = groupId === undefined ? undefined : idx.groups.get(groupId);
      if (group) groups.set(group.id, group);
    }
  }
  return { maps, groups: sortInputGroups(groups.values()) };
};
