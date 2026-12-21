// p387 Phase 3 (section 4)
/**
 * The Skeleton tab's Bone mask folder: a mask of the graph the Graph data tab edits, painted on
 * the bone tree. The mask is the Graph data tab's selected one (its list's selection, so both tabs
 * agree); the selected bone's weight in it (its own entry's, else where it's from: "0.6 from
 * spine_02"), set on its own entry or on a new one for it (`setBoneWeight`), whether its entry
 * reaches its children, by role or by name, and its removal; the entries in order (a later one
 * overrides an earlier one's subtree: Alt + the arrows or a drag reorder them), a row's selection
 * the selected bone's own entry, so a joint picked on the stage selects its row; and the colours'
 * legend. While the folder is open (and its tab shown) the stage's skeleton is in the mask's
 * colours. Each edit is the mask's whole array in the graph's draft (one undo entry, a drag one).
 * The pure part is `_dbg__MaskEdit.ts`.
 */
import { getNoteItem } from '../../../../debug/_dbg__DebugWindowGrid';
import type { DebuggerPaneFolder, DebuggerPaneItem } from '../../../../debug/DebuggerGUI';
import { CMP } from '../../../../ui/core/CMP';
import { createList } from '../../../../ui/data/List';
import { createListReorder } from '../../../../ui/data/Reorder';
import type {
  AnimGraphDef,
  BoneMaskDef,
  BoneMaskEntry,
  BoneRoleMap,
} from '../../graph/AnimGraphTypes';
import type { EditorBone } from './_dbg__AnimationEditorBones';
import { getMaskLegendItem, getMaskOptionLabel } from './_dbg__AnimationEditorMaskItems';
import { moveItem } from './_dbg__GraphEdit';
import {
  describeBoneWeight,
  describeEntry,
  getOwnEntryIndex,
  type MaskRig,
  removeEntry,
  resolveMask,
  type ResolvedMask,
  setBoneWeight,
  setEntryChildren,
  setEntryTarget,
} from './_dbg__MaskEdit';
import { getBoneRole } from './_dbg__RigEdit';
import styles from './AnimationEditor.module.scss';

/** What the folder reads and does through the view. */
export type BoneMaskItemsCtx = {
  /** The graph's id: the Graph data tab's (its pick, else the sandbox's), null without one */
  getGraphId: () => string | null;
  /** That graph's document as edited, null without one */
  getGraph: () => Pick<AnimGraphDef, 'masks' | 'layers'> | null;
  /** The mask edited: the Graph data tab's selected one, else the graph's first; null for none */
  getMaskName: () => string | null;
  /** Makes a mask the edited one (the Graph data tab's selection) */
  selectMask: (name: string) => void;
  /** Writes a mask's whole array into the graph's draft; false when it wasn't (told) */
  editMask: (name: string, mask: BoneMaskEntry[], label: string, coalesceKey?: string) => boolean;
  /** The shown model's rig, null without a model */
  getRig: () => MaskRig | null;
  /** Its rig JSON's roles as edited */
  getRoles: () => BoneRoleMap | undefined;
  /** The bone selected in the tree or on the stage */
  getSelectedBone: () => EditorBone | null;
  /** Selects a bone by its index in the rig */
  selectBone: (index: number) => void;
  /** The weights the skeleton is coloured by, null for none */
  getWeights: () => ArrayLike<number> | null;
  /** Tells the user: an edit that wasn't made */
  notify: (message: string, isError: boolean) => void;
};

const NONE = '–';
/** A weight field's step */
const WEIGHT_STEP = 0.05;

/** The mask edited and the model's rig, read together: null when one is missing */
const createMaskReader = (ctx: BoneMaskItemsCtx) => {
  // The last resolve, kept while its inputs are the same objects (every refresh reads it)
  let last: {
    mask: BoneMaskDef;
    rig: MaskRig;
    roles: BoneRoleMap | undefined;
    resolved: ResolvedMask;
  } | null = null;
  const getMask = () => {
    const name = ctx.getMaskName();
    const mask = name === null ? undefined : ctx.getGraph()?.masks?.[name];
    return name !== null && mask ? { name, mask } : null;
  };
  const read = () => {
    const found = getMask();
    const rig = ctx.getRig();
    if (!found || !rig) return null;
    const roles = ctx.getRoles();
    if (last?.mask !== found.mask || last.rig !== rig || last.roles !== roles) {
      last = { mask: found.mask, rig, roles, resolved: resolveMask(found.mask, rig, roles) };
    }
    return { ...found, rig, roles, resolved: last.resolved };
  };
  /** The selected bone in it, with its own entry's index */
  const readBone = () => {
    const at = read();
    const bone = ctx.getSelectedBone();
    if (!at || !bone || bone.index >= at.rig.names.length) return null;
    return { ...at, bone, own: getOwnEntryIndex(at.resolved, bone.index) };
  };
  return { getMask, read, readBone };
};

