// p383 Phase 4 (section 3)
/**
 * The animation editor's Clip tab: the shown clip's metadata in its clip set, beside the timeline's
 * lanes. Its speed (the set's, over the root's), the selected lane item's fields (a marker's name
 * and time, a notify's name, time, bone or role and `minWeight`, a contact's foot and its ends) and
 * "Find the plants" (`_dbg__AnimationEditorMetadataEdits.ts`). Every change goes into the draft,
 * one undo entry a gesture.
 *
 * A field's reset value is its value when the tab was built, so the tab is built again when the
 * clip, its clip set, the selected item or the kinds its draft holds change (`getBuildKey`, checked
 * at each refresh): a reset then puts back the item as it was when it was picked, and "Copy to
 * them"'s kinds the edited ones.
 */
import { getNoteItem } from '../../../../debug/_dbg__DebugWindowGrid';
import type { AnyDebuggerTabDef, DebuggerPaneItem } from '../../../../debug/DebuggerGUI';
import type { EditorClip } from './_dbg__AnimationEditorAssets';
import type { AnimationRig } from '../../AnimationTypes';
import type { BoneRoleMap } from '../../graph/AnimGraphTypes';
import {
  type ClipSetActionDeps,
  type ClipSetActions,
  createClipSetActions,
} from './_dbg__AnimationEditorClipSets';
import { hasClipDraft } from './_dbg__AnimationEditorDraft';
import type { EditorMetadata, MetadataEditing } from './_dbg__AnimationEditorMetadata';
import type { MetadataEdits, SelectedMetadataItem } from './_dbg__AnimationEditorMetadataEdits';
import { METADATA_KINDS, type MetadataKind } from './_dbg__ClipDraft';
import { formatNotifyLabel } from './_dbg__ClipMetadata';
import { parseNotifyLabel } from './_dbg__ClipMetadataEdit';
import { DEFAULT_FRAME_RATE } from './_dbg__Transport';

export const ANIMATION_EDITOR_CLIP_TAB_ID = 'animEditorClip';
const UI_LS_KEY = 'AEK_debugAnimEditorTabsUI';
const NONE = '–';
const KIND_LABELS: Record<MetadataKind, string> = {
  markers: 'markers',
  notifies: 'notifies',
  contacts: 'contacts',
  speed: 'speed',
};

export type AnimationEditorClipCtx = {
  /** The edits, null before the view's UI */
  getEdits: () => MetadataEdits | null;
  /** The shown clip's metadata as its lanes edit it, null while none or a crossfade shows */
  getEditing: () => MetadataEditing | null;
  /** The clip shown, null for none */
  getClip: () => EditorClip | null;
  /** A crossfade plays (its lanes are two clips': read-only) */
  isCrossfading: () => boolean;
  /** Whether the clip's metadata in the set has edits not yet saved */
  hasDraft: () => boolean;
  /** The model's bones and roles, for a notify's bone and a contact's foot */
  getBoneOptions: () => { label: string; value: string }[];
  /** Tells the user what an action did or why it didn't */
  notify: (message: string, isError: boolean) => void;
  /** Builds the tab again (after the refresh asking for it) */
  rebuild: () => void;
  /** The saving's checks, the other sets and "Add to a clip set" */
  sets: ClipSetActions;
};

/** What the tab's fields were made for: the clip, its set and the selected item */
const getBuildKey = (ctx: AnimationEditorClipCtx) => {
  const editing = ctx.getEditing();
  const selected = ctx.getEdits()?.getSelected();
  return [
    ctx.getClip()?.key ?? '',
    editing?.setId ?? '',
    selected ? `${selected.lane}/${selected.item.id}` : '',
    ctx.sets.getDraftedKinds().join(),
  ].join('|');
};

/** Why nothing is edited, or the clip and its set */
const getStatus = (ctx: AnimationEditorClipCtx) => {
  const clip = ctx.getClip();
  if (!clip) return 'No clip shown: pick one in the Clips tab.';
  if (ctx.isCrossfading()) return 'A crossfade shows two clips: turn it off to edit one.';
  const editing = ctx.getEditing();
  if (!editing) return `${clip.name} is in no clip set.`;
  const state = ctx.hasDraft()
    ? 'edited, not saved (the Æ menu’s Save scene saves it)'
    : 'as its file has it';
  return `${clip.name} in ${editing.setId}: ${state}.`;
};

