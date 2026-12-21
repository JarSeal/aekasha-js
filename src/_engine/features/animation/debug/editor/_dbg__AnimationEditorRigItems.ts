// p387 Phase 2 (section 2)
/**
 * The Skeleton tab's editing of the model's rig JSON (its document draft, `editAsset`): the rig's
 * draft rows and "Find roles by name" (the roles its bones' names give that it lacks, one entry),
 * the selected bone's role, and its sockets: a list of them (its selection is the item at a
 * socket's, so the item shows at the socket edited), "Add at the selected bone", and the selected
 * one's name, place (a role or a bone), position, rotation in degrees and scale, and its removal.
 * Each field's drag is one undo entry. The pure part is `_dbg__RigEdit.ts`.
 */
import type { DebuggerPaneItem } from '../../../../debug/DebuggerGUI';
import { CMP } from '../../../../ui/core/CMP';
import { createList } from '../../../../ui/data/List';
import type { RigSocketDef } from '../../AnimationTypes';
import type { BoneRole } from '../../graph/AnimGraphTypes';
import type { SceneRigDef } from '../../AnimationSchema';
import type { GuessBone } from '../_dbg__GuessBoneRoles';
import { editAsset } from './_dbg__AnimationEditorAssetEdits';
import type { EditorBone } from './_dbg__AnimationEditorBones';
import { getAssetDraftItems } from './_dbg__AssetDraftItems';
import {
  createSocketAt,
  findMissingRoles,
  getBoneRole,
  getBoneRoles,
  getNewSocketName,
  getRoleOptions,
  getSocketBaseName,
  getSocketBone,
  getSocketNameError,
  getSocketTarget,
  getSocketTargetOptions,
  renameSocket,
  setBoneRole,
  setSocketTarget,
} from './_dbg__RigEdit';
import styles from './AnimationEditor.module.scss';

/** What the rig's items read of the view. */
export type RigItemsCtx = {
  /** The model's rig as edited (its draft over its file), undefined without one */
  getRig: () => SceneRigDef | undefined;
  /** The model's bones by name and depth, from its import's animation manifest */
  getManifestBones: () => readonly GuessBone[];
  /** The model's bone names, in its rig's order */
  getBoneNames: () => readonly string[];
  /** The bone selected in the tree or on the stage */
  getSelectedBone: () => EditorBone | null;
  /** The socket edited (the item's), null for none */
  getSocket: () => string | null;
  /** Makes a socket the edited one (and the item's) */
  selectSocket: (name: string | null) => void;
  /** Tells the user: an edit that wasn't made, what a search found */
  notify: (message: string, isError: boolean) => void;
};

const ZERO = { x: 0, y: 0, z: 0 };

/** Writes into the rig's draft, telling why when it can't */
const edit = (
  ctx: RigItemsCtx,
  path: (string | number)[],
  value: unknown,
  label: string,
  coalesceKey?: string
) => {
  const rig = ctx.getRig();
  if (!rig) return;
  const error = editAsset({ type: 'rigs', id: rig.id, path, value, label, coalesceKey });
  if (error) ctx.notify(error, true);
};

/** The rig's draft rows and "Find roles by name": after the Rig row. */
export const getRigDraftItems = (ctx: RigItemsCtx): DebuggerPaneItem[] => [
  ...getAssetDraftItems(() => {
    const rig = ctx.getRig();
    return rig ? { type: 'rigs', id: rig.id } : null;
  }),
  {
    type: 'button',
    title: 'Find roles by name',
    hidden: () => !ctx.getRig(),
    onClick: () => {
      const roles = ctx.getRig()?.roles;
      const found = findMissingRoles(roles, ctx.getManifestBones());
      const names = Object.keys(found);
      if (!names.length) {
        ctx.notify('No role to add: each one its bones’ names give has a bone', false);
        return;
      }
      edit(ctx, ['roles'], { ...roles, ...found }, `find ${names.length} roles`);
      ctx.notify(`Found ${names.length}: ${names.join(', ')}`, false);
    },
  },
];

