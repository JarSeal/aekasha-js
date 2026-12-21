// p383 Phase 1
/**
 * The animation editor's right drawer tabs, built again for every model: **Clips** (the crossfade
 * from the clip shown to a second one, then the model's clips, a list per import they're in, over
 * one search), **Clip** (the shown clip's metadata: `_dbg__AnimationEditorClipTab.ts`), **Clip set**
 * (a clip set's slots and their editing: `_dbg__AnimationEditorClipSetTab.ts`), **Graph**
 * (an animation graph in the clip's place: `_dbg__AnimationEditorGraphTab.ts`), **Graph data**
 * (a graph's document edited: `_dbg__AnimationEditorGraphDataTab.ts`), **Skeleton**
 * (its bones: `_dbg__AnimationEditorBonesTab.ts`) and **Stage** (the model's material, the turntable, how the
 * root motion shows, the camera).
 */
import type { AnyDebuggerTabDef } from '../../../../debug/DebuggerGUI';
import type { ViewCamera } from '../../../../debug/editors/_dbg__ViewCamera';
import { createBadge } from '../../../../ui/components/Badge';
import { CMP } from '../../../../ui/core/CMP';
import type { BindingScheduler } from '../../../../ui/forms/binding/BindingScheduler';
import { createTextField } from '../../../../ui/forms/TextField';
import { foldText, getQueryWords, matchesWords } from '../../../../ui/data/Filter';
import { createList } from '../../../../ui/data/List';
import {
  CHARACTER_MATERIAL,
  type EditorClip,
  type EditorClipGroup,
  formatClipFigures,
} from './_dbg__AnimationEditorAssets';
import { type AnimationEditorBonesCtx, getBonesTab } from './_dbg__AnimationEditorBonesTab';
import { type AnimationEditorClipCtx, getClipTab } from './_dbg__AnimationEditorClipTab';
import { type AnimationEditorClipSetCtx, getClipSetTab } from './_dbg__AnimationEditorClipSetTab';
import {
  type AnimationEditorGraphDataCtx,
  getGraphDataTab,
} from './_dbg__AnimationEditorGraphDataTab';
import { type AnimationEditorGraphCtx, getGraphTab } from './_dbg__AnimationEditorGraphTab';
import { DEFAULT_TURNTABLE, type TurntableSettings } from './_dbg__AnimationEditorStage';
import { DEFAULT_ROOT_MOTION, type RootMotionSettings } from './_dbg__AnimationEditorRootMotion';
import type { SavedCrossfade } from './_dbg__AnimationEditorStore';
import { DEFAULT_CROSSFADE_DURATION, MAX_CROSSFADE_DURATION } from './_dbg__Crossfade';
import styles from './AnimationEditor.module.scss';

export const ANIMATION_EDITOR_CLIPS_TAB_ID = 'animEditorClips';
export const ANIMATION_EDITOR_STAGE_TAB_ID = 'animEditorStage';
/** The tabs' folder states */
const TABS_UI_LS_KEY = 'AEK_debugAnimEditorTabsUI';

export type AnimationEditorTabsCtx = {
  /** The Skeleton tab's. */
  bones: AnimationEditorBonesCtx;
  /** The Clip tab's. */
  clip: AnimationEditorClipCtx;
  /** The Clip set tab's. */
  clipSet: AnimationEditorClipSetCtx;
  /** The Graph tab's. */
  graph: AnimationEditorGraphCtx;
  /** The Graph data tab's. */
  graphData: AnimationEditorGraphDataCtx;
  /** The model's clips by import, none without a model. */
  getGroups: () => EditorClipGroup[];
  /** The key of the clip shown, null at rest. */
  getClipKey: () => string | null;
  playClip: (clip: EditorClip) => void;
  /** The crossfade from the clip shown (as saved, or a new one's), null without a clip. */
  getCrossfade: () => SavedCrossfade | null;
  /** Changes the crossfade; `last`: the gesture's end, which saves it. */
  setCrossfade: (changes: Partial<Omit<SavedCrossfade, 'clip'>>, last: boolean) => void;
  /** The clips the crossfade can go to: the model's but the one shown, by key. */
  getCrossfadeOptions: () => { label: string; value: string }[];
  /** The crossfade's second clip, by its key. */
  setCrossfadeClip: (key: string) => void;
  /** What the editor is doing, or why the model isn't there; null when it's shown. */
  getStatus: () => string | null;
  getFilter: () => string;
  setFilter: (query: string) => void;
  getMaterialOptions: () => { label: string; value: string }[];
  getMaterial: () => string;
  setMaterial: (choice: string) => void;
  getTurntable: () => TurntableSettings;
  /** `last`: the gesture's end, which saves it. */
  setTurntable: (settings: TurntableSettings, last: boolean) => void;
  getRootMotion: () => RootMotionSettings;
  /** Changes how the root motion shows (saved). */
  setRootMotion: (settings: RootMotionSettings) => void;
  getViewCamera: () => ViewCamera | null;
  /** Refreshes the drawer. */
  refresh: () => void;
};