const getSpeedItems = (ctx: AnimationEditorClipCtx): DebuggerPaneItem[] => {
  const getSpeed = () => ctx.getEditing()?.values.speed ?? null;
  return [
    {
      label: 'Own speed',
      hint: "The set's speed for the clip, which a speed match takes over its root's (a sideways clip's feet)",
      kind: 'switch',
      default: false,
      disabled: () => !ctx.getEditing(),
      get: () => getSpeed() !== null,
      set: () => {},
      onChange: (value) =>
        ctx.getEdits()?.setSpeed(value === true ? ctx.getClip()?.speed ?? 0 : null),
    },
    {
      label: 'Speed',
      kind: 'number',
      min: 0,
      step: 0.01,
      unit: 'm/s',
      disabled: () => getSpeed() === null,
      get: () => getSpeed() ?? 0,
      set: () => {},
      onChange: (value) => ctx.getEdits()?.setSpeed(Number(value)),
    },
    {
      label: 'Root speed',
      readonly: true,
      get: () => {
        const clip = ctx.getClip();
        return clip ? `${clip.speed.toFixed(2)} m/s` : NONE;
      },
    },
  ];
};

/** The selected item's fields: each a gesture's change of it */
const getItemItems = (ctx: AnimationEditorClipCtx): DebuggerPaneItem[] => {
  const selected = () => ctx.getEdits()?.getSelected() ?? null;
  const is = (...kinds: SelectedMetadataItem['target']['kind'][]) => {
    const item = selected();
    return Boolean(item && kinds.includes(item.target.kind));
  };
  const edit = (patch: Parameters<MetadataEdits['editSelected']>[0], field: string) => {
    const error = ctx.getEdits()?.editSelected(patch, field);
    if (error) ctx.notify(error, true);
  };
  const getNotify = () => parseNotifyLabel(selected()?.item.label ?? '');
  const getFrameRate = () => ctx.getClip()?.frameRate || DEFAULT_FRAME_RATE;
  const time = (
    label: string,
    key: 'time' | 'end',
    hint: string,
    hidden: () => boolean
  ): DebuggerPaneItem => ({
    label,
    hint,
    kind: 'number',
    min: 0,
    max: ctx.getClip()?.duration ?? 0,
    step: 0.001,
    unit: 's',
    hidden,
    get: () => selected()?.item[key] ?? 0,
    set: () => {},
    onChange: (value) => edit({ [key]: Number(value) }, key),
  });
  return [
    {
      label: 'Selected',
      readonly: true,
      multiline: true,
      rows: 2,
      get: () => {
        const item = selected();
        if (!item) {
          return 'None: click one on the timeline. A double click on a lane (or Enter) adds one at the playhead, Alt + the arrows move it, Delete deletes it, F2 renames it.';
        }
        const noun = { markers: 'Marker', notifies: 'Notify', contacts: 'Contact' }[
          item.target.kind
        ];
        return item.target.kind === 'contacts'
          ? `${noun} of ${item.target.foot}`
          : `${noun} ${item.item.label ?? ''}`;
      },
    },
    {
      label: 'Name',
      kind: 'text',
      hidden: () => !is('markers', 'notifies'),
      get: () => (is('notifies') ? getNotify().name : selected()?.item.label ?? ''),
      set: () => {},
      onChange: (value) => {
        const name = String(value).trim();
        const label = is('notifies') ? formatNotifyLabel({ ...getNotify(), name }) : name;
        edit({ label }, 'name');
      },
    },
    time('Time', 'time', 'Seconds from the clip’s start; a contact’s start', () => !selected()),
    {
      label: 'Frame',
      readonly: true,
      hidden: () => !selected(),
      get: () => {
        const item = selected()?.item;
        return item ? String(Math.round(item.time * getFrameRate())) : NONE;
      },
    },
    time(
      'End',
      'end',
      'Where the foot lifts; before the start: across the loop’s end',
      () => !is('contacts')
    ),
    {
      label: 'Bone or role',
      hint: 'Where the notify happens (a footstep’s foot): a role resolves on any rig with a role map',
      kind: 'select',
      searchable: true,
      hidden: () => !is('notifies'),
      options: () => [{ label: '(none)', value: '' }, ...ctx.getBoneOptions()],
      get: () => getNotify().bone ?? '',
      set: () => {},
      onChange: (value) =>
        edit(
          {
            label: formatNotifyLabel({ name: getNotify().name, bone: String(value) || undefined }),
          },
          'bone'
        ),
    },
    {
      label: 'Min weight',
      hint: 'The clip’s weight it needs to be told: 0.5 keeps a clip fading out from stepping twice',
      kind: 'slider',
      min: 0,
      max: 1,
      step: 0.05,
      hidden: () => !is('notifies'),
      get: () => selected()?.item.minWeight ?? 0,
      set: () => {},
      onChange: (value) => edit({ minWeight: Number(value) || undefined }, 'minWeight'),
    },
    {
      label: 'Foot',
      hint: 'The bone or role it holds down: a role resolves on any rig with a role map',
      kind: 'select',
      searchable: true,
      hidden: () => !is('contacts'),
      options: () => ctx.getBoneOptions(),
      get: () => {
        const item = selected();
        return item?.target.kind === 'contacts' ? item.target.foot : '';
      },
      set: () => {},
      onChange: (value) => ctx.getEdits()?.setSelectedFoot(String(value)),
    },
    {
      type: 'button',
      title: 'Delete the item',
      disabled: () => !selected(),
      onClick: () => ctx.getEdits()?.deleteSelected(),
    },
  ];
};

