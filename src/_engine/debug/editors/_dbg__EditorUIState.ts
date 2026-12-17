// p383 Phase 1; lifted from the material editor's store (p084 DD4)
/**
 * Reading an editor's UI state back from LocalStorage: the values every editor saves (its
 * selector's and its drawer's), each checked, so a hand-edited or older one is left out and its
 * default applies.
 */
import { lsGetItem } from '../../utils/LocalAndSessionStorage';
import type { EditorDrawerState } from './_dbg__EditorDrawer';
import type { EditorSelectorState } from './_dbg__EditorSelector';

export const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export const pickBoolean = (value: unknown) => (typeof value === 'boolean' ? value : undefined);
export const pickString = (value: unknown) => (typeof value === 'string' ? value : undefined);
export const pickNumber = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;

/** Drops the undefined values, so a state's own defaults apply to them. */
const withoutUndefined = <T extends Record<string, unknown>>(obj: T) =>
  Object.fromEntries(Object.entries(obj).filter(([, value]) => value !== undefined)) as Partial<T>;

/** An object from LocalStorage, or an empty one (a missing or broken value). */
export const readLSObject = (key: string): Record<string, unknown> => {
  try {
    const value: unknown = lsGetItem(key, {});
    return isPlainObject(value) ? value : {};
  } catch {
    return {};
  }
};

/** An editor selector's saved state. */
export const parseEditorSelectorState = (value: unknown): Partial<EditorSelectorState> => {
  const saved = isPlainObject(value) ? value : {};
  return withoutUndefined({
    isOpen: pickBoolean(saved.isOpen),
    filterText: pickString(saved.filterText),
    scrollTop: pickNumber(saved.scrollTop),
    height: pickNumber(saved.height),
  });
};

/** An editor drawer's saved state. */
export const parseEditorDrawerState = (value: unknown): Partial<EditorDrawerState> => {
  const saved = isPlainObject(value) ? value : {};
  const scrollPos: Record<string, number> = {};
  if (isPlainObject(saved.scrollPos)) {
    for (const [tabId, top] of Object.entries(saved.scrollPos)) {
      const pos = pickNumber(top);
      if (pos !== undefined) scrollPos[tabId] = pos;
    }
  }
  return withoutUndefined({
    isOpen: pickBoolean(saved.isOpen),
    currentTabId: pickString(saved.currentTabId),
    scrollPos,
    width: pickNumber(saved.width),
  });
};