/** What the search finds a clip by: its name and its clip sets' */
const isClipMatch = ({ name, clipSets }: EditorClip, query: string) =>
  matchesWords(foldText([name, ...clipSets].join('\n')), getQueryWords(query));

const renderClip = (clip: EditorClip) => {
  const row = CMP({ class: styles.clip });
  row.add({ tag: 'span', class: styles.clipName, text: clip.name });
  row.add({ tag: 'span', class: styles.clipFigures, text: formatClipFigures(clip) });
  if (clip.clipSets.length) {
    const sets = row.add({ tag: 'span', class: styles.clipSets });
    for (const label of clip.clipSets) sets.add(createBadge({ label, tone: 'info' }).cmp);
  }
  return row;
};

/** The Clips tab's content, and its refresh: the status, the clip shown and the search */
const createClipLists = (ctx: AnimationEditorTabsCtx, scheduler: BindingScheduler) => {
  const root = CMP({ class: styles.clips });
  const status = root.add({ tag: 'p', class: styles.status, attr: { role: 'status' }, text: '' });
  const groups = ctx.getGroups();
  if (!groups.length) {
    root.add({ tag: 'p', class: styles.status, text: 'No clips for this model.' });
  }

  const setFilter = (query: string) => {
    ctx.setFilter(query);
    for (const list of lists) if (list.getQuery() !== query) list.setQuery(query);
  };
  const search = createTextField({
    type: 'search',
    label: 'Filter clips by name or clip set',
    labelHidden: true,
    placeholder: 'Filter by name or clip set',
    live: true,
    get: ctx.getFilter,
    set: setFilter,
    scheduler,
    class: styles.search,
  });
  if (groups.length) root.add(search.cmp);

  const getSelected = () => {
    const key = ctx.getClipKey();
    return key === null ? [] : [key];
  };
  const lists = groups.map(({ title, clips }) => {
    const list = createList<EditorClip>({
      heading: title,
      headingLevel: 4,
      items: clips,
      getKey: ({ key }) => key,
      title: ({ name }) => name,
      render: renderClip,
      tooltip: ({ clipSets }) =>
        clipSets.length ? `Markers, notifies, a speed or contacts in ${clipSets.join(', ')}` : null,
      selection: 'single',
      selected: getSelected(),
      // A click, Enter and Space alike; nothing picked (Ctrl + a click) keeps the clip
      onSelectionChange: ([key]) => {
        const clip = clips.find((candidate) => candidate.key === key);
        if (clip) ctx.playClip(clip);
        else ctx.refresh();
      },
      filter: {
        query: ctx.getFilter(),
        match: isClipMatch,
        // A list's own "Clear the filter"
        onQueryChange: (query) => {
          setFilter(query);
          search.setValue(query, { silent: true });
        },
      },
    });
    root.add(list.cmp);
    return list;
  });

  let shownStatus = '';
  const refresh = () => {
    const next = ctx.getStatus() ?? '';
    if (next !== shownStatus) status.updateText((shownStatus = next));
    for (const list of lists) list.setSelected(getSelected());
  };
  refresh();
  return { root, refresh };
};

/** A crossfade's number: its fade, where it starts, where the second clip starts (seconds) */
const getCrossfadeTime = (
  ctx: AnimationEditorTabsCtx,
  key: 'duration' | 'start' | 'from',
  label: string,
  hint: string
) => ({
  label,
  hint,
  kind: 'number' as const,
  min: 0,
  ...(key === 'duration' && { max: MAX_CROSSFADE_DURATION, default: DEFAULT_CROSSFADE_DURATION }),
  step: 0.01,
  unit: 's',
  disabled: () => !ctx.getCrossfade(),
  get: () => ctx.getCrossfade()?.[key] ?? 0,
  set: () => {},
  onChange: (value: unknown, { last }: { last: boolean }) =>
    ctx.setCrossfade({ [key]: Number(value) }, last),
});

// p383 Phase 3 (section 5)
/** The crossfade's folder: on or off, the second clip, the fade's timing */
const getCrossfadeFolder = (ctx: AnimationEditorTabsCtx) => ({
  type: 'folder' as const,
  title: 'Crossfade',
  content: [
    {
      label: 'Crossfade',
      hint: 'From the clip shown to a second one, on one timeline',
      kind: 'switch' as const,
      default: false,
      disabled: () => !ctx.getCrossfade(),
      get: () => ctx.getCrossfade()?.isOn ?? false,
      set: () => {},
      onChange: (value: unknown) => ctx.setCrossfade({ isOn: value === true }, true),
    },
    {
      label: 'Second clip',
      kind: 'select' as const,
      searchable: true,
      placeholder: 'Pick a clip',
      options: ctx.getCrossfadeOptions,
      disabled: () => !ctx.getCrossfade(),
      get: () => {
        const clip = ctx.getCrossfade()?.clip;
        return clip ? `${clip.importId}/${clip.name}` : '';
      },
      set: () => {},
      onChange: (value: unknown) => ctx.setCrossfadeClip(String(value)),
    },
    getCrossfadeTime(ctx, 'duration', 'Fade', 'Seconds the second clip takes to fade in'),
    getCrossfadeTime(ctx, 'start', 'Starts at', 'Where the fade starts, in the first clip'),
    getCrossfadeTime(ctx, 'from', 'Second from', 'Where the second clip starts, in its own time'),
    {
      label: 'First loops',
      hint: 'Past its end, through the fade (else it holds its last frame)',
      default: true,
      disabled: () => !ctx.getCrossfade(),
      get: () => ctx.getCrossfade()?.isFirstLooping ?? true,
      set: () => {},
      onChange: (value: unknown) => ctx.setCrossfade({ isFirstLooping: value === true }, true),
    },
  ],
});

