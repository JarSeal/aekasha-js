// The help view over the gathered input maps (p771 D6): the controls page's rows and sections from
// the engine's `getInputHelp` (on `aekasha`), which the app passes in, since the kit imports no
// kernel code: the types here are the kit's copies, which the engine's `InputHelp` and action
// maps fit. A section per group, then one per map for its actions in no group.
import { getSvgIcon } from '../../core/icons/SvgIcon';
import { createControlsPage } from './ControlsPage';
import type {
  ControlsAction,
  ControlsActionType,
  ControlsBinding,
  ControlsPage,
  ControlsPageProps,
  ControlsRebind,
  ControlsSection,
} from './ControlsPageTypes';

/**
 * An action of {@link InputHelpData}: the engine's `InputHelpAction`.
 * @template B the bindings' type (the action map's `ActionBinding`)
 */
export type InputHelpDataAction<B extends ControlsBinding = ControlsBinding> = {
  /** Its map's id. */
  mapId: string;
  /** Its id in its map. */
  actionId: string;
  type: ControlsActionType;
  /** Its name in the row. */
  name: string;
  description?: string;
  /** A registered icon's name (`registerIcon`). */
  icon?: string;
  /** Its group's id in {@link InputHelpData.groups} (none: listed in its map's section). */
  groupId?: string;
  /** Its default bindings. */
  bindings: readonly B[];
};

/**
 * A map of {@link InputHelpData}: the engine's `InputHelpMap`.
 * @template B the bindings' type (the action map's `ActionBinding`)
 */
export type InputHelpDataMap<B extends ControlsBinding = ControlsBinding> = {
  id: string;
  /** Its section's heading for its actions in no group (default its id). */
  name?: string;
  description?: string;
  /** The context that enables it: the actions whose inputs may collide are one context's. */
  context: string;
  actions: readonly InputHelpDataAction<B>[];
};

/** A group of {@link InputHelpData}: the engine's `InputGroupDef`. */
export type InputHelpDataGroup = {
  id: string;
  /** Its section's heading. */
  title: string;
  description?: string;
};

/**
 * The controls a help page lists: what the engine's `getInputHelp(sceneId?)` returns.
 * @template B the bindings' type (the action map's `ActionBinding`)
 */
export type InputHelpData<B extends ControlsBinding = ControlsBinding> = {
  /** The maps, in order. */
  maps: readonly InputHelpDataMap<B>[];
  /** The groups, in their sections' order. */
  groups: readonly InputHelpDataGroup[];
};

/**
 * A live map a help page rebinds: what the engine's `getActionMap(id)` returns.
 * @template B the bindings' type (the action map's `ActionBinding`)
 */
export type InputHelpLiveMap<B extends ControlsBinding = ControlsBinding> = {
  getBindings(actionId: string): readonly B[];
  setBindings(actionId: string, bindings: readonly B[]): void;
};

/**
 * A rebinding {@link InputHelpPageProps.onRebind} reports, after the map took it.
 * @template B the bindings' type (the action map's `ActionBinding`)
 */
export type InputHelpRebind<B extends ControlsBinding = ControlsBinding> = ControlsRebind<B> & {
  /** The map rebound. */
  mapId: string;
  /** Its action rebound (`action` is the row's id, `<mapId>/<actionId>`). */
  actionId: string;
};

/**
 * What {@link createInputHelpPage} shows: the controls page's props but its rows, sections and
 * `onRebind`.
 * @template B the bindings' type (the action map's `ActionBinding`)
 */
export type InputHelpPageProps<B extends ControlsBinding = ControlsBinding> = Omit<
  ControlsPageProps<B>,
  'actions' | 'sections' | 'onRebind' | 'showReset'
> & {
  /** The controls to list: `getInputHelp(sceneId)` or `getInputHelp()` (the whole app). */
  help: InputHelpData<B>;
  /** The live map of an id (`getActionMap`): its actions show its bindings and are rebound
   * through it. None, or a map that isn't there (another scene's): its defaults, not rebindable. */
  getMap?: (mapId: string) => InputHelpLiveMap<B> | undefined;
  /** A rebinding the map took (a capture, a swap's other side, a reset): the app persists the
   * map's rebinds (`getBindingOverrides(map)`). */
  onRebind?: (change: InputHelpRebind<B>) => void;
  /** Shows "Reset to defaults" under the table (default: while an action is rebindable). */
  showReset?: boolean;
  /** The actions whose inputs may collide, by their map (default its context: a menu map's apart
   * from gameplay's). `() => 'all'` for maps that are on together. */
  conflictGroup?: (map: InputHelpDataMap<B>) => string;
};

/**
 * A help page {@link createInputHelpPage} made: the controls page's handle with the help in place
 * of its rows.
 * @template B the bindings' type (the action map's `ActionBinding`)
 */
export type InputHelpPage<B extends ControlsBinding = ControlsBinding> = Omit<
  ControlsPage<B>,
  'setActions' | 'setBindings' | 'getBindings'
> & {
  /** Lists other controls (another scene's help). */
  setHelp: (help: InputHelpData<B>) => void;
  /** Reads the maps again: their bindings, and which are there (after a scene load or an
   * `applyBindingOverrides`). */
  refresh: () => void;
  /** An action's bindings as the page shows them (null: not listed). */
  getBindings: (mapId: string, actionId: string) => readonly B[] | null;
};