/** The selected bone's role: a select of every role, one a bone. */
export const getBoneRoleItems = (ctx: RigItemsCtx): DebuggerPaneItem[] => {
  const getBone = () => ctx.getSelectedBone();
  return [
    {
      label: 'Role',
      hint: 'Its humanoid role in the rig JSON: one a bone; picking one another bone has moves it here',
      kind: 'select',
      searchable: true,
      options: () => getRoleOptions(ctx.getRig()?.roles),
      disabled: () => !ctx.getRig() || !getBone(),
      get: () => {
        const bone = getBone();
        return (bone && getBoneRole(ctx.getRig()?.roles, bone.name)) ?? '';
      },
      set: () => {},
      onChange: (value) => {
        const bone = getBone();
        const rig = ctx.getRig();
        if (!bone || !rig) return;
        const role = (value || null) as BoneRole | null;
        const roles = setBoneRole(rig.roles, bone.name, role);
        edit(
          ctx,
          ['roles'],
          roles,
          role ? `${bone.name} as ${role}` : `${bone.name} without a role`
        );
      },
    },
    {
      label: 'Roles',
      hint: 'A bone with several roles: picking one keeps it alone',
      readonly: true,
      interval: 'refresh',
      hidden: () => {
        const bone = getBone();
        return !bone || getBoneRoles(ctx.getRig()?.roles, bone.name).length < 2;
      },
      get: () => {
        const bone = getBone();
        return bone ? getBoneRoles(ctx.getRig()?.roles, bone.name).join(', ') : '';
      },
    },
  ];
};

type SocketRow = { name: string; def: RigSocketDef };

/** The rig's sockets as the list's rows */
const getSocketRows = (ctx: RigItemsCtx): SocketRow[] =>
  Object.entries(ctx.getRig()?.sockets ?? {}).map(([name, def]) => ({ name, def }));

/** The sockets' list: its selection the edited socket */
const getSocketListItem = (ctx: RigItemsCtx): DebuggerPaneItem => ({
  type: 'custom',
  build: (container) => {
    const box = CMP({ class: styles.sockets });
    const list = createList<SocketRow>({
      items: () => getSocketRows(ctx),
      getKey: ({ name }) => name,
      title: ({ name }) => name,
      description: ({ def }) => {
        const bone = getSocketBone(ctx.getRig()?.roles, def);
        const at = def.bone ?? def.role ?? '';
        return bone === null
          ? `${at}: the rig has no bone for it`
          : bone === at
            ? at
            : `${at} · ${bone}`;
      },
      label: 'Sockets',
      selection: 'single',
      onSelectionChange: ([name]) => ctx.selectSocket(name ?? null),
      empty: 'No sockets.',
    });
    box.add(list.cmp);
    container.add(box);
    return () => {
      list.refresh();
      const name = ctx.getSocket();
      const keys = name && ctx.getRig()?.sockets?.[name] ? [name] : [];
      if (list.getSelected().join() !== keys.join()) list.setSelected(keys);
    };
  },
});