type MaskReader = ReturnType<typeof createMaskReader>;

/** Why there's nothing to paint, '' when there is */
const getOffNote = (ctx: BoneMaskItemsCtx, reader: MaskReader) => {
  const id = ctx.getGraphId();
  if (!id) return 'No graph: pick one in the Graph data tab, or run one in the Graph tab.';
  if (!Object.keys(ctx.getGraph()?.masks ?? {}).length) {
    return `${id} has no Bone masks: add one in the Graph data tab.`;
  }
  if (!ctx.getRig()) return 'No model on the stage.';
  return reader.getMask() ? '' : 'Pick a mask.';
};

/** The selected bone's rows: its weight, its entry's reach and target, the entry's removal */
const getBoneItems = (ctx: BoneMaskItemsCtx, reader: MaskReader): DebuggerPaneItem[] => {
  const write = (mask: BoneMaskEntry[], label: string, coalesceKey?: string) => {
    const at = reader.read();
    if (at) ctx.editMask(at.name, mask, `${at.name}: ${label}`, coalesceKey);
  };
  const noOwn = () => (reader.readBone()?.own ?? -1) < 0;
  return [
    {
      label: 'Bone',
      readonly: true,
      interval: 'refresh',
      get: () => ctx.getSelectedBone()?.name ?? 'None: pick one in the tree or on the stage',
    },
    {
      label: 'From',
      hint: 'Where its weight is from: its own entry, an entry above it, or none',
      readonly: true,
      interval: 'refresh',
      get: () => {
        const at = reader.readBone();
        return at ? describeBoneWeight(at.resolved, at.rig, at.bone.index) : NONE;
      },
    },
    {
      label: 'Weight',
      hint: 'Set on its own entry, else on a new one for it and the bones below it that share its weight',
      kind: 'slider',
      min: 0,
      max: 1,
      step: WEIGHT_STEP,
      disabled: () => !reader.readBone(),
      get: () => {
        const at = reader.readBone();
        return at ? at.resolved.weights[at.bone.index] : 0;
      },
      set: () => {},
      onChange: (value) => {
        const at = reader.readBone();
        if (!at) return;
        const { bone } = at;
        const role = getBoneRole(at.roles, bone.name);
        const weight = Math.round(Number(value) * 1000) / 1000;
        if (at.own >= 0 && at.mask[at.own].weight === weight) return;
        const next = setBoneWeight(
          at.mask,
          at.resolved,
          { index: bone.index, name: bone.name, role },
          weight
        );
        write(next, `${bone.name} at ${weight}`, `boneMask.${at.name}.${bone.name}`);
      },
    },
    {
      label: 'Its children too',
      hint: 'Whether its entry gives the bones below it its weight (a later entry still overrides)',
      kind: 'switch',
      disabled: noOwn,
      get: () => {
        const at = reader.readBone();
        return !at || at.own < 0 || at.mask[at.own].children !== false;
      },
      set: () => {},
      onChange: (value) => {
        const at = reader.readBone();
        if (!at || at.own < 0) return;
        const children = value === true;
        const label = `${at.bone.name} ${children ? 'and its children' : 'alone'}`;
        write(setEntryChildren(at.mask, at.own, children), label);
      },
    },
    {
      label: 'By',
      hint: 'Its entry names it by role (it follows the role onto another rig’s bone) or by name',
      kind: 'select',
      options: () => {
        const at = reader.readBone();
        if (!at) return [{ label: NONE, value: '' }];
        const role =
          (at.own >= 0 ? at.mask[at.own].role : undefined) ?? getBoneRole(at.roles, at.bone.name);
        return [
          ...(role ? [{ label: `Role: ${role}`, value: 'role' }] : []),
          { label: `Name: ${at.bone.name}`, value: 'bone' },
        ];
      },
      disabled: () => {
        const at = reader.readBone();
        return !at || at.own < 0 || !getBoneRole(at.roles, at.bone.name);
      },
      get: () => {
        const at = reader.readBone();
        if (!at || at.own < 0) return '';
        return at.mask[at.own].role !== undefined ? 'role' : 'bone';
      },
      set: () => {},
      onChange: (value) => {
        const at = reader.readBone();
        const role = at && getBoneRole(at.roles, at.bone.name);
        if (!at || at.own < 0) return;
        const target = value === 'role' && role ? { role } : { bone: at.bone.name };
        write(setEntryTarget(at.mask, at.own, target), `${at.bone.name} by ${String(value)}`);
      },
    },
    {
      type: 'button',
      title: 'Remove its entry',
      disabled: noOwn,
      onClick: () => {
        const at = reader.readBone();
        if (at && at.own >= 0) write(removeEntry(at.mask, at.own), `remove ${at.bone.name}`);
      },
    },
  ];
};