/** The saving's checks: why the set can't be saved, a sync group the markers break */
const getCheckItems = ({ sets }: AnimationEditorClipCtx): DebuggerPaneItem[] => [
  {
    label: 'Not saveable',
    hint: 'What the gather would refuse in the set with these edits: the save leaves it out',
    readonly: true,
    multiline: true,
    rows: 3,
    hidden: () => sets.getSaveProblem() === null,
    get: () => sets.getSaveProblem() ?? '',
  },
  {
    label: 'Sync groups',
    hint: 'Groups whose map the markers no longer make: a graph playing the clip in a synced AnimState plays it as one cycle',
    readonly: true,
    multiline: true,
    rows: 3,
    hidden: () => !sets.getSyncWarnings().length,
    get: () => sets.getSyncWarnings().join('\n'),
  },
];

/** The other sets naming the clip: a clip's metadata is the clip's, so they should agree */
const getOtherSetItems = (ctx: AnimationEditorClipCtx): DebuggerPaneItem[] => {
  // The kinds to copy: those the shown set's draft holds when the tab was built (it's built again
  // when they change), then as picked (a set's other kinds may differ on purpose: the events
  // example's notifies name bones, not roles)
  const drafted = ctx.sets.getDraftedKinds();
  const picked = Object.fromEntries(
    METADATA_KINDS.map((kind) => [kind, drafted.includes(kind)])
  ) as Record<MetadataKind, boolean>;
  const getKinds = () => METADATA_KINDS.filter((kind) => picked[kind]);
  const getCopyTargets = () => {
    const kinds = getKinds();
    return ctx.sets
      .getDifferences()
      .filter((difference) => difference.kinds.some((kind) => kinds.includes(kind)));
  };
  return [
    getNoteItem(
      'A clip’s metadata is the clip’s: the first set a scene registers gives it, and another set’s is warned and ignored. Copy to them copies the kinds ticked (by default those edited here).'
    ),
    {
      label: 'Sets',
      readonly: true,
      multiline: true,
      rows: 2,
      get: () => {
        const differences = ctx.sets.getDifferences();
        if (!differences.length) return `Agree: ${ctx.sets.getOtherSetIds().join(', ')}`;
        return differences
          .map(({ setId, kinds }) => `${setId}: ${kinds.join(', ')} differ`)
          .join('\n');
      },
    },
    ...METADATA_KINDS.map(
      (kind): DebuggerPaneItem => ({
        label: `Copy ${KIND_LABELS[kind]}`,
        kind: 'checkbox',
        target: picked,
        key: kind,
      })
    ),
    {
      type: 'button',
      title: 'Copy to them',
      disabled: () => !getCopyTargets().length,
      onClick: () => {
        const copied = ctx.sets.copyToOthers(getKinds());
        ctx.notify(copied.length ? `Copied to ${copied.join(', ')}` : 'Nothing to copy', false);
      },
    },
  ];
};

/** "Add to a clip set" for a clip in none: a slot in a set's file, written at once */
const getAddItems = (ctx: AnimationEditorClipCtx): DebuggerPaneItem[] => {
  const clip = ctx.getClip();
  const add = { setId: ctx.sets.getAddTargets()[0]?.value ?? '', slot: toSlotName(clip?.name) };
  let isAdding = false;
  return [
    getNoteItem(
      'A slot naming the clip, written into the set’s file now (no draft): the page reloads with the clip in the set, its metadata then edited as any.'
    ),
    {
      label: 'Clip set',
      kind: 'select',
      searchable: true,
      options: () => ctx.sets.getAddTargets(),
      target: add,
      key: 'setId',
    },
    { label: 'Slot', kind: 'text', target: add, key: 'slot' },
    {
      type: 'button',
      title: 'Add to the clip set',
      disabled: () => isAdding || !add.setId,
      onClick: () => {
        isAdding = true;
        void ctx.sets.addToSetAsync(add.setId, add.slot.trim()).then((error) => {
          isAdding = false;
          ctx.notify(
            error ?? `Added to ${add.setId} as “${add.slot.trim()}”: the page reloads`,
            Boolean(error)
          );
        });
      },
    },
  ];
};

/** A clip's name as a slot's (`Walk_Fwd_Loop` → `walkFwdLoop`) */
const toSlotName = (name: string | undefined) => {
  const words = (name ?? '').split(/[^A-Za-z0-9]+/).filter(Boolean);
  return words
    .map((word, i) =>
      i ? word[0].toUpperCase() + word.slice(1) : word[0].toLowerCase() + word.slice(1)
    )
    .join('');
};