/** The edited socket's fields */
const getSocketFieldItems = (ctx: RigItemsCtx): DebuggerPaneItem[] => {
  const getName = () => {
    const name = ctx.getSocket();
    return name && ctx.getRig()?.sockets?.[name] ? name : null;
  };
  const getDef = () => {
    const name = getName();
    return name ? ctx.getRig()!.sockets![name] : null;
  };
  const isOff = () => !getDef();
  /** A socket's field: its key's value at a path, a drag one entry */
  const setPart = (key: keyof RigSocketDef, value: unknown, label: string) => {
    const name = getName();
    if (name) edit(ctx, ['sockets', name, key], value, `${name} ${label}`, `socket.${key}`);
  };
  return [
    {
      label: 'Name',
      kind: 'text',
      hint: 'What attachToBone’s socket and the code name it by: renaming it doesn’t change them',
      disabled: isOff,
      get: () => getName() ?? '',
      set: () => {},
      onChange: (value, { last }) => {
        const name = getName();
        const rig = ctx.getRig();
        const next = String(value).trim();
        if (!last || !name || !rig?.sockets || next === name) return;
        const error = getSocketNameError(rig.sockets, next, name);
        if (error) {
          ctx.notify(error, true);
          return;
        }
        edit(ctx, ['sockets'], renameSocket(rig.sockets, name, next), `rename ${name} to ${next}`);
        ctx.selectSocket(next);
      },
    },
    {
      label: 'On',
      hint: 'Its bone by role (it follows the role onto another rig’s bone) or by name',
      kind: 'select',
      searchable: true,
      options: () => getSocketTargetOptions(ctx.getRig()?.roles, ctx.getBoneNames()),
      disabled: isOff,
      get: () => {
        const def = getDef();
        return def ? getSocketTarget(def) : '';
      },
      set: () => {},
      onChange: (value) => {
        const name = getName();
        const def = getDef();
        if (!name || !def) return;
        edit(ctx, ['sockets', name], setSocketTarget(def, String(value)), `${name} on ${value}`);
      },
    },
    {
      // No unit after each axis: the drawer's control column is too narrow for three
      label: 'Position (m)',
      kind: 'vector',
      hint: 'The move in the bone’s space',
      precision: 3,
      step: 0.001,
      disabled: isOff,
      get: () => getDef()?.position ?? ZERO,
      set: () => {},
      onChange: (value) => setPart('position', { ...(value as typeof ZERO) }, 'position'),
    },
    {
      label: 'Rotation (°)',
      kind: 'vector',
      hint: 'The turn after the move: Euler angles in degrees (XYZ)',
      precision: 1,
      step: 0.1,
      disabled: isOff,
      get: () => getDef()?.rotation ?? ZERO,
      set: () => {},
      onChange: (value) => setPart('rotation', { ...(value as typeof ZERO) }, 'rotation'),
    },
    {
      label: 'Scale',
      hint: 'A uniform scale (1: none, left out of the file)',
      kind: 'number',
      min: 0.001,
      step: 0.01,
      default: 1,
      disabled: isOff,
      get: () => getDef()?.scale ?? 1,
      set: () => {},
      onChange: (value) => setPart('scale', value === 1 ? undefined : Number(value), 'scale'),
    },
    {
      type: 'button',
      title: 'Remove the socket',
      disabled: isOff,
      onClick: () => {
        const name = getName();
        const rig = ctx.getRig();
        if (!name || !rig?.sockets) return;
        const { [name]: _, ...rest } = rig.sockets;
        edit(ctx, ['sockets'], Object.keys(rest).length ? rest : undefined, `remove ${name}`);
        ctx.selectSocket(Object.keys(rest)[0] ?? null);
      },
    },
  ];
};

/** The Sockets folder: the list, "Add at the selected bone" and the edited socket's fields. */
export const getSocketsFolder = (ctx: RigItemsCtx): DebuggerPaneItem => ({
  type: 'folder',
  id: 'rigSockets',
  title: 'Sockets',
  hidden: () => !ctx.getRig(),
  content: [
    getSocketListItem(ctx),
    {
      type: 'button',
      title: 'Add at the selected bone',
      disabled: () => !ctx.getSelectedBone(),
      onClick: () => {
        const bone = ctx.getSelectedBone();
        const rig = ctx.getRig();
        if (!bone || !rig) return;
        const name = getNewSocketName(rig.sockets, getSocketBaseName(rig.roles, bone.name));
        edit(
          ctx,
          ['sockets'],
          { ...rig.sockets, [name]: createSocketAt(rig.roles, bone.name) },
          `add ${name}`
        );
        ctx.selectSocket(name);
      },
    },
    ...getSocketFieldItems(ctx),
  ],
});
