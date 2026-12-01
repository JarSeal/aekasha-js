// p398 D2: the Decals tab (`decalsControls`): the decals at a glance (the live pools, the placed
// and spawned decals), a search over the placed decals, a row per placed decal opening its edit
// window (`_dbg__DecalEntityWindow.ts`; its visibility toggle an edit, undoable), and a row per
// live pool (its places: placed, spawned, of its size; its FIFO pressure: the spawns a second
// that took the oldest decal's place, the warning icon while it's full and taking them).
// Everything is read through getters, so the tab is kept across scene changes. Created by
// `_registerDecalsDebug` (the `decals()` feature's debug hook).
import {
  createDebuggerTab,
  debuggerListCMP,
  type DebuggerListItem,
  type DebuggerPaneItem,
  updateDebuggerTab,
} from '../../../debug/DebuggerGUI';
import { getNoteItem } from '../../../debug/_dbg__DebugWindowGrid';
import { getECSWorld, type ECSWorld } from '../../../kernel/ecs/ECS';
import { ComponentType } from '../../../kernel/ecs/ECSCoreComponents';
import { getLiveDecalPoolStates, type PoolState } from '../DecalPools';
import {
  DECALS_TAB_ID,
  editDecalAsync,
  findDecalEntity,
  getDecalKey,
  getTargetKey,
} from './_dbg__DecalEntityEdits';
import { getOpenDecalWindowKeys, toggleDecalEditWindow } from './_dbg__DecalEntityWindow';

/** Rows the placed decal list shows at most */
const MAX_DECAL_ROWS = 300;

type Item = DebuggerPaneItem<object>;

/** The search's text and the summary's monitors, written on every refresh */
const state = { search: '', pools: '', placed: '', spawned: '' };

/** Each pool's evictions at the last refresh, for the rate */
const lastEvictions = new WeakMap<PoolState, { evictions: number; time: number }>();

/** The summary's texts: the live pools and their places, the placed and spawned decals */
export const readDecalSummary = (world: ECSWorld = getECSWorld()) => {
  let pools = 0;
  let used = 0;
  let size = 0;
  let spawned = 0;
  for (const pool of getLiveDecalPoolStates()) {
    if (pool.world !== world) continue;
    pools++;
    used += pool.heldCount + pool.orderCount;
    size += pool.pool.maxDecals;
    spawned += pool.orderCount;
  }
  let placed = 0;
  let drawn = 0;
  for (const [, data] of world.getStorage(ComponentType.DECAL)) {
    placed++;
    if (data.isDrawn) drawn++;
  }
  return {
    pools: `${pools} (${used} of ${size} places used)`,
    placed: `${placed} (${drawn} drawn)`,
    spawned: String(spawned),
  };
};

/** The rows' kind badges */
const KIND_BADGES: Record<string, string> = { ATLAS: 'AT', TEXT: 'TX' };

/** A text decal's text's first line, shortened */
const getPreview = (text: string) => {
  const line = text.split('\n')[0];
  return line.length > 32 ? `${line.slice(0, 31)}…` : line;
};

/** What a placed decal shows: its cell, or its text in quotes */
const describeSource = (source: { kind: string; cell?: unknown; text?: unknown }) =>
  source.kind === 'TEXT'
    ? `“${getPreview(String(source.text ?? ''))}”`
    : typeof source.cell === 'string'
      ? source.cell
      : 'a cell of a list';

/** A row per placed decal of the world matching the search (its key, name, target, pool or what
 * it shows; the first MAX_DECAL_ROWS) */
export const getPlacedDecalListData = (
  query: string,
  world: ECSWorld = getECSWorld()
): DebuggerListItem[] => {
  const items: DebuggerListItem[] = [];
  let more = 0;
  const folded = query.trim().toLowerCase();
  for (const [entityId, data] of world.getStorage(ComponentType.DECAL)) {
    const key = getDecalKey(entityId, world);
    const name = world.getComponent(entityId, ComponentType.DEBUG_DATA)?.name;
    const target = getTargetKey(data.target, world);
    const shows = describeSource(data.source);
    const text = `${key} ${name ?? ''} ${target} ${data.pool.id} ${shows}`.toLowerCase();
    if (folded && !text.includes(folded)) continue;
    if (items.length >= MAX_DECAL_ROWS) {
      more++;
      continue;
    }
    const isDisabled = world.isDisabled(entityId) && data.isDrawn;
    items.push({
      itemId: key,
      title: name || key,
      subTitle: `[${key}] [${entityId}]`,
      badge: KIND_BADGES[data.source.kind] ?? data.source.kind,
      ...(data.isDrawn ? {} : { icon: 'warning' as const, suffix: 'misses its target' }),
      description: `${shows} on ${target} · ${data.pool.id}`,
      tooltip: data.isDrawn
        ? undefined
        : "Its patch misses its target's surface: open it and Snap to target.",
      toggleValues: [!isDisabled],
      disabled: isDisabled,
    });
  }
  if (more) {
    items.push({
      itemId: 'more',
      title: `…and ${more} more`,
      disabled: true,
      titlePlaceholder: true,
    });
  }
  return items;
};

