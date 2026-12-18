// p387 Phase 2 (section 3), N3, N8
/**
 * The animation editor's Clip set tab (`animEditorClipSet`, after Clip): a clip set's slots and
 * their editing, in the set's document draft (`editAsset`, one undo entry an edit, a drag one).
 * The set is the one picked here, else the clip shown's (the transport bar's), else the graph's
 * first; its `importId` ("Clips of": every clip kept, each reference written again); its draft's
 * rows; "New clip set…" (the new set this tab's pick). Its slots in a list with its search (a
 * slot, its clip or variants, a badge per kind of metadata its clips hold, the Clip tab's drafts
 * counted); the selected slot's name, its clip (the model's clips and its fitting libraries'), its
 * variants (added, weighted, removed: one left is a plain clip again), its removal; and "Add the
 * shown clip" (what the Clip tab's "Add to a clip set" wrote into the file, now a draft edit). A slot's clip keeps its metadata
 * while it's the same clip: the metadata is the clip's. The pure part is `_dbg__ClipSetEdit.ts`.
 */
import type { AnyDebuggerTabDef, DebuggerPaneItem } from '../../../../debug/DebuggerGUI';
import { getNoteItem } from '../../../../debug/_dbg__DebugWindowGrid';
import { createBadge } from '../../../../ui/components/Badge';
import { CMP } from '../../../../ui/core/CMP';
import { createList } from '../../../../ui/data/List';
import type { ClipSetDef, ClipSlotDef } from '../../graph/AnimGraphTypes';
import { toSlotName } from '../_dbg__ClipSetCreateForm';
import type {
  AnimationEditorData,
  EditorClip,
  EditorClipGroup,
  EditorClipRef,
} from './_dbg__AnimationEditorAssets';
import { editAsset, getAssetJson } from './_dbg__AnimationEditorAssetEdits';
import type { ClipSetTabState } from './_dbg__AnimationEditorStore';
import { getAssetDraftItems } from './_dbg__AssetDraftItems';
import type { ClipDrafts } from './_dbg__ClipDraft';
import { getSlotNameError } from './_dbg__ClipSetSave';
import {
  addVariant,
  getClipDefKinds,
  getNewSlotName,
  getSlotClipKeys,
  hasVariants,
  listSlotRows,
  listSlotVariants,
  removeVariant,
  renameSlot,
  setClipSetImport,
  setVariantClip,
  setVariantWeight,
  type SlotRow,
  toClipRef,
} from './_dbg__ClipSetEdit';
import { getDraftedClipSet } from './_dbg__SandboxData';
import styles from './AnimationEditor.module.scss';

export const ANIMATION_EDITOR_CLIP_SET_TAB_ID = 'animEditorClipSet';
const UI_LS_KEY = 'AEK_debugAnimEditorTabsUI';

export type AnimationEditorClipSetCtx = {
  /** The project's data, the drafts over it */
  getData: () => AnimationEditorData;
  /** The Clip tab's metadata drafts, which the slots' badges count */
  getDrafts: () => ClipDrafts;
  /** The model shown: a set's bare names without an `importId` are its */
  getModelId: () => string | null;
  /** The tab's saved picks, changed in place */
  getState: () => ClipSetTabState;
  /** Saves them */
  persist: () => void;
  /** The set the tab follows without a pick: the clip shown's, else the graph's first */
  getFollowedSetId: () => string | null;
  /** The model's clips by import: its own, then its fitting libraries' */
  getClipGroups: () => readonly EditorClipGroup[];
  /** The clip shown, null for none (a graph runs) */
  getShownClip: () => EditorClip | null;
  /** Opens the clip set's Create dialog, the new set this tab's pick */
  create: () => void;
  /** Tells the user: an edit that wasn't made, what was done */
  notify: (message: string, isError: boolean) => void;
  /** Refreshes the drawer */
  refresh: () => void;
};

