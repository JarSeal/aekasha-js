// p394 D1: labels, a preset over a text (Texts.ts): screen-sized, billboarded, anchored at the
// plate's bottom edge, over a target's position (an entity's Object3D or any Object3D, followed by
// position only: `follow: 'POSITION'`) or a point, `offset` metres away in world axes. A label is
// the text it returns: every setter works on it. Only an app's calls bring this module into a
// build.
import type * as THREE from 'three/webgpu';
import type { CreateEntityOpts } from '../../kernel/ecs/ECSHelpers';
import type { ECSWorld } from '../../kernel/ecs/ECS';
import { lwarn } from '../../utils/Logger';
import type { TextObject } from './TextObject';
import type {
  TextAttachment,
  TextDistanceFade,
  TextEntityProps,
  TextPlate,
  TextProps,
} from './TextTypes';
import { setLabelLeader, setLabelPoint } from './LabelLeaders';
import { createText, createTextEntityWith, getTextForEntity } from './Texts';

/**
 * What hides a label: `DEPTH` what's in front of it (its depth test), `NONE` nothing (drawn over
 * the scene).
 */
export const LABEL_OCCLUSIONS = ['DEPTH', 'NONE'] as const;
/**
 * What hides a label: `DEPTH` what's in front of it (its depth test), `NONE` nothing (drawn over
 * the scene).
 */
export type LabelOcclusion = (typeof LABEL_OCCLUSIONS)[number];

/** A label's own options, beside a text's (`LabelProps`, `LabelEntityProps`). */
export type LabelOptions = {
  /** From the labelled point to the label's anchor (the plate's bottom edge by default), in
   * metres along the world axes: it stays above a target that turns. Default `{ x: 0, y: 0, z: 0
   * }`. */
  offset?: THREE.Vector3Like;
  /** The rounded rectangle behind it (`TextPlate`), `null` for none. Default `{}`: the plate's
   * defaults. */
  plate?: TextPlate | null;
  /** Default `'DEPTH'`. */
  occlusion?: LabelOcclusion;
  /** Its opacity by its distance from the camera (`TextDistanceFade`). Default none. */
  fade?: TextDistanceFade;
  /** A line from the labelled point to the label (`setLabelLeader`; needs `lines()`). Default
   * false. */
  leader?: boolean;
};

/**
 * What `createLabel` takes: a text's props without `attach`, `depthTest`, `plate` and
 * `distanceFade`, and the label's own. Its defaults differ from a text's: `sizing` `'SCREEN'`,
 * `size` 14 (CSS pixels), `orientation` `'BILLBOARD'`, `anchor` `'BOTTOM_CENTER'`, a plate.
 */
export type LabelProps = Omit<TextProps, 'attach' | 'depthTest' | 'plate' | 'distanceFade'> &
  LabelOptions & {
    /** What it labels: an entity (its Object3D's world position, followed as it moves) or any
     * Object3D. Without one, `position` is the point labelled. */
    target?: number | THREE.Object3D;
    /** The target entity's world. Default: the default world. */
    world?: ECSWorld;
  };

/**
 * What `createLabelEntity` takes: `createLabel`'s props without `target`, `world` and
 * `persistent` (the entity is the point labelled; its options' `persistent` keeps both).
 */
export type LabelEntityProps = Omit<TextEntityProps, 'depthTest' | 'plate' | 'distanceFade'> &
  LabelOptions;

/** The label's options as a text's, its defaults filled in (the transform and the attachment
 * left to the caller) */
const toTextProps = <P extends LabelEntityProps>(props: P) => {
  const { offset: _offset, plate, occlusion, fade, leader: _leader, ...rest } = props;
  const sizing = rest.sizing ?? 'SCREEN';
  return {
    ...rest,
    sizing,
    // A metres label keeps a text's default (1 m)
    size: rest.size ?? (sizing === 'SCREEN' ? 14 : undefined),
    orientation: rest.orientation ?? 'BILLBOARD',
    anchor: rest.anchor ?? 'BOTTOM_CENTER',
    depthTest: (occlusion ?? 'DEPTH') === 'DEPTH',
    plate: plate === null ? undefined : plate ?? {},
    distanceFade: fade,
  };
};