/** Why "Find the plants" can't run, null when it can */
const getFindPlantsReason = (ctx: AnimationEditorClipCtx) => {
  const edits = ctx.getEdits();
  return edits ? edits.getFindPlantsReason() : 'The editor is starting';
};

const getFindPlantsItems = (ctx: AnimationEditorClipCtx): DebuggerPaneItem[] => [
  getNoteItem(
    "Each foot's plants and contacts as findSyncMarkers.ts finds them, on this model's rig: the footL and footR markers, the footstep notifies at the feet's roles and the feet's contacts replaced, the rest kept. Test quality: check them on the curves."
  ),
  {
    label: 'Off',
    readonly: true,
    hidden: () => getFindPlantsReason(ctx) === null,
    get: () => getFindPlantsReason(ctx) ?? '',
  },
  {
    type: 'button',
    title: 'Find the plants',
    disabled: () => getFindPlantsReason(ctx) !== null,
    onClick: () => {
      const result = ctx.getEdits()?.findPlants();
      if (!result) return;
      if ('error' in result) ctx.notify(result.error, true);
      else ctx.notify(`${result.markers} plants and ${result.contacts} contacts found`, false);
    },
  },
];

/** The Clip tab's definition, its rows read from the context at each refresh. */
export const getClipTab = (ctx: AnimationEditorClipCtx): AnyDebuggerTabDef => {
  let builtFor: string | null = null;
  return {
    id: ANIMATION_EDITOR_CLIP_TAB_ID,
    title: 'Clip',
    icon: 'bone',
    uiLsKey: UI_LS_KEY,
    onRefresh: () => {
      if (builtFor !== null && getBuildKey(ctx) !== builtFor) {
        builtFor = null;
        // Not inside the refresh, which goes on to the fields
        queueMicrotask(ctx.rebuild);
      }
    },
    content: () => {
      builtFor = getBuildKey(ctx);
      return [
        {
          pane: true,
          content: [
            { label: 'Clip', readonly: true, multiline: true, rows: 2, get: () => getStatus(ctx) },
            ...getCheckItems(ctx),
            { type: 'folder', title: 'Speed', content: getSpeedItems(ctx) },
            { type: 'folder', title: 'Selected item', content: getItemItems(ctx) },
            { type: 'folder', title: 'Find the plants', content: getFindPlantsItems(ctx) },
            {
              type: 'folder',
              title: 'Other clip sets',
              hidden: () => !ctx.sets.getOtherSetIds().length,
              content: getOtherSetItems(ctx),
            },
            {
              type: 'folder',
              title: 'Add to a clip set',
              hidden: () => !ctx.sets.getAddTargets().length,
              content: getAddItems(ctx),
            },
          ],
        },
      ];
    },
  };
};

/** What the Clip tab's context is made of: the view's own. */
export type ClipTabDeps = {
  getUI: () => { metadata: Pick<EditorMetadata, 'getEditing'>; edits: MetadataEdits } | null;
  getClip: () => EditorClip | null;
  isCrossfading: () => boolean;
  /** The shown model's rig, null while none shows */
  getRig: () => AnimationRig | null;
  /** Its rig JSON's roles */
  getRoles: () => BoneRoleMap | undefined;
  notify: AnimationEditorClipCtx['notify'];
  rebuild: () => void;
} & Omit<ClipSetActionDeps, 'getEditing' | 'getClip'>;

/** The Clip tab's context from the view's parts: the bones' options are the rig JSON's roles the
 * model has (`LEFT_FOOT (foot_l)`), then its bones by name. */
export const getClipTabCtx = (deps: ClipTabDeps): AnimationEditorClipCtx => ({
  getEdits: () => deps.getUI()?.edits ?? null,
  getEditing: () => deps.getUI()?.metadata.getEditing() ?? null,
  getClip: deps.getClip,
  isCrossfading: deps.isCrossfading,
  hasDraft: () => {
    const editing = deps.getUI()?.metadata.getEditing();
    return Boolean(editing && hasClipDraft(editing.setId, editing.clip));
  },
  getBoneOptions: () => {
    const names = deps.getRig()?.names ?? [];
    const roles = Object.entries(deps.getRoles() ?? {}).filter(([, bone]) => names.includes(bone));
    return [
      ...roles.map(([role, bone]) => ({ label: `${role} (${bone})`, value: role })),
      ...names.map((name) => ({ label: name, value: name })),
    ];
  },
  notify: deps.notify,
  rebuild: deps.rebuild,
  sets: createClipSetActions({
    ...deps,
    getEditing: () => deps.getUI()?.metadata.getEditing() ?? null,
    getClip: () => (deps.isCrossfading() ? null : deps.getClip()),
  }),
});