/** The set the tab edits: its pick when the data has it, else the one it follows. */
export const getClipSetTabSetId = (ctx: AnimationEditorClipSetCtx) => {
  const { setId } = ctx.getState();
  const sets = ctx.getData().clipSets ?? {};
  if (setId && sets[setId]) return setId;
  const followed = ctx.getFollowedSetId();
  return followed && sets[followed] ? followed : null;
};

/** The set's document as edited, null without one */
const getSet = (ctx: AnimationEditorClipSetCtx) => {
  const id = getClipSetTabSetId(ctx);
  const doc = id && getAssetJson('clipSets', id);
  return id && doc ? { id, set: doc as unknown as ClipSetDef } : null;
};

/** The selected slot (its name and definition), null for none */
const getSlot = (ctx: AnimationEditorClipSetCtx) => {
  const found = getSet(ctx);
  const { slot } = ctx.getState();
  const def = found && slot !== null ? found.set.clips[slot] : undefined;
  return found && def !== undefined ? { ...found, slot: slot!, def } : null;
};

const getModelId = (ctx: AnimationEditorClipSetCtx) => ctx.getModelId() ?? '';

/** Writes into the set's draft, telling why when it can't */
const edit = (
  ctx: AnimationEditorClipSetCtx,
  path: (string | number)[],
  value: unknown,
  label: string,
  coalesceKey?: string
) => {
  const found = getSet(ctx);
  if (!found) return false;
  const error = editAsset({ type: 'clipSets', id: found.id, path, value, label, coalesceKey });
  if (error) ctx.notify(error, true);
  return error === null;
};

const selectSlot = (ctx: AnimationEditorClipSetCtx, slot: string | null) => {
  const state = ctx.getState();
  if (state.slot === slot) return;
  state.slot = slot;
  ctx.persist();
  ctx.refresh();
};

/** A clip key's clip (`importId/name`) */
const fromKey = (key: string): EditorClipRef => ({
  importId: key.slice(0, key.indexOf('/')),
  name: key.slice(key.indexOf('/') + 1),
});

/** The clips a slot can take: the model's and its fitting libraries', then those the slot names
 * that aren't (another model's). A clip in `bareImportId` (the set's import, its bare names) is
 * named alone, another with its import's title. */
export const getClipOptions = (
  groups: readonly EditorClipGroup[],
  current: readonly string[],
  bareImportId: string
): { label: string; value: string }[] => {
  const options = groups.flatMap(({ importId, title, clips }) =>
    clips.map(({ key, name }) => ({
      label: importId === bareImportId ? name : `${name} (${title})`,
      value: key,
    }))
  );
  const known = new Set(options.map(({ value }) => value));
  return [
    ...options,
    ...current
      .filter((key) => !known.has(key))
      .map((key) => ({ label: `${key} (not this model’s)`, value: key })),
  ];
};

/** The set's pick and its own fields: the set, its clips' import, its draft, "New clip set…" */
const getSetItems = (ctx: AnimationEditorClipSetCtx): DebuggerPaneItem[] => [
  {
    label: 'Clip set',
    hint: 'The set edited here; “Follow” takes the clip shown’s (the transport bar’s), else the graph’s first',
    kind: 'select',
    searchable: true,
    options: () => [
      { label: `Follow: ${ctx.getFollowedSetId() ?? 'none'}`, value: '' },
      ...Object.keys(ctx.getData().clipSets ?? {}).map((id) => ({ label: id, value: id })),
    ],
    get: () => ctx.getState().setId ?? '',
    set: () => {},
    onChange: (value) => {
      const state = ctx.getState();
      state.setId = String(value) || null;
      state.slot = null;
      ctx.persist();
      ctx.refresh();
    },
  },
  {
    label: 'Clips of',
    hint: 'The import its bare clip names are in (a library); without one the model’s own. A change keeps every slot’s clip: each name is written again',
    kind: 'select',
    searchable: true,
    disabled: () => !getSet(ctx),
    options: () => [
      { label: 'None: the model’s own', value: '' },
      ...Object.values(ctx.getData().importedAssets ?? {})
        .filter((asset) => asset.__animation?.clips.length)
        .map(({ id }) => ({ label: id, value: id })),
    ],
    get: () => getSet(ctx)?.set.importId ?? '',
    set: () => {},
    onChange: (value) => {
      const found = getSet(ctx);
      if (!found) return;
      const importId = String(value) || undefined;
      const doc = setClipSetImport(
        found.set as unknown as Record<string, unknown>,
        importId,
        getModelId(ctx)
      );
      edit(ctx, [], doc, `clips of ${importId ?? 'the model'}`);
    },
  },
  ...getAssetDraftItems(() => {
    const id = getClipSetTabSetId(ctx);
    return id ? { type: 'clipSets', id } : null;
  }),
  { type: 'button', title: 'New clip set…', onClick: ctx.create },
];

