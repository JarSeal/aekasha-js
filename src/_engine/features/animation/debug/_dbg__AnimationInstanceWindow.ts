// The animated instance window (p384 G22): a prop's (any animated instance's) debug window, the
// entity's info rows and the entity window sections that apply to it (the Animation section among
// them; the registry is `debug/EntityWindowSections.ts`), refreshed by a scene looper at its
// interval, with a freeze. One per entity, closed on a scene change (entity ids don't outlive a
// scene). Opened by the Animation tab's row and the profiler's heaviest objects through the
// profiler's entity window openers, after a character's state window.
import { createEntityWindowSections } from '../../../debug/_dbg__EntityWindowSections';
import type { EntityWindowSectionsHost } from '../../../debug/_dbg__EntityWindowSections';
import {
  createDebugWindowGrid,
  getEntityInfoItems,
  type DebugWindowGrid,
} from '../../../debug/_dbg__DebugWindowGrid';
import { registerEntityWindowOpener } from '../../../debug/Profiler';
import { getECSWorld, type ECSWorld } from '../../../kernel/ecs/ECS';
import { ComponentType } from '../../../kernel/ecs/ECSCoreComponents';
import {
  createSceneMainLooper,
  deleteSceneMainLooper,
  getCurrentSceneId,
} from '../../../kernel/scene/Scene';
import { createBadge } from '../../../ui/components/Badge';
import { createButton } from '../../../ui/components/Button';
import { createEmptyState } from '../../../ui/components/EmptyState';
import { CMP } from '../../../ui/core/CMP';
import type { CMPHandle } from '../../../ui/core/CMPTypes';
import { getSvgIcon } from '../../../ui/core/icons/SvgIcon';
import type { PropertyGridItem } from '../../../ui/forms/PropertyGridItems';
import {
  getDraggableWindow,
  getKindWindowId,
  registerDraggableWindowKind,
  toggleDraggableWindow,
} from '../../../ui/overlays/windows/DraggableWindow';
import { lsGetItem, lsSetItem } from '../../../utils/LocalAndSessionStorage';
import styles from './AnimationSection.module.scss';

/**
 * The windows' kind.
 * @internal
 */
export const ANIMATION_INSTANCE_WIN_KIND = 'animationInstanceWindow';
const LS_KEY = 'AEK_animInstWin';
const NOT_FOUND_TITLE = 'Animated instance not found (deleted?)';

/** Per viewer, shared by every instance window. */
type InstanceWindowSettings = {
  /** The update's interval, 0 every rendered frame */
  intervalMs: number;
  /** Each folder's open state, by its id */
  foldersOpen: Record<string, boolean>;
};

const loadSettings = (): InstanceWindowSettings => {
  let saved: Partial<InstanceWindowSettings> | null = null;
  try {
    saved = lsGetItem(LS_KEY, {}) as Partial<InstanceWindowSettings> | null;
  } catch {
    saved = null;
  }
  const interval = Number(saved?.intervalMs);
  return {
    intervalMs: Number.isFinite(interval) && interval > 0 ? interval : 0,
    foldersOpen: { ...(saved?.foldersOpen ?? {}) },
  };
};

type InstanceWindow = {
  entityId: number;
  winId: string;
  world: ECSWorld;
  sceneId: string | null;
  root: CMPHandle;
  settings: InstanceWindowSettings;
  grid: DebugWindowGrid | null;
  sections: EntityWindowSectionsHost | null;
  isFrozen: boolean;
  isDisposed: boolean;
  looperIndex: number;
  lastUpdate: number;
};

const hasInstance = (world: ECSWorld, entityId: number) =>
  world.isAlive(entityId) && world.hasComponent(entityId, ComponentType.ANIMATION);

/** The instance's name: its debug name, its fixed app id, else its import's id */
const getInstanceName = (world: ECSWorld, entityId: number) => {
  const name = world.getComponent(entityId, ComponentType.DEBUG_DATA)?.name;
  if (name) return name;
  const appId = world.getComponent(entityId, ComponentType.APP_ID);
  if (appId?.isFixed) return appId.id;
  return world.getComponent(entityId, ComponentType.ANIMATION)?.importId ?? `[${entityId}]`;
};

const getInfoItems = (world: ECSWorld, entityId: number): PropertyGridItem[] => {
  const data = world.getComponent(entityId, ComponentType.ANIMATION)!;
  const nodes = data.rig.names.length;
  return getEntityInfoItems({
    entityId,
    appId: world.getComponent(entityId, ComponentType.APP_ID)?.id,
    type: data.isSimulated
      ? 'Animated instance (simulated: kinematic bodies)'
      : 'Animated instance',
    name: world.getComponent(entityId, ComponentType.DEBUG_DATA)?.name,
    description: `${data.importId} · ${data.bones.length ? `${nodes} bones` : `${nodes} nodes`}`,
  });
};

/** Builds (or builds again) the sections' grid under the header */
const buildSections = (win: InstanceWindow) => {
  win.grid?.cmp.remove();
  const sections = createEntityWindowSections({
    world: win.world,
    entityId: win.entityId,
    windowId: win.winId,
    isFrozen: win.isFrozen,
  });
  win.sections = sections;
  win.grid = createDebugWindowGrid({
    items: [...sections.items, ...getInfoItems(win.world, win.entityId)],
    folderExpanded: win.settings.foldersOpen,
    onFolderExpandedChange: (id, expanded) => {
      win.settings.foldersOpen[id] = expanded;
      lsSetItem(LS_KEY, win.settings);
    },
    onRemove: () => {
      sections.dispose();
      if (win.sections === sections) win.sections = null;
    },
  });
  win.root.add(win.grid.cmp);
};