/** The pool's FIFO evictions a second since the last read (0 on the first) */
const readEvictionRate = (pool: PoolState, now: number) => {
  const last = lastEvictions.get(pool);
  lastEvictions.set(pool, { evictions: pool.evictions, time: now });
  if (!last || now <= last.time) return 0;
  return ((pool.evictions - last.evictions) * 1000) / (now - last.time);
};

/** A row per live pool of the world: its places, material and FIFO pressure */
export const getPoolListData = (
  now: number,
  world: ECSWorld = getECSWorld()
): DebuggerListItem[] => {
  const items: DebuggerListItem[] = [];
  for (const pool of getLiveDecalPoolStates()) {
    if (pool.world !== world) continue;
    const { id, maxDecals, material } = pool.pool;
    const used = pool.heldCount + pool.orderCount;
    const rate = readEvictionRate(pool, now);
    const isFull = used >= maxDecals;
    const isPressed = isFull && rate > 0;
    items.push({
      itemId: id,
      title: id,
      ...(isPressed ? { icon: 'warning' as const } : {}),
      suffix: `${used} of ${maxDecals}${isPressed ? `, FIFO ${rate.toFixed(1)}/s` : isFull ? ', full' : ''}`,
      description: `${pool.heldCount} placed, ${pool.orderCount} spawned · ${material}`,
      tooltip: `${pool.evictions} spawns took the oldest decal's place (the FIFO) since the pool was made; the oldest ${pool.fifoFade} fade out while it's full.${isPressed ? ' A pool taking places this often drops decals soon after they appear: give it more maxDecals.' : ''}`,
    });
  }
  return items;
};

/** A row's visibility toggle: the window's Visible field's path (an edit, undoable, kept) */
const toggleDecalVisible = (key: string, isOn: boolean) => {
  const entityId = findDecalEntity(key);
  if (entityId === undefined) return;
  void editDecalAsync(entityId, { disabled: !isOn });
};

const monitor = (key: 'pools' | 'placed' | 'spawned', label: string): Item => ({
  key,
  target: state,
  label,
  readonly: true,
  interval: 'refresh',
});

/** Creates the Decals drawer tab. */
export const createDecalsTab = () =>
  createDebuggerTab({
    id: DECALS_TAB_ID,
    title: 'Decals',
    icon: 'texture',
    // The edits are kept per scene by the edit windows and saved from the Æ menu
    clearLSButton: true,
    refreshIntervalMs: 500,
    keepOnSceneChange: true,
    onRefresh: () => Object.assign(state, readDecalSummary()),
    content: () => [
      {
        pane: true,
        content: [
          monitor('pools', 'Pools'),
          monitor('placed', 'Placed decals'),
          monitor('spawned', 'Spawned decals'),
          {
            label: 'Search',
            kind: 'search',
            get: () => state.search,
            set: (query) => {
              state.search = String(query);
            },
            onSearch: (query: string) => {
              state.search = query;
              updateDebuggerTab(DECALS_TAB_ID);
            },
            placeholder: 'Id, name, target, pool, cell or text',
          } as Item,
        ],
      },
      debuggerListCMP({
        id: 'placedDecals',
        heading: 'Placed decals',
        emptyText: 'No placed decals in this scene.',
        data: () => getPlacedDecalListData(state.search),
        selectedItemId: getOpenDecalWindowKeys,
        perItemConfig: {
          toggles: [{ icon: 'texture', title: 'Visible', fn: toggleDecalVisible }],
          onClick: (key) => {
            if (key === 'more') return;
            toggleDecalEditWindow(key);
            queueMicrotask(() => updateDebuggerTab(DECALS_TAB_ID));
          },
        },
      }),
      {
        pane: true,
        id: 'decalPools',
        title: 'Pools',
        content: [
          getNoteItem(
            "A pool draws its decals as one merge group of one material. A scene's placed decals share its pool per material (decals:<material>, or textDecals:<font>:… for text); a pool's spawns take the oldest decal's place when it's full."
          ),
          {
            type: 'custom',
            build: (container) => {
              container.add(
                debuggerListCMP({
                  id: 'decalPoolList',
                  label: 'Pools',
                  emptyText: 'No pools: no decal in this scene yet.',
                  data: () => getPoolListData(performance.now()),
                })
              );
            },
          },
        ],
      },
    ],
  });