/** A slot's row: its name and clip, a badge per kind of metadata */
const renderSlot = ({ slot, text, kinds }: SlotRow) => {
  const row = CMP({ class: styles.clip });
  row.add({ tag: 'span', class: styles.clipName, text: slot });
  row.add({ tag: 'span', class: styles.clipFigures, text });
  if (kinds.length) {
    const badges = row.add({ tag: 'span', class: styles.clipSets });
    for (const kind of kinds) badges.add(createBadge({ label: kind, tone: 'info' }).cmp);
  }
  return row;
};

/** The slots' list and its refresh: its rows the set's with the Clip tab's drafts over it */
const createSlotList = (ctx: AnimationEditorClipSetCtx) => {
  const root = CMP({ class: styles.sandboxSets });
  const getRows = () => {
    const found = getSet(ctx);
    if (!found) return [];
    const set = getDraftedClipSet(found.set, ctx.getDrafts()[found.id]);
    return listSlotRows(set, getModelId(ctx));
  };
  const list = createList<SlotRow>({
    heading: 'Slots',
    headingLevel: 4,
    items: getRows,
    getKey: ({ slot }) => slot,
    title: ({ slot }) => slot,
    render: renderSlot,
    selection: 'single',
    onSelectionChange: ([slot]) => selectSlot(ctx, slot ?? null),
    filter: {
      field: true,
      fieldLabel: 'Filter the slots by name or clip',
      placeholder: 'Filter by slot or clip',
      query: ctx.getState().filter,
      match: ({ slot, text }, query) =>
        `${slot}\n${text}`.toLowerCase().includes(query.trim().toLowerCase()),
      onQueryChange: (query) => {
        ctx.getState().filter = query;
        ctx.persist();
      },
    },
    empty: 'No slots.',
  });
  root.add(list.cmp);
  const refresh = () => {
    list.refresh();
    const slot = getSlot(ctx)?.slot;
    const keys = slot === undefined ? [] : [slot];
    if (list.getSelected().join() !== keys.join()) list.setSelected(keys);
  };
  refresh();
  return { root, refresh };
};

/** "Add the shown clip": a slot naming it, named after it, selected */
const getAddItems = (ctx: AnimationEditorClipSetCtx): DebuggerPaneItem[] => {
  const getOffReason = () => {
    if (!getSet(ctx)) return 'No clip set: pick one, or make one';
    return ctx.getShownClip() ? null : 'No clip shown: pick one in the Clips tab';
  };
  return [
    {
      type: 'button',
      title: 'Add the shown clip',
      disabled: () => getOffReason() !== null,
      onClick: () => {
        const found = getSet(ctx);
        const clip = ctx.getShownClip();
        if (!found || !clip) return;
        const slot = getNewSlotName(found.set.clips, toSlotName(clip.name));
        const clips = { ...found.set.clips, [slot]: toClipRef(found.set, clip) };
        if (edit(ctx, ['clips'], clips, `add ${slot}`)) {
          ctx.getState().slot = slot;
          ctx.persist();
          ctx.notify(`${clip.name} is the slot “${slot}” of ${found.id}`, false);
        }
      },
    },
    {
      label: 'Off',
      readonly: true,
      interval: 'refresh',
      hidden: () => getOffReason() === null,
      get: () => getOffReason() ?? '',
    },
  ];
};

