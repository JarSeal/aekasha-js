// p401 Phase 4, p403 Phase 2 (a target on a socket)
/**
 * The animation editor's Graph tab, its IK targets folder: each target the graph declares held on
 * the stage (`_dbg__AnimationEditorIk.ts`): on or off, where (its point is dragged on the stage
 * too), a `TRANSFORM` target's turn, and back to where its modifier reaches; or on a socket of the
 * model's rig JSON (an `AIM_IK`'s barrel on the hand's weapon socket) with an offset in the
 * socket's frame.
 */
import type {
  PropertyGridFolderItem,
  PropertyGridItem,
} from '../../../../ui/forms/PropertyGridItems';
import type { AnimGraphDef } from '../../graph/AnimGraphTypes';
import type { EditorIk } from './_dbg__AnimationEditorIk';

export type AnimationEditorTargetsCtx = {
  ik: Pick<EditorIk, 'getTarget' | 'setOn' | 'setTarget' | 'putAtEnd' | 'getSockets'>;
  isRunning: () => boolean;
};

const ZERO = { x: 0, y: 0, z: 0 };

const getTargetItems = (
  ctx: AnimationEditorTargetsCtx,
  name: string,
  isTransform: boolean
): PropertyGridItem[] => {
  const { ik } = ctx;
  const isOff = () => !ik.getTarget(name)?.isOn;
  const isOnSocket = () => Boolean(ik.getTarget(name)?.socket);
  const isOnStage = () => !isOnSocket();
  const getOffset = () => ik.getTarget(name)?.offset ?? { position: ZERO, rotation: ZERO };
  const items: PropertyGridItem[] = [
    {
      label: name,
      hint: `A ${isTransform ? 'TRANSFORM' : 'POINT'} target: on, it's held at its point on the stage (drag the point), written into the running graph before each evaluation; off, it's unset`,
      get: () => !isOff(),
      set: () => {},
      onChange: (value) => ik.setOn(name, value === true),
    },
    // p403 Phase 2
    {
      label: 'On',
      kind: 'select',
      hint: 'Where it is held: a place on the stage, or a socket of the model’s rig JSON (a held item’s barrel: the weapon socket, the muzzle ahead of it as the offset)',
      default: '',
      disabled: isOff,
      options: () => [
        { label: 'The stage', value: '' },
        ...ik.getSockets().map(({ name: socket, bone }) => ({
          label: `${socket} (${bone})`,
          value: socket,
        })),
      ],
      get: () => ik.getTarget(name)?.socket ?? '',
      set: () => {},
      onChange: (value) => ik.setTarget(name, { socket: value ? String(value) : null }, true),
    },
    {
      // No unit after each axis: the drawer's control column is too narrow for three
      label: 'Position (m)',
      kind: 'vector',
      hint: 'On the stage: it turns with the model, and stays where it is while the body walks off',
      precision: 3,
      step: 0.01,
      disabled: isOff,
      hidden: isOnSocket,
      get: () => ik.getTarget(name)?.position ?? ZERO,
      set: () => {},
      onChange: (value, { last }) =>
        ik.setTarget(name, { position: { ...(value as typeof ZERO) } }, last),
    },
  ];
  if (isTransform) {
    items.push({
      label: 'Rotation (°)',
      kind: 'vector',
      hint: "The target's turn on the stage: Euler angles in degrees (XYZ)",
      precision: 1,
      step: 1,
      disabled: isOff,
      hidden: isOnSocket,
      get: () => ik.getTarget(name)?.rotation ?? ZERO,
      set: () => {},
      onChange: (value, { last }) =>
        ik.setTarget(name, { rotation: { ...(value as typeof ZERO) } }, last),
    });
  }
  items.push(
    {
      label: 'Offset (m)',
      kind: 'vector',
      hint: 'In the socket’s frame, after its own offset (a barrel’s muzzle ahead of the grip)',
      precision: 3,
      step: 0.01,
      disabled: isOff,
      hidden: isOnStage,
      get: () => getOffset().position,
      set: () => {},
      onChange: (value, { last }) =>
        ik.setTarget(
          name,
          { offset: { ...getOffset(), position: { ...(value as typeof ZERO) } } },
          last
        ),
    },
    {
      label: 'Offset turn (°)',
      kind: 'vector',
      hint: 'Its turn in the socket’s frame: Euler angles in degrees (XYZ). A barrel is its +z',
      precision: 1,
      step: 1,
      disabled: isOff,
      hidden: isOnStage,
      get: () => getOffset().rotation,
      set: () => {},
      onChange: (value, { last }) =>
        ik.setTarget(
          name,
          { offset: { ...getOffset(), rotation: { ...(value as typeof ZERO) } } },
          last
        ),
    },
    {
      type: 'button',
      title: 'To where it reaches',
      hidden: isOnSocket,
      disabled: () => isOff() || !ctx.isRunning(),
      onClick: () => ik.putAtEnd(name),
    }
  );
  return items;
};

/**
 * The folder, null for a graph without targets.
 * @internal
 */
export const getTargetsFolder = (
  ctx: AnimationEditorTargetsCtx,
  def: Pick<AnimGraphDef, 'targets'> | null
): PropertyGridFolderItem | null => {
  const targets = Object.entries(def?.targets ?? {});
  if (!targets.length) return null;
  return {
    type: 'folder',
    id: 'ikTargets',
    title: `IK targets (${targets.length})`,
    items: targets.flatMap(([name, { type }]) => getTargetItems(ctx, name, type === 'TRANSFORM')),
  };
};
