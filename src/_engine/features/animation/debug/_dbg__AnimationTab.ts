// The Animation drawer tab (p382 Phase 5): the default world's animated instances, each row's
// toggle its skeleton in the overlay (`_dbg__SkeletonOverlay.ts`) and its click the entity's
// window (p384 G22: a character's edit window, else the animated instance window), and the
// overlay's settings, saved in `AEK_debugAnimation`. The rows are re-read at the tab's refresh, so
// the tab keeps across scenes.
import {
  createDebuggerTab,
  debuggerListCMP,
  type DebuggerListItem,
} from '../../../debug/DebuggerGUI';
import { getNoteItem } from '../../../debug/_dbg__DebugWindowGrid';
import { _getEntityWindowOpener } from '../../../debug/Profiler';
import { getECSWorld } from '../../../kernel/ecs/ECS';
import { ComponentType } from '../../../kernel/ecs/ECSCoreComponents';
import { PLAYBACK } from '../AnimationPlayer';
import { getAnimationInstances } from '../AnimationSystem';
import type { AnimationData } from '../AnimationTypes';
import { LAYER_VALUE, type AnimGraphInstance } from '../graph/AnimGraphSeam';
import {
  canShowSkeletons,
  installSkeletonOverlay,
  isSkeletonShown,
  setSkeletonShown,
  skeletonOverlaySettings,
  syncSkeletonOverlay,
} from './_dbg__SkeletonOverlay';

/**
 * The tab's id (`DEFAULT_DEBUG_DRAWER_TAB_ORDER`).
 * @internal
 */
export const ANIMATION_TAB_ID = 'animationControls';
const LS_KEY = 'AEK_debugAnimation';
const REFRESH_MS = 500;
/** The clips a row names, the rest counted */
const LISTED_CLIPS = 3;

/** A graph's layers, each its active AnimStates from the current one with their weights, a layer
 * over the base with its own weight while it's under 1, or `off` at 0 ("base walk:loop 0.80, idle
 * 0.20 · upper ×0.40 aim 1.00 held · impact off") */
const describeGraph = (graph: AnimGraphInstance) =>
  graph.layers
    .map((layer, l) => {
      const weight = layer.values[LAYER_VALUE.WEIGHT];
      if (l > 0 && !(weight > 0)) return `${layer.layer.name} off`;
      const states: string[] = [];
      for (let k = layer.activeCount - 1; k >= 0; k--) {
        const state = layer.layer.states[layer.activeStates[k]];
        const name = state.part ? `${state.name}:${state.part}` : state.name;
        states.push(`${name} ${layer.activeWeights[k].toFixed(2)}`);
      }
      const held = layer.values[LAYER_VALUE.HELD] > 0 ? ' held' : '';
      const share = l > 0 && weight < 1 ? ` ×${weight.toFixed(2)}` : '';
      return `${layer.layer.name}${share} ${states.join(', ')}${held}`;
    })
    .join(' · ');

// p388
/** Its animation LOD's level and rate, "LOD 1, 1/2 · ", or off screen "off screen, 1/4 · ";
 * nothing without one */
const describeLod = (data: AnimationData) => {
  const state = data.lod;
  if (!state?.lod) return '';
  const rate = state.rate === 1 ? 'every frame' : `1/${state.rate}`;
  return state.isOnScreen ? `LOD ${state.level}, ${rate} · ` : `off screen, ${rate} · `;
};

/**
 * A row's description: the rig's size, then a graph's layers with their AnimStates, or the clips
 * playing with their weights ("Walk 0.70, Idle 0.30"), or what holds it still; the debugger's
 * slow motion as "×0.25", an animation LOD's level and rate as "LOD 1, 1/2".
 * @internal
 */
