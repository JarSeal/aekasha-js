// A player's rebinds as the difference from a map's defaults (p771 D6): each rebound action's
// whole list, so a new default in an app update reaches the players who didn't rebind that action.
// Plain data the app persists (localStorage, a save game); no import of the action layer: they
// work on any map's handle.
import { IS_DEBUG_ENV } from '../config/Config';
import { lwarn } from '../../utils/Logger';
import type { ActionBinding, ActionBindings, ActionDefs, ActionMap } from './ActionTypes';

/**
 * A map's rebound actions, each with its whole list of bindings: what differs from the map's
 * defaults (`getDefaultBindings`, an input map JSON's). Plain data (JSON as it is).
 * @template TActions the map's action definitions, which type the ids and bindings
 */
export type BindingOverrides<TActions extends ActionDefs = ActionDefs> = ActionBindings<TActions>;

/** Whether two plain data values are equal: objects by their keys (one set to undefined is a
 * missing one), arrays by their items in order */
const isSameData = (a: unknown, b: unknown): boolean => {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((item, i) => isSameData(item, b[i]))
    );
  }
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  const objA = a as Record<string, unknown>;
  const objB = b as Record<string, unknown>;
  const keysA = Object.keys(objA).filter((key) => objA[key] !== undefined);
  const keysB = Object.keys(objB).filter((key) => objB[key] !== undefined);
  return keysA.length === keysB.length && keysA.every((key) => isSameData(objA[key], objB[key]));
};

/**
 * A map's rebinds: each action whose bindings differ from its defaults (`map.getDefaultBindings`),
 * with its whole list. A new object every call, to persist as it is.
 * @template TActions the map's action definitions
 * @example
 * const map = getActionMap('player');
 * if (map) localStorage.setItem('bindings.player', JSON.stringify(getBindingOverrides(map)));
 */
export const getBindingOverrides = <TActions extends ActionDefs>(
  map: ActionMap<TActions>
): BindingOverrides<TActions> => {
  const anyMap = map as ActionMap;
  const overrides: { [actionId: string]: readonly ActionBinding[] } = {};
  for (const actionId of Object.keys(anyMap.actions)) {
    const bindings = anyMap.getBindings(actionId);
    if (!isSameData(bindings, anyMap.getDefaultBindings(actionId))) {
      overrides[actionId] = [...bindings];
    }
  }
  return overrides as BindingOverrides<TActions>;
};

/**
 * Sets a map's bindings to its defaults with the overrides over them: an action in `overrides`
 * gets its list, every other action its defaults back. Only an action whose bindings change is
 * set (a held binding it keeps stays down). Checked as it's applied, since it's usually read
 * from storage: an action the map doesn't have (renamed in an app update) and a list that isn't
 * an array are skipped (a warning in the debug environment), and a binding of the wrong kind is
 * left out by `setBindings`, with its warning. Null or undefined: the defaults.
 * @template TActions the map's action definitions
 * @remarks A scene's maps are made anew by every load of the scene, with their defaults: apply a
 * player's overrides in the scene code, which runs after the maps exist. An app-wide map is made
 * once, at the boot.
 * @example
 * const map = getActionMap('player');
 * const saved = localStorage.getItem('bindings.player');
 * if (map && saved) applyBindingOverrides(map, JSON.parse(saved) as BindingOverrides);
 */
export const applyBindingOverrides = <TActions extends ActionDefs>(
  map: ActionMap<TActions>,
  overrides: Readonly<BindingOverrides<TActions>> | null | undefined
) => {
  const anyMap = map as ActionMap;
  let given: { readonly [actionId: string]: unknown } = {};
  if (overrides && typeof overrides === 'object' && !Array.isArray(overrides)) {
    given = overrides;
  } else if (overrides != null && IS_DEBUG_ENV) {
    lwarn(`applyBindingOverrides: the overrides of the action map "${map.id}" aren't an object.`);
  }
  if (IS_DEBUG_ENV) {
    for (const actionId of Object.keys(given)) {
      if (!Object.prototype.hasOwnProperty.call(anyMap.actions, actionId)) {
        lwarn(
          `applyBindingOverrides: the action map "${map.id}" has no action "${actionId}" (skipped).`
        );
      } else if (given[actionId] !== undefined && !Array.isArray(given[actionId])) {
        lwarn(
          `applyBindingOverrides: the bindings of "${actionId}" (the action map "${map.id}") aren't a list (its defaults kept).`
        );
      }
    }
  }
  for (const actionId of Object.keys(anyMap.actions)) {
    const override = Object.prototype.hasOwnProperty.call(given, actionId)
      ? given[actionId]
      : undefined;
    const next = Array.isArray(override)
      ? (override as readonly ActionBinding[])
      : anyMap.getDefaultBindings(actionId);
    if (!isSameData(anyMap.getBindings(actionId), next)) anyMap.setBindings(actionId, next);
  }
};
