// p383 V4: the entity windows' link into the animation editor, a section of its own after the
// Animation section (order 11), so neither it nor the windows change. It opens the view on the
// instance's model with its graph, clip sets and Facts, held at its moment (Phase 5), or, for an
// instance without one of the project's graphs, with the clip it shows most of, held at its time;
// the scene is suspended meanwhile, and the view shows a copy of its own.
import type {
  EntityWindowSection,
  EntityWindowSectionContext,
  EntityWindowSectionHandle,
} from '../../../../debug/EntityWindowSections';
import { addDebugToast } from '../../../../debug/DebuggerGUI';
import { getReasonedButtonItem } from '../../../../debug/_dbg__DebugWindowGrid';
import { ComponentType } from '../../../../kernel/ecs/ECSCoreComponents';
import { getGeneratedAppData } from '../../../../kernel/scene/Scene';
import { PLAYBACK } from '../../AnimationPlayer';
import type { AnimationData } from '../../AnimationTypes';
import { findEditorModel, type AnimationEditorData } from './_dbg__AnimationEditorAssets';
import { formatMomentState, type InstanceGraph, readInstanceGraph } from './_dbg__InstanceMoment';
import { _openInstanceInAnimationEditorAsync } from './_dbg__AnimationEditor';

/**
 * The section's id.
 * @internal
 */
export const ANIMATION_EDITOR_LINK_SECTION_ID = 'animationEditorLink';

/**
 * What an instance shows: its clip's import and name, and its time in seconds.
 * @internal
 */
export type InstanceClip = { importId: string; name: string; time: number };

/**
 * The clip an instance shows most of: with a graph its base layer's clip with the largest share
 * (AnimState weight × blend weight), else the player's heaviest; the later of equals (a crossfade
 * half way: the one coming in). Null when nothing plays.
 * @internal
 */
export const getInstanceClip = (data: AnimationData): InstanceClip | null => {
  let best: InstanceClip | null = null;
  let bestWeight = 0;
  const take = (importId: string, name: string, time: number, weight: number) => {
    if (weight <= 0 || weight < bestWeight) return;
    bestWeight = weight;
    best = { importId, name, time };
  };
  const layer = data.graph?.layers[0];
  if (layer) {
    for (let k = 0; k < layer.activeCount; k++) {
      const state = layer.activeStates[k];
      const playbacks = layer.playbacks[state];
      const pointWeights = layer.pointWeights[state];
      for (let i = 0; i < playbacks.length; i++) {
        const { importId, clip, values } = playbacks[i];
        take(importId, clip.name, values[PLAYBACK.TIME], layer.activeWeights[k] * pointWeights[i]);
      }
    }
    return best;
  }
  for (const { importId, clip, values, stopping } of data.player.playbacks) {
    if (!stopping) take(importId, clip.name, values[PLAYBACK.TIME], values[PLAYBACK.WEIGHT]);
  }
  return best;
};

/**
 * Why the link can't open an instance's model, null when it can: the editor shows the models of
 * the project's data, so an import made in code has none.
 * @internal
 */
export const getLinkOffReason = (data: AnimationEditorData, importId: string | null) => {
  if (importId === null) return 'The entity has no animated instance any more';
  return findEditorModel(data, importId)
    ? null
    : `"${importId}" isn't a model of the project's data, which the editor shows`;
};

/**
 * What the link opens, as its row says it.
 * @internal
 */
export const formatLinkTarget = (
  importId: string | null,
  clip: InstanceClip | null,
  graph: InstanceGraph | null = null
) => {
  if (importId === null) return '–';
  if (graph) return `${importId} · ${graph.setup.graph} at ${formatMomentState(graph.moment)}`;
  if (!clip) return `${importId} at rest`;
  const from = clip.importId === importId ? '' : ` (${clip.importId})`;
  return `${importId} · ${clip.name}${from} at ${clip.time.toFixed(2)} s`;
};

const getData = () => getGeneratedAppData() as unknown as AnimationEditorData;

const buildLinkSection = ({
  world,
  entityId,
}: EntityWindowSectionContext): EntityWindowSectionHandle => {
  // What the rows show and the button opens: read at the window's update, kept while it's frozen
  let importId: string | null = null;
  let clip: InstanceClip | null = null;
  let graph: InstanceGraph | null = null;
  let hasCodeGraph = false;
  const read = () => {
    const data = world.getComponent(entityId, ComponentType.ANIMATION);
    importId = data?.importId ?? null;
    clip = data ? getInstanceClip(data) : null;
    graph = data ? readInstanceGraph(getData(), data) : null;
    hasCodeGraph = Boolean(data?.graph && !graph);
  };
  read();
  const open = async () => {
    if (importId === null) return;
    const problem = await _openInstanceInAnimationEditorAsync({
      model: importId,
      clip,
      time: clip?.time ?? 0,
      graph,
    });
    if (problem) addDebugToast({ type: 'warning', title: 'Animation editor', message: problem });
  };
  return {
    items: [
      {
        label: 'Opens',
        kind: 'monitor',
        readonly: true,
        interval: 'refresh',
        get: () => formatLinkTarget(importId, clip, graph),
        hint: "The instance's model on its graph, with its clip sets and Facts, or with the clip it shows most of; held at this moment",
      },
      {
        label: 'Its graph',
        kind: 'monitor',
        readonly: true,
        interval: 'refresh',
        hidden: () => !hasCodeGraph,
        get: () => 'Made in code: the editor runs the project’s',
      },
      getReasonedButtonItem({
        title: 'Open in animation editor',
        onClick: () => void open(),
        getDisabledReason: () => getLinkOffReason(getData(), importId),
      }),
    ],
    update: read,
  };
};

/**
 * The link's section: shown in the windows of an entity with `ANIMATION`, after the Animation
 * section.
 * @internal
 */
export const animationEditorLinkSection: EntityWindowSection = {
  id: ANIMATION_EDITOR_LINK_SECTION_ID,
  title: 'Animation editor',
  order: 11,
  appliesTo: (world, entityId) => world.hasComponent(entityId, ComponentType.ANIMATION),
  build: buildLinkSection,
};