const getClipsTab = (ctx: AnimationEditorTabsCtx): AnyDebuggerTabDef => {
  let refreshLists = () => {};
  return {
    id: ANIMATION_EDITOR_CLIPS_TAB_ID,
    title: 'Clips',
    icon: 'animationEditor',
    uiLsKey: TABS_UI_LS_KEY,
    onRefresh: () => refreshLists(),
    content: ({ scheduler }) => {
      const { root, refresh } = createClipLists(ctx, scheduler);
      refreshLists = refresh;
      return [{ pane: true, content: [getCrossfadeFolder(ctx)] }, root];
    },
    // The lists of a tab that's gone
    onOpen: () => () => (refreshLists = () => {}),
  };
};

const getStageTab = (ctx: AnimationEditorTabsCtx): AnyDebuggerTabDef => ({
  id: ANIMATION_EDITOR_STAGE_TAB_ID,
  title: 'Stage',
  icon: 'gear',
  uiLsKey: TABS_UI_LS_KEY,
  content: () => [
    {
      pane: true,
      content: [
        {
          label: 'Material',
          kind: 'select',
          searchable: true,
          options: ctx.getMaterialOptions(),
          default: CHARACTER_MATERIAL,
          get: ctx.getMaterial,
          set: (value) => ctx.setMaterial(String(value)),
        },
        {
          type: 'folder',
          title: 'Turntable',
          content: [
            {
              label: 'Turn the model',
              hint: 'Not while a graph runs: its body has the turns',
              default: DEFAULT_TURNTABLE.isOn,
              get: () => ctx.getTurntable().isOn,
              set: () => {},
              onChange: (value) =>
                ctx.setTurntable({ ...ctx.getTurntable(), isOn: value === true }, true),
            },
            {
              label: 'Speed',
              kind: 'slider',
              min: -180,
              max: 180,
              step: 5,
              unit: '°/s',
              default: DEFAULT_TURNTABLE.speed,
              get: () => ctx.getTurntable().speed,
              set: () => {},
              onChange: (value, { last }) =>
                ctx.setTurntable({ ...ctx.getTurntable(), speed: Number(value) }, last),
            },
          ],
        },
        {
          type: 'folder',
          title: 'Root motion',
          content: (
            [
              [
                'isFollowing',
                'Camera follows',
                'A travelling model, or a graph’s body: the camera goes with it',
              ],
              ['hasPath', 'Path on the ground', "The root's way over the clip, a tick a loop"],
              [
                'hasCurves',
                'Curves under the timeline',
                "The root's speed and turn, each foot's height and ground speed",
              ],
            ] as const
          ).map(([key, label, hint]) => ({
            label,
            hint,
            default: DEFAULT_ROOT_MOTION[key],
            get: () => ctx.getRootMotion()[key],
            set: () => {},
            onChange: (value: unknown) =>
              ctx.setRootMotion({ ...ctx.getRootMotion(), [key]: value === true }),
          })),
        },
        {
          type: 'folder',
          title: 'Camera',
          content: [
            {
              label: 'FOV',
              kind: 'slider',
              min: 10,
              max: 120,
              step: 1,
              unit: '°',
              get: () => ctx.getViewCamera()?.getPose().fov ?? 0,
              set: () => {},
              onChange: (value, { last }) => ctx.getViewCamera()?.setFov(Number(value), last),
            },
            {
              type: 'button',
              title: 'Frame the model',
              onClick: () => {
                ctx.getViewCamera()?.resetPose();
                ctx.refresh();
              },
            },
          ],
        },
      ],
    },
  ],
});

/** The drawer's tabs, in menu order. */
export const createAnimationEditorTabs = (ctx: AnimationEditorTabsCtx): AnyDebuggerTabDef[] => [
  getClipsTab(ctx),
  getClipTab(ctx.clip),
  getClipSetTab(ctx.clipSet),
  getGraphTab(ctx.graph),
  getGraphDataTab(ctx.graphData),
  getBonesTab(ctx.bones),
  getStageTab(ctx),
];