const disposeWindow = (win: InstanceWindow) => {
  if (win.isDisposed && win.looperIndex < 0) return;
  win.isDisposed = true;
  if (win.looperIndex > -1) {
    deleteSceneMainLooper(win.looperIndex, win.sceneId || undefined, true);
    win.looperIndex = -1;
  }
  win.sections?.dispose();
  win.sections = null;
};

const showNotFound = (win: InstanceWindow) => {
  win.grid?.cmp.remove();
  win.grid = null;
  win.root.add(createEmptyState({ title: NOT_FOUND_TITLE }).cmp);
  win.isDisposed = true;
  // Deferred: the late loopers array isn't replaced while it's being iterated
  queueMicrotask(() => disposeWindow(win));
};

/** Runs on every rendered frame, also while the app is paused (a scene main late looper) */
const createLooper = (win: InstanceWindow) => () => {
  if (win.isDisposed) return;
  if (!win.root.elem.isConnected) {
    win.isDisposed = true;
    queueMicrotask(() => disposeWindow(win));
    return;
  }
  if (win.isFrozen || getDraggableWindow(win.winId)?.isCollapsed) return;
  const now = performance.now();
  if (win.settings.intervalMs > 0 && now - win.lastUpdate < win.settings.intervalMs) return;
  win.lastUpdate = now;
  if (!hasInstance(win.world, win.entityId)) {
    showNotFound(win);
    return;
  }
  if (win.sections?.update()) {
    buildSections(win);
    return;
  }
  win.grid?.grid.refresh();
};

/** The header: the freeze with its badge, and the update interval */
const getHeaderItems = (win: InstanceWindow): PropertyGridItem[] => [
  {
    type: 'custom',
    build: (container) => {
      const row = container.add({ class: styles.toolbar });
      const frozenBadge = createBadge({ label: 'Frozen', tone: 'warning' });
      frozenBadge.cmp.updateAttr({ hidden: '' });
      const freeze = createButton({
        label: 'Freeze updates',
        icon: getSvgIcon('pause'),
        iconOnly: true,
        variant: 'ghost',
        size: 'sm',
        tooltip: 'Freeze the values on screen (the instance plays on: pause it in its section)',
        pressed: win.isFrozen,
        onPressedChange: (isFrozen) => {
          if (isFrozen) frozenBadge.cmp.removeAttr('hidden');
          else frozenBadge.cmp.updateAttr({ hidden: '' });
          win.isFrozen = isFrozen;
          win.sections?.setFrozen(isFrozen);
          win.lastUpdate = 0;
        },
      });
      row.add(freeze.cmp);
      row.add(frozenBadge.cmp);
    },
  },
  {
    label: 'Update interval',
    kind: 'number',
    get: () => win.settings.intervalMs,
    set: (value: unknown) => {
      const n = Number(value);
      win.settings.intervalMs = Number.isFinite(n) && n > 0 ? n : 0;
    },
    onChange: (_value, change) => change.last && lsSetItem(LS_KEY, win.settings),
    default: 0,
    min: 0,
    step: 10,
    unit: 'ms',
    hint: '0: every rendered frame',
  },
];

/**
 * The window's content: the header, then the sections for `winData.entityId`'s instance (the
 * default world's).
 * @internal
 */
export const _createAnimationInstanceWindowContent = (winData?: { [key: string]: unknown }) => {
  const entityId = Number(winData?.entityId);
  const world = getECSWorld();
  const sceneId = getCurrentSceneId();
  const win: InstanceWindow = {
    entityId,
    winId: getKindWindowId(ANIMATION_INSTANCE_WIN_KIND, String(entityId)),
    world,
    sceneId,
    root: CMP({ class: styles.root, onRemoveCmp: () => disposeWindow(win) }),
    settings: loadSettings(),
    grid: null,
    sections: null,
    isFrozen: false,
    isDisposed: false,
    looperIndex: -1,
    lastUpdate: 0,
  };
  if (!hasInstance(world, entityId)) {
    win.root.add(createEmptyState({ title: NOT_FOUND_TITLE }).cmp);
    return win.root;
  }
  win.root.add(createDebugWindowGrid({ items: getHeaderItems(win) }).cmp);
  buildSections(win);
  if (sceneId) win.looperIndex = createSceneMainLooper(createLooper(win), sceneId, true);
  return win.root;
};

/** Opens an instance's window, brings it to the front, or closes it when it's on top. */
const toggleAnimationInstanceWindow = (world: ECSWorld, entityId: number) => {
  toggleDraggableWindow({
    id: getKindWindowId(ANIMATION_INSTANCE_WIN_KIND, String(entityId)),
    kind: ANIMATION_INSTANCE_WIN_KIND,
    position: { x: 150, y: 90 },
    size: { w: 460, h: 620 },
    title: `Animation: ${getInstanceName(world, entityId)}`,
    isDebugWindow: true,
    data: { entityId },
    closeOnSceneChange: true,
  });
};

/**
 * Registers the window's kind and its profiler opener (the animation feature's debug hook): an
 * animated instance's entity opens it, after a character's state window (priority 10).
 * @internal
 */
export const registerAnimationInstanceWindow = () => {
  registerDraggableWindowKind(ANIMATION_INSTANCE_WIN_KIND, {
    content: _createAnimationInstanceWindowContent,
  });
  registerEntityWindowOpener({
    id: 'animationInstance',
    label: 'Animated instance',
    priority: 5,
    canOpen: (world, entityId) =>
      world === getECSWorld() && world.hasComponent(entityId, ComponentType.ANIMATION),
    toggle: toggleAnimationInstanceWindow,
  });
};