export const describeAnimationInstance = (data: AnimationData) => {
  const nodes = data.rig.names.length;
  const size = data.bones.length ? `${nodes} bones` : `${nodes} nodes`;
  const { playbacks, paused, timeScale } = data.player;
  const flags = `${paused ? 'paused · ' : ''}${timeScale !== 1 ? `×${timeScale} · ` : ''}${describeLod(data)}`;
  if (data.graph) return `${size} · ${flags}graph · ${describeGraph(data.graph)}`;
  if (!playbacks.length) return `${size} · ${flags}at rest`;
  const clips: string[] = [];
  for (let i = 0; i < playbacks.length && i < LISTED_CLIPS; i++) {
    const playback = playbacks[i];
    clips.push(`${playback.clip.name} ${playback.values[PLAYBACK.WEIGHT].toFixed(2)}`);
  }
  if (playbacks.length > LISTED_CLIPS) clips.push(`+${playbacks.length - LISTED_CLIPS}`);
  return `${size} · ${flags}${clips.join(', ')}`;
};

/**
 * The default world's instances as the list's rows: each titled by its debug name, else its
 * import's id.
 * @internal
 */
export const getAnimationTabRows = (): DebuggerListItem[] => {
  const world = getECSWorld();
  const { entityIds, data } = getAnimationInstances(world);
  return entityIds.map((entityId, i) => {
    const name = world.getComponent(entityId, ComponentType.DEBUG_DATA)?.name;
    const appId = world.getComponent(entityId, ComponentType.APP_ID)?.id;
    return {
      itemId: String(entityId),
      // The import's id without a name (an app id is a generated one unless the spawn's prefix
      // made it)
      title: name || data[i].importId,
      titlePlaceholder: !name,
      subTitle: appId ? `[${appId}] [${entityId}]` : `[${entityId}]`,
      badge: data[i].isSimulated ? 'SIM' : undefined,
      tooltip: data[i].isSimulated ? 'Posed at the physics steps (kinematic bodies)' : undefined,
      description: describeAnimationInstance(data[i]),
      toggleValues: [skeletonOverlaySettings.showAll || isSkeletonShown(entityId)],
    };
  });
};

/**
 * Creates the Animation drawer tab and starts the skeleton overlay with its saved settings.
 * @internal
 */
export const createAnimationTab = () => {
  createDebuggerTab({
    id: ANIMATION_TAB_ID,
    title: 'Animation',
    icon: 'personRunning',
    lsKey: LS_KEY,
    state: skeletonOverlaySettings,
    persistKeys: ['showAll', 'onTop', 'tickLength'],
    onClearLS: () => {
      skeletonOverlaySettings.showAll = false;
      skeletonOverlaySettings.onTop = true;
      skeletonOverlaySettings.tickLength = 0.04;
      syncSkeletonOverlay();
    },
    refreshIntervalMs: REFRESH_MS,
    keepOnSceneChange: true,
    content: () => {
      const canDraw = canShowSkeletons();
      return [
        {
          pane: true,
          content: [
            ...(canDraw ? [] : [getNoteItem('The skeleton overlay needs the lines() feature.')]),
            {
              key: 'showAll',
              label: 'Skeletons',
              hint: "Every instance's skeleton (over the rows' toggles)",
              disabled: !canDraw,
              onChange: syncSkeletonOverlay,
            },
            {
              key: 'onTop',
              label: 'On top',
              hint: 'Drawn over the scene (no depth test)',
              disabled: !canDraw,
              onChange: syncSkeletonOverlay,
            },
            {
              key: 'tickLength',
              label: 'Axis ticks',
              hint: "Each node's axes (x red, y green, z blue), in the instance's space",
              min: 0,
              max: 0.5,
              step: 0.005,
              unit: 'm',
              disabled: !canDraw,
            },
          ],
        },
        debuggerListCMP({
          id: 'animationInstances',
          heading: 'Instances',
          emptyText: 'No animated instance in this scene.',
          perItemConfig: {
            // A character's edit window, else the animated instance window (the profiler's
            // openers: animation imports no character code)
            onClick: (itemId) => {
              const world = getECSWorld();
              _getEntityWindowOpener(world, Number(itemId))?.toggle(world, Number(itemId));
            },
            toggles: canDraw
              ? [
                  {
                    icon: 'bone',
                    title: 'Skeleton',
                    fn: (itemId, isShown) => setSkeletonShown(Number(itemId), isShown),
                  },
                ]
              : [],
          },
          data: getAnimationTabRows,
        }),
      ];
    },
  });
  installSkeletonOverlay();
};
