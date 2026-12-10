import type { ECSWorld } from '../kernel/ecs/ECS';
import type { PropertyGridItem } from '../ui/forms/PropertyGridItems';

// p384 G20 (p380 D9)
/**
 * Entity window sections: a feature (or an app) adds a folder of its own to the debugger's windows
 * that show an entity, eg. animation's Animation section in a character's state window. The
 * registry is kept here, not in the host's module (`_dbg__EntityWindowSections.ts`), so a section
 * registered before a window opens counts, and a window open already shows it at its next update.
 */

/** What a section's {@link EntityWindowSection.build} gets: the window's entity and its state. */
export type EntityWindowSectionContext = {
  /** The entity's ECS world. */
  world: ECSWorld;
  /** The entity the window shows. */
  entityId: number;
  /** The window's id (a draggable window's): what a section's own window can be keyed by. */
  windowId: string;
  /** Whether the window is frozen: its rows show the freeze's moment, and `update` isn't called. */
  isFrozen: () => boolean;
  /** Builds the window's sections again at its next update (the section's items changed). */
  requestRebuild: () => void;
};

/** A section as built for one window: its items and what keeps them current. */
export type EntityWindowSectionHandle = {
  /** The section folder's items (the kit's property grid items): read-only rows are monitors
   * read on the window's refresh (`interval: 'refresh'`). */
  items: PropertyGridItem[];
  /** The folder's title when it isn't the section's (a count in it). */
  title?: string;
  /** Called before each refresh of the window while it isn't frozen: reads the live data into
   * what the rows show, so a frozen window keeps the last read. No allocation: it runs at the
   * window's interval, every frame by default. */
  update?: () => void;
  /** Checked at each of the window's updates, frozen or not: true builds the sections again (a
   * value its rows were made for came or went). */
  needsRebuild?: () => boolean;
  /** The window frozen or unfrozen: a section whose rows read live objects copies them here. */
  onFreezeChange?: (isFrozen: boolean) => void;
  /** The section's rows removed (the window closed or rebuilt): its listeners' removers. */
  dispose?: () => void;
};

/** A section of the windows that show an entity: registered once, built for each window. */
export type EntityWindowSection = {
  /** Unique (prefix it with the feature or the app: `myGame.inventory`); registering the same id
   * again replaces the section. Its folder's id: the window saves its open state by it. */
  id: string;
  /** Its folder's title. */
  title: string;
  /** The order of the sections, ascending (default 0; equal ones in registration order). A
   * window's own sections come first. */
  order?: number;
  /** Whether the window shows it for this entity, eg. the entity has the feature's component.
   * Checked at each update: a change builds the window's sections again. */
  appliesTo: (world: ECSWorld, entityId: number) => boolean;
  /** Builds its folder's items for a window. */
  build: (ctx: EntityWindowSectionContext) => EntityWindowSectionHandle;
};

const sections: EntityWindowSection[] = [];
/** Bumped by each change of the registry: an open window compares it at its update */
let version = 0;

/**
 * Registers a section of the debugger's entity windows (the Character state window, the
 * animated instance window), or replaces the one with its id. A no-op in a production build.
 * Returns its remover.
 * @example
 * ```ts
 * import { ComponentType } from 'aekasha';
 * import { registerEntityWindowSection } from 'aekasha/debug';
 *
 * registerEntityWindowSection({
 *   id: 'myGame.debugName',
 *   title: 'Debug name',
 *   appliesTo: (world, entityId) => world.hasComponent(entityId, ComponentType.DEBUG_DATA),
 *   build: ({ world, entityId }) => {
 *     // What the rows show: read at the window's update, kept while it's frozen
 *     const shown = { name: '' };
 *     return {
 *       items: [
 *         {
 *           kind: 'monitor',
 *           label: 'Name',
 *           interval: 'refresh',
 *           get: () => shown.name,
 *         },
 *       ],
 *       update: () => {
 *         shown.name = world.getComponent(entityId, ComponentType.DEBUG_DATA)?.name ?? '';
 *       },
 *     };
 *   },
 * });
 * ```
 */
export const registerEntityWindowSection = (section: EntityWindowSection): (() => void) => {
  // Folds the list out of a production build
  if (!__AEK_DEBUG__) return () => undefined;
  const index = sections.findIndex((s) => s.id === section.id);
  if (index !== -1) sections.splice(index, 1);
  sections.push(section);
  // Stable: equal orders keep their registration order
  sections.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  version++;
  return () => {
    const at = sections.indexOf(section);
    if (at === -1) return;
    sections.splice(at, 1);
    version++;
  };
};

/**
 * The registered sections in their order (the list itself: no copy, read at every update).
 * @internal
 */
export const _getEntityWindowSections = (): readonly EntityWindowSection[] => sections;

/**
 * The registry's version: changed by each registration and removal.
 * @internal
 */
export const _getEntityWindowSectionsVersion = () => version;