const getRowId = (mapId: string, actionId: string) => `${mapId}/${actionId}`;

/** An action's section: its group's, else (in none, or one the help doesn't list) its map's */
const getSectionId = <B extends ControlsBinding>(
  help: InputHelpData<B>,
  action: InputHelpDataAction<B>
) =>
  action.groupId !== undefined && help.groups.some((group) => group.id === action.groupId)
    ? `group:${action.groupId}`
    : `map:${action.mapId}`;

/** A section per group, then one per map with actions in no group */
const getSections = <B extends ControlsBinding>(help: InputHelpData<B>): ControlsSection[] => [
  ...help.groups.map(({ id, title, description }) => ({ id: `group:${id}`, title, description })),
  ...help.maps
    .filter((map) => map.actions.some((action) => getSectionId(help, action) === `map:${map.id}`))
    .map((map) => ({
      id: `map:${map.id}`,
      title: map.name ?? map.id,
      description: map.description,
    })),
];

// p771 D6
/**
 * Creates a help page: the controls the input map JSONs declare (the engine's `getInputHelp`), a
 * section per group and one per map for its actions in no group, on {@link createControlsPage}.
 * With `getMap` the actions of the maps that are there show their live bindings and are rebound
 * through them ("Reset to defaults" puts the JSON's back), each rebinding reported for the app to
 * persist; without it, a read-only help page of the defaults.
 * - Parts, keys, assistive tech and motion: the controls page's. An action's icon is
 *   `getSvgIcon(icon)`, and the actions whose inputs may collide are its map's context's (or
 *   `conflictGroup`'s).
 * @example
 * ```ts
 * import { getActionMap, getBindingOverrides, getInputHelp } from 'aekasha';
 * import { createInputHelpPage } from 'aekasha/ui';
 *
 * // The scene's maps and the app-wide ones, rebound through the live maps; a map's rebinds kept
 * // as its differences from the JSON's defaults
 * const page = createInputHelpPage({
 *   help: getInputHelp('myScene'),
 *   getMap: getActionMap,
 *   onRebind: ({ mapId }) => {
 *     const map = getActionMap(mapId);
 *     if (!map) return;
 *     localStorage.setItem(`bindings.${mapId}`, JSON.stringify(getBindingOverrides(map)));
 *   },
 * });
 * // A read-only help page of every scene's controls
 * const help = createInputHelpPage({ help: getInputHelp(), label: 'All controls' });
 * ```
 */
export const createInputHelpPage = <B extends ControlsBinding = ControlsBinding>(
  props: InputHelpPageProps<B>
): InputHelpPage<B> => {
  const { help: initialHelp, getMap, onRebind, conflictGroup, ...pageProps } = props;
  let help = initialHelp;
  /** Each row's map and action, by row id */
  let rowTargets = new Map<string, InputHelpDataAction<B>>();
  /** The maps there at the last build, by id */
  let liveMapIds = new Set<string>();

  const getActions = () => {
    rowTargets = new Map();
    liveMapIds = new Set();
    const actions: ControlsAction<B>[] = [];
    for (const map of help.maps) {
      const live = getMap?.(map.id);
      if (live) liveMapIds.add(map.id);
      for (const action of map.actions) {
        const id = getRowId(map.id, action.actionId);
        rowTargets.set(id, action);
        actions.push({
          id,
          name: action.name,
          description: action.description,
          icon: action.icon === undefined ? undefined : getSvgIcon(action.icon),
          type: action.type,
          bindings: live?.getBindings(action.actionId) ?? action.bindings,
          defaults: action.bindings,
          group: conflictGroup?.(map) ?? map.context,
          section: getSectionId(help, action),
          rebindable: Boolean(live),
        });
      }
    }
    return actions;
  };

  const actions = getActions();
  const page = createControlsPage<B>({
    ...pageProps,
    actions,
    sections: getSections(help),
    showReset: props.showReset ?? actions.some((action) => action.rebindable),
    onRebind: (change) => {
      const target = rowTargets.get(change.action);
      if (!target) return;
      // Found again: a scene's next load makes its maps anew
      const map = getMap?.(target.mapId);
      if (!map) return;
      map.setBindings(target.actionId, change.bindings);
      onRebind?.({ ...change, mapId: target.mapId, actionId: target.actionId });
    },
  });

  const setHelp = (next: InputHelpData<B>) => {
    help = next;
    page.setActions(getActions(), getSections(help));
  };

  return {
    cmp: page.cmp,
    reset: page.reset,
    isCapturing: page.isCapturing,
    cancelCapture: page.cancelCapture,
    setFamily: page.setFamily,
    setHelp,
    refresh: () => {
      // Another map there or gone: its rows' rebindability changed
      if (help.maps.some((map) => liveMapIds.has(map.id) !== Boolean(getMap?.(map.id)))) {
        setHelp(help);
        return;
      }
      for (const [id, action] of rowTargets) {
        const map = getMap?.(action.mapId);
        if (map) page.setBindings(id, map.getBindings(action.actionId));
      }
    },
    getBindings: (mapId, actionId) => page.getBindings(getRowId(mapId, actionId)),
  };
};