/** The selected slot's variants: a list whose selection is the variant the fields edit */
const getVariantListItem = (
  ctx: AnimationEditorClipSetCtx,
  variant: { index: number }
): DebuggerPaneItem => ({
  type: 'custom',
  build: (container) => {
    const box = CMP({ class: styles.sockets });
    type Row = { key: string; name: string; share: string };
    const getRows = (): Row[] => {
      const found = getSlot(ctx);
      if (!found || !hasVariants(found.def)) return [];
      const keys = getSlotClipKeys(found.def, found.set, getModelId(ctx));
      const weights = listSlotVariants(found.def).map(({ weight = 1 }) => weight);
      const sum = weights.reduce((total, weight) => total + weight, 0);
      return keys.map((key, i) => ({
        key: String(i),
        name: fromKey(key).name,
        share: `weight ${weights[i]} · ${Math.round((weights[i] / sum) * 100)} %`,
      }));
    };
    const list = createList<Row>({
      items: getRows,
      getKey: ({ key }) => key,
      title: ({ name }) => name,
      description: ({ share }) => share,
      label: 'Variants',
      selection: 'single',
      onSelectionChange: ([key]) => {
        variant.index = key === undefined ? 0 : Number(key);
        ctx.refresh();
      },
      empty: 'One clip: no variants.',
    });
    box.add(list.cmp);
    container.add(box);
    return () => {
      list.refresh();
      const count = getRows().length;
      if (variant.index >= count) variant.index = Math.max(0, count - 1);
      const keys = count ? [String(variant.index)] : [];
      if (list.getSelected().join() !== keys.join()) list.setSelected(keys);
    };
  },
});