type EntryRow = { key: string; index: number; entry: BoneMaskEntry };

/** The mask's entries in order: a row's selection the selected bone's own entry */
const getEntryListItem = (ctx: BoneMaskItemsCtx, reader: MaskReader): DebuggerPaneItem => ({
  type: 'custom',
  build: (container) => {
    const box = CMP({ class: styles.sockets });
    const getRows = (): EntryRow[] =>
      (reader.getMask()?.mask ?? []).map((entry, index) => ({ key: String(index), index, entry }));
    const getSelectedKeys = () => {
      const own = reader.readBone()?.own ?? -1;
      return own >= 0 ? [String(own)] : [];
    };
    const list = createList<EntryRow>({
      items: getRows,
      getKey: ({ key }) => key,
      title: ({ entry, index }) => {
        const at = reader.read();
        return describeEntry(entry, at?.rig ?? null, at?.resolved.entryBones[index] ?? -1).title;
      },
      description: ({ entry, index }) => {
        const at = reader.read();
        const bone = at?.resolved.entryBones[index] ?? -1;
        return describeEntry(entry, at?.rig ?? null, bone).description;
      },
      label: 'Entries, a later one over an earlier one',
      selection: 'single',
      selected: getSelectedKeys(),
      onSelectionChange: ([key]) => {
        if (key === undefined) return;
        const bone = reader.read()?.resolved.entryBones[Number(key)] ?? -1;
        if (bone >= 0) ctx.selectBone(bone);
        else ctx.notify('The model’s rig has no bone for this entry', true);
      },
      reorder: createListReorder({
        onReorder: ({ from, to }) => {
          const at = reader.read();
          if (!at) return;
          ctx.editMask(at.name, moveItem(at.mask, from, to), `${at.name}: move an entry`);
        },
      }),
      empty: 'No entries: every bone at 0.',
    });
    box.add(list.cmp);
    container.add(box);
    return () => {
      list.refresh();
      const keys = getSelectedKeys();
      if (list.getSelected().join() !== keys.join()) list.setSelected(keys);
    };
  },
});

/**
 * The Bone mask folder (see the file comment); `onExpandedChange` hears it open and close (the
 * skeleton is coloured while it's open).
 */
export const getBoneMaskFolder = (
  ctx: BoneMaskItemsCtx,
  onExpandedChange: (isOpen: boolean) => void
): DebuggerPaneFolder => {
  const reader = createMaskReader(ctx);
  return {
    type: 'folder',
    id: 'boneMask',
    title: 'Bone mask',
    expanded: false,
    onExpandedChange,
    content: [
      getNoteItem(() => getOffNote(ctx, reader)),
      {
        label: 'Graph',
        hint: 'The Graph data tab’s graph: its pick, else the Graph tab’s',
        readonly: true,
        interval: 'refresh',
        get: () => ctx.getGraphId() ?? NONE,
      },
      {
        label: 'Mask',
        hint: 'The Graph data tab’s selected one: added, renamed and removed there',
        kind: 'select',
        searchable: true,
        options: () => {
          const graph = ctx.getGraph();
          return Object.keys(graph?.masks ?? {}).map((name) => ({
            label: getMaskOptionLabel(graph!, name),
            value: name,
          }));
        },
        disabled: () => !reader.getMask(),
        get: () => ctx.getMaskName() ?? '',
        set: () => {},
        onChange: (value) => {
          if (value) ctx.selectMask(String(value));
        },
      },
      ...getBoneItems(ctx, reader),
      getEntryListItem(ctx, reader),
      getMaskLegendItem(ctx.getWeights),
    ],
  };
};