const ZERO = { x: 0, y: 0, z: 0 };

/**
 * Creates a label: a text over a thing in the world, sized in screen pixels and facing the
 * camera, on a plate, `offset` metres from what it labels. It follows a `target`'s position as
 * it moves (not its turn or scale, so the offset stays above a tumbling box), or labels a fixed
 * `position`. The label is a text: its setters (`setText`, `setPlate`, `setDistanceFade`,
 * `setDepthTest`…) work on it, and `dispose()` removes it.
 *
 * A label follows its target, it doesn't live with it: when the target entity is deleted the
 * label hides (warned in a debug build). `bindTextToEntity(label, target)` disposes it with its
 * entity (one text an entity), or dispose it with whatever deletes the target.
 * @param props the label's options and the text's (only `font` is required)
 * @returns the label's text
 * @example
 * ```ts
 * import { createLabel } from 'aekasha/text';
 *
 * const label = createLabel({
 *   text: 'Supply crate',
 *   font: 'plexSans',
 *   target: crateId, // follows the entity's position
 *   offset: { x: 0, y: 1.1, z: 0 }, // metres above it
 *   fade: { near: 10, far: 40 },
 *   leader: true, // a line down to the crate (needs lines())
 * });
 * label.setText('Supply crate (empty)');
 * ```
 */
export const createLabel = (props: LabelProps): TextObject => {
  const { target, world, ...rest } = props;
  const textProps: TextProps = toTextProps(rest);
  const offset = props.offset ?? ZERO;
  if (target === undefined) {
    const at = props.position ?? ZERO;
    textProps.position = { x: at.x + offset.x, y: at.y + offset.y, z: at.z + offset.z };
    const label = createText(textProps);
    setLabelPoint(label, at);
    if (props.leader) setLabelLeader(label, true);
    return label;
  }
  if (props.position) {
    lwarn(
      `[Text] createLabel: a label with a target ignores its position (the target's is the labelled point); its offset moves it.`
    );
  }
  const attach: TextAttachment =
    typeof target === 'number'
      ? { to: 'ENTITY', entityId: target, world, follow: 'POSITION' }
      : { to: 'OBJECT3D', object3D: target, follow: 'POSITION' };
  const label = createText({ ...textProps, position: offset, attach });
  if (props.leader) setLabelLeader(label, true);
  return label;
};

/**
 * Creates a label as an ECS entity: the entity is the point labelled (its transform places it,
 * parenting moves it: make it a child of what it labels) and the label floats `offset` metres
 * from it along the world axes, whatever the entity's turn. It's otherwise `createLabel`'s label
 * and a text entity: deleting the entity disposes the label and the other way round, and the
 * entity's options' `persistent` keeps both.
 * @param props the label's props, as `createLabel`'s without `target` (the entity's `position`,
 *   `rotation` and `scale` are its transform's start)
 * @param opts the entity's options and its world (default: the default world)
 * @returns the entity id
 * @example
 * ```ts
 * import { createLabelEntity } from 'aekasha/text';
 *
 * // A waypoint: the entity at the spot, its label 2 m above it
 * const waypointId = createLabelEntity(
 *   { text: 'Camp', font: 'plexSans', position: { x: 12, y: 0, z: -30 }, offset: { x: 0, y: 2, z: 0 } },
 *   { appId: 'waypointCamp' }
 * );
 * ```
 */
export const createLabelEntity = (props: LabelEntityProps, opts?: CreateEntityOpts): number => {
  const entityId = createTextEntityWith(toTextProps(props), opts, 'createLabelEntity', {
    position: props.offset ?? ZERO,
    follow: 'POSITION',
  });
  if (props.leader) {
    const label = getTextForEntity(entityId, opts?.world);
    if (label) setLabelLeader(label, true);
  }
  return entityId;
};
