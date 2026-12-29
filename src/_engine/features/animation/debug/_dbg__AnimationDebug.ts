// The animation feature's debug tools (p382 Phase 5), loaded by its debug hook: the profiler's
// Animation row (the figures of `AnimationStats.ts`, held while the Overview shows it), the
// Animation drawer tab with the skeleton overlay (`_dbg__AnimationTab.ts`), and (p384 G20, G22) the
// Animation section of the entity windows with the animated instance window and the Transition
// table window; (p379 Phase 3) the animation channels' descriptions for the Events tab; (p383) the
// animation editor's view (`editor/`) and its link in the entity windows; (p387) the rig, clip set
// and graph create forms, over the development data.
import { registerCreateForm } from '../../../debug/CreateForms';
import { registerEntityWindowSection } from '../../../debug/EntityWindowSections';
import { registerStatsSource } from '../../../debug/Profiler';
import { getECSWorld } from '../../../kernel/ecs/ECS';
import { getGeneratedAppData } from '../../../kernel/scene/Scene';
import {
  acquireAnimationStats,
  readAnimationStats,
  releaseAnimationStats,
  type AnimationStats,
} from '../AnimationStats';
import { getAnimationInstances } from '../AnimationSystem';
import { registerAnimationInstanceWindow } from './_dbg__AnimationInstanceWindow';
import { registerAnimGraphTableWindow } from './_dbg__AnimGraphTableWindow';
import { animationSection } from './_dbg__AnimationSection';
import { _registerAnimationEventsDebug } from './_dbg__AnimationEventsDebug';
import { installModifierDebugOverlay } from './_dbg__ModifierDebugOverlay';
import { ANIMATION_TAB_ID, createAnimationTab } from './_dbg__AnimationTab';
import { createAnimationCreateSources } from './_dbg__AnimationCreateSources';
import { createAnimGraphCreateForm } from './_dbg__AnimGraphCreateForm';
import { createClipSetCreateForm } from './_dbg__ClipSetCreateForm';
import { createRigCreateForm } from './_dbg__RigCreateForm';
import type { AnimationEditorData } from './editor/_dbg__AnimationEditorAssets';
import { _registerAnimationEditorView } from './editor/_dbg__AnimationEditor';
import { animationEditorLinkSection } from './editor/_dbg__AnimationEditorLink';

/**
 * The profiler source's id.
 * @internal
 */
export const ANIMATION_STATS_SOURCE_ID = 'animation';

/** A mean count: whole when it is, else with a decimal */
const formatCount = (value: number) => (Number.isInteger(value) ? String(value) : value.toFixed(1));

/**
 * The Overview's text: "12 posed · 3 idle of 15 · 0.21 ms", the instances an animation LOD held
 * and advanced off screen after the posed ones when there were any ("12 posed · 30 held · 8
 * advanced · …"), the steps at the end when a simulated instance was posed at them.
 * @internal
 */
export const formatAnimationStats = (stats: Readonly<AnimationStats>) => {
  let text = `${formatCount(stats.posed)} posed`;
  if (stats.held > 0) text += ` · ${formatCount(stats.held)} held`;
  if (stats.advanced > 0) text += ` · ${formatCount(stats.advanced)} advanced`;
  text += ` · ${formatCount(stats.idle)} idle of ${formatCount(stats.instances)} · ${stats.frameMs.toFixed(2)} ms`;
  if (stats.steps > 0) {
    text += ` · ${formatCount(stats.steps)} steps ${stats.stepMs.toFixed(2)} ms`;
  }
  return text;
};

/** The rig, clip set and graph forms, in the Animation tab's Create button too */
const registerAnimationCreateForms = () => {
  const sources = createAnimationCreateSources(
    () => getGeneratedAppData() as unknown as AnimationEditorData
  );
  const tabIds = [ANIMATION_TAB_ID];
  registerCreateForm({ ...createRigCreateForm(sources), tabIds });
  registerCreateForm({ ...createClipSetCreateForm(sources), tabIds });
  registerCreateForm({ ...createAnimGraphCreateForm(sources), tabIds });
};

/**
 * Registers the animation feature's debug tools (its debug hook).
 * @internal
 */
export const _registerAnimationDebug = () => {
  registerStatsSource<Readonly<AnimationStats>>({
    id: ANIMATION_STATS_SOURCE_ID,
    label: 'Animation',
    acquire: acquireAnimationStats,
    release: releaseAnimationStats,
    availability: () =>
      getAnimationInstances(getECSWorld()).data.length > 0 ? true : 'no animated instance',
    read: readAnimationStats,
    format: formatAnimationStats,
  });
  createAnimationTab();
  registerEntityWindowSection(animationSection);
  installModifierDebugOverlay();
  registerEntityWindowSection(animationEditorLinkSection);
  registerAnimationInstanceWindow();
  registerAnimGraphTableWindow();
  _registerAnimationEventsDebug();
  _registerAnimationEditorView();
  registerAnimationCreateForms();
};
