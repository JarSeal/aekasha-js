// Binding groups (p770 D10): what the debug key lists, the action maps and the device bindings
// share. The first definition of a group id wins; a different one later warns in the debug env.
import { IS_DEBUG_ENV } from '../config/Config';
import { lwarn } from '../../utils/Logger';
import type { InputGroupDef } from './InputSharedTypes';

/** The fields that make two definitions of an id differ */
const GROUP_FIELDS = [
  'title',
  'description',
  'orderNr',
  'icon',
  'collapsed',
  'hidden',
] as const satisfies readonly (keyof InputGroupDef)[];

/**
 * Whether two group definitions are the same (every field equal). The groups' merges'.
 * @internal
 */
export const isSameInputGroup = (a: InputGroupDef, b: InputGroupDef) =>
  a.id === b.id && GROUP_FIELDS.every((field) => a[field] === b[field]);

/**
 * Adds groups to `into` by id: the first definition of an id wins, and a different one later
 * warns in the debug environment, naming `where` it came from (none: no warning). The debug key
 * lists', the action maps' and the shortcuts dialog's.
 * @internal
 */
export const addInputGroups = (
  into: Map<string, InputGroupDef>,
  groups: readonly InputGroupDef[],
  where?: string
) => {
  for (const group of groups) {
    const kept = into.get(group.id);
    if (!kept) {
      into.set(group.id, group);
      continue;
    }
    if (where && IS_DEBUG_ENV && !isSameInputGroup(kept, group)) {
      lwarn(
        `Input group "${group.id}" in ${where} differs from its first definition ` +
          `("${kept.title}"), which is kept.`
      );
    }
  }
  return into;
};

/**
 * The groups in their listing order: by `orderNr` (default 0), then by `title`. A new array.
 * @internal
 */
export const sortInputGroups = <T extends InputGroupDef>(groups: Iterable<T>): T[] =>
  [...groups].sort((a, b) => (a.orderNr ?? 0) - (b.orderNr ?? 0) || a.title.localeCompare(b.title));