/** The selected slot's fields: its name, its clip, its variants, its removal */
const getSlotItems = (ctx: AnimationEditorClipSetCtx): DebuggerPaneItem[] => {
  /** The variant the fields edit (0: a slot of one clip's) */
  const variant = { index: 0 };
  const isOff = () => !getSlot(ctx);
  const isOne = () => {
    const found = getSlot(ctx);
    return !found || !hasVariants(found.def);
  };
  /** Writes the selected slot's definition */
  const setDef = (def: ClipSlotDef | null, label: string, coalesceKey?: string) => {
    const found = getSlot(ctx);
    if (found && def) edit(ctx, ['clips', found.slot], def, `${found.slot} ${label}`, coalesceKey);
  };
  return [
    {
      label: 'Slot',
      kind: 'text',
      hint: 'What the graphs name it by: renaming it doesn’t rename it there (a graph lacking a slot is the sandbox’s problem)',
      disabled: isOff,
      get: () => getSlot(ctx)?.slot ?? '',
      set: () => {},
      onChange: (value, { last }) => {
        const found = getSlot(ctx);
        const next = String(value).trim();
        if (!last || !found || next === found.slot) return;
        const error = getSlotNameError(found.set as unknown as Record<string, unknown>, next);
        if (error) {
          ctx.notify(error, true);
          return;
        }
        const clips = renameSlot(found.set.clips, found.slot, next);
        if (edit(ctx, ['clips'], clips, `rename ${found.slot} to ${next}`)) selectSlot(ctx, next);
      },
    },
    getVariantListItem(ctx, variant),
    {
      label: 'Clip',
      hint: 'The model’s clips and those of the libraries that fit its rig. Its metadata stays while the clip does: it’s the clip’s',
      kind: 'select',
      searchable: true,
      disabled: isOff,
      options: () => {
        const found = getSlot(ctx);
        const keys = found ? getSlotClipKeys(found.def, found.set, getModelId(ctx)) : [];
        return getClipOptions(ctx.getClipGroups(), keys, found?.set.importId ?? getModelId(ctx));
      },
      get: () => {
        const found = getSlot(ctx);
        return found
          ? getSlotClipKeys(found.def, found.set, getModelId(ctx))[variant.index] ?? ''
          : '';
      },
      set: () => {},
      onChange: (value) => {
        const found = getSlot(ctx);
        if (!found || !value) return;
        const clip = fromKey(String(value));
        const def = setVariantClip(found.def, variant.index, clip, found.set, getModelId(ctx));
        setDef(def, `clip ${clip.name}`);
      },
    },
    {
      label: 'Weight',
      hint: 'How often it’s drawn among the variants: its share of their weights',
      kind: 'number',
      min: 0.01,
      step: 0.1,
      default: 1,
      hidden: isOne,
      get: () => {
        const found = getSlot(ctx);
        return found ? listSlotVariants(found.def)[variant.index]?.weight ?? 1 : 1;
      },
      set: () => {},
      onChange: (value) => {
        const found = getSlot(ctx);
        const weight = Number(value);
        if (!found || !(weight > 0)) return;
        setDef(setVariantWeight(found.def, variant.index, weight), 'weight', 'variant.weight');
      },
    },
    {
      label: 'Its metadata',
      hint: 'What the clip holds in this set (the Clip tab edits it)',
      readonly: true,
      interval: 'refresh',
      hidden: isOff,
      get: () => {
        const found = getSlot(ctx);
        const def = found && listSlotVariants(found.def)[variant.index]?.clip;
        const kinds = def ? getClipDefKinds(def) : [];
        return kinds.length ? kinds.join(', ') : 'None';
      },
    },
    {
      type: 'button',
      title: 'Add a variant',
      disabled: isOff,
      onClick: () => {
        const found = getSlot(ctx);
        if (!found) return;
        const keys = getSlotClipKeys(found.def, found.set, getModelId(ctx));
        const shown = ctx.getShownClip();
        // The clip shown when the slot hasn't it, else another of the selected variant's clip
        const clip = shown && !keys.includes(shown.key) ? shown : fromKey(keys[variant.index]);
        const def = addVariant(found.def, clip, found.set);
        variant.index = keys.length;
        setDef(def, `variant ${clip.name}`);
      },
    },
    {
      type: 'button',
      title: 'Remove the variant',
      hidden: isOne,
      onClick: () => {
        const found = getSlot(ctx);
        const def = found && removeVariant(found.def, variant.index);
        if (!def) return;
        variant.index = Math.max(0, variant.index - 1);
        setDef(def, 'variant removed');
      },
    },
    {
      type: 'button',
      title: 'Remove the slot',
      disabled: isOff,
      onClick: () => {
        const found = getSlot(ctx);
        if (!found) return;
        const { [found.slot]: _, ...clips } = found.set.clips;
        if (edit(ctx, ['clips'], clips, `remove ${found.slot}`)) selectSlot(ctx, null);
      },
    },
  ];
};

/** The Clip set tab's definition, its rows read from the context at each refresh. */
export const getClipSetTab = (ctx: AnimationEditorClipSetCtx): AnyDebuggerTabDef => {
  let refreshList = () => {};
  return {
    id: ANIMATION_EDITOR_CLIP_SET_TAB_ID,
    title: 'Clip set',
    icon: 'cameraReels',
    uiLsKey: UI_LS_KEY,
    onRefresh: () => refreshList(),
    content: () => {
      const list = createSlotList(ctx);
      refreshList = list.refresh;
      return [
        {
          pane: true,
          content: [
            ...getSetItems(ctx),
            getNoteItem(
              'A graph’s slot takes its clip from the last of the instance’s sets that fills it. A clip’s metadata (the Clip tab’s) is the clip’s, wherever a set names it.'
            ),
          ],
        },
        list.root,
        {
          pane: true,
          content: [
            ...getAddItems(ctx),
            { type: 'folder', title: 'Selected slot', content: getSlotItems(ctx) },
          ],
        },
      ];
    },
    // The list of a tab that's gone
    onOpen: () => () => (refreshList = () => {}),
  };
};
