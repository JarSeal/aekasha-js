// The entity window sections' host (p384 G20): builds the sections a window shows for its entity
// (its own, then the registry's that apply) as folders of its property grid, and keeps them
// current: `update` runs the sections' updates and says when the window should build them again
// (a section came or went, one asked). The window owns the grid: it rebuilds, refreshes and
// freezes, the host follows.
import type { ECSWorld } from '../kernel/ecs/ECS';
import type { PropertyGridItem } from '../ui/forms/PropertyGridItems';
import { lerror } from '../utils/Logger';
import { getNoteItem } from './_dbg__DebugWindowGrid';
import {
  _getEntityWindowSections,
  _getEntityWindowSectionsVersion,
  type EntityWindowSection,
  type EntityWindowSectionContext,
  type EntityWindowSectionHandle,
} from './EntityWindowSections';

/** What {@link createEntityWindowSections} builds a window's sections for. */
export type EntityWindowSectionsProps = {
  /** The entity's world: none (or no `entityId`), only the window's own sections. */
  world: ECSWorld | undefined;
  entityId: number | undefined;
  windowId: string;
  /** The window's own sections, first and always (their `appliesTo` isn't asked). */
  own?: readonly EntityWindowSection[];
  /** Whether the window is frozen as it builds them. */
  isFrozen?: boolean;
};

/** A window's sections as built. */
export type EntityWindowSectionsHost = {
  /** A folder per section (its id the section's), in order: the window adds them to its grid. */
  items: PropertyGridItem[];
  /** Before the window's refresh: true when the sections should be built again (a registered one
   * came, went or changed whether it applies; one asked); else the sections' updates, unless
   * frozen. */
  update: () => boolean;
  /** The window frozen or unfrozen. */
  setFrozen: (isFrozen: boolean) => void;
  /** Disposes of the sections (their listeners): the window's grid removed or rebuilt. */
  dispose: () => void;
};

type BuiltSection = { section: EntityWindowSection; handle: EntityWindowSectionHandle | null };

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Whether a registered section applies, a throw counted as no (logged once per section) */
const appliesSafely = (
  section: EntityWindowSection,
  world: ECSWorld,
  entityId: number,
  failed: Set<string>
) => {
  try {
    return section.appliesTo(world, entityId);
  } catch (error) {
    if (!failed.has(section.id)) {
      failed.add(section.id);
      lerror(`[EntityWindowSections] Section '${section.id}' appliesTo failed:`, error);
    }
    return false;
  }
};

/**
 * Builds a window's sections: its own, then every registered one that applies to its entity, each
 * a folder of its items (one whose `build` throws: its error as the folder's note, logged).
 * @internal
 */
export const createEntityWindowSections = (
  props: EntityWindowSectionsProps
): EntityWindowSectionsHost => {
  const { world, entityId, windowId } = props;
  const hasEntity = world !== undefined && entityId !== undefined;
  let isFrozen = props.isFrozen ?? false;
  let isDisposed = false;
  let rebuildRequested = false;
  const failed = new Set<string>();
  const built: BuiltSection[] = [];
  /** The registered sections that applied at the build, in order */
  const applied: EntityWindowSection[] = [];
  const version = _getEntityWindowSectionsVersion();

  // Without an entity only the window's own sections are built, and they don't read these two
  const ctx: EntityWindowSectionContext = {
    world: world as ECSWorld,
    entityId: entityId ?? -1,
    windowId,
    isFrozen: () => isFrozen,
    requestRebuild: () => {
      rebuildRequested = true;
    },
  };

  const items: PropertyGridItem[] = [];
  const add = (section: EntityWindowSection) => {
    let handle: EntityWindowSectionHandle | null = null;
    try {
      handle = section.build(ctx);
    } catch (error) {
      lerror(`[EntityWindowSections] Section '${section.id}' failed to build:`, error);
      items.push({
        type: 'folder',
        id: section.id,
        title: section.title,
        items: [getNoteItem(`This section failed to build: ${messageOf(error)}`)],
      });
      built.push({ section, handle: null });
      return;
    }
    built.push({ section, handle });
    items.push({
      type: 'folder',
      id: section.id,
      title: handle.title ?? section.title,
      items: handle.items,
    });
  };

  for (const section of props.own ?? []) add(section);
  if (hasEntity) {
    const sections = _getEntityWindowSections();
    for (let i = 0; i < sections.length; i++) {
      if (!appliesSafely(sections[i], ctx.world, ctx.entityId, failed)) continue;
      applied.push(sections[i]);
      add(sections[i]);
    }
  }

  /** Whether the registered sections that apply now are the built ones (no allocation) */
  const isAppliedCurrent = () => {
    if (!hasEntity) return true;
    const sections = _getEntityWindowSections();
    let count = 0;
    for (let i = 0; i < sections.length; i++) {
      if (!appliesSafely(sections[i], ctx.world, ctx.entityId, failed)) continue;
      if (applied[count] !== sections[i]) return false;
      count++;
    }
    return count === applied.length;
  };

  const update = () => {
    if (isDisposed) return false;
    if (rebuildRequested) return true;
    if (hasEntity && version !== _getEntityWindowSectionsVersion()) return true;
    if (!isAppliedCurrent()) return true;
    for (let i = 0; i < built.length; i++) {
      const handle = built[i].handle;
      if (handle?.needsRebuild?.()) return true;
    }
    if (isFrozen) return false;
    for (let i = 0; i < built.length; i++) {
      const { section, handle } = built[i];
      if (!handle?.update) continue;
      try {
        handle.update();
      } catch (error) {
        if (failed.has(section.id)) continue;
        failed.add(section.id);
        lerror(`[EntityWindowSections] Section '${section.id}' update failed:`, error);
      }
    }
    return false;
  };

  const setFrozen = (next: boolean) => {
    if (isFrozen === next || isDisposed) return;
    isFrozen = next;
    for (const { handle } of built) handle?.onFreezeChange?.(next);
  };

  const dispose = () => {
    if (isDisposed) return;
    isDisposed = true;
    for (const { section, handle } of built) {
      try {
        handle?.dispose?.();
      } catch (error) {
        lerror(`[EntityWindowSections] Section '${section.id}' dispose failed:`, error);
      }
    }
  };

  return { items, update, setFrozen, dispose };
};
