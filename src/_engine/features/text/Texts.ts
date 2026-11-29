// p392 D1: the texts' API (the `text()` feature's install of them is TextInstall.ts', the fonts'
// Fonts.ts'). Only an app's calls bring this module into a build: the install doesn't import it.
import * as THREE from 'three/webgpu';
import { lerror } from '../../utils/Logger';
import { existsOrThrow } from '../../utils/Assert';
import type { CreateEntityOpts } from '../../kernel/ecs/ECSHelpers';
import { type ECSWorld, getECSWorld } from '../../kernel/ecs/ECS';
import { ComponentType } from '../../kernel/ecs/ECSCoreComponents';
import { getRootScene } from '../../kernel/scene/Scene';
import { TextObject } from './TextObject';
import {
  getRegisteredText,
  isTextFeatureInstalled,
  nextTextId,
  registerText,
  setTextEffectClockFn,
} from './TextRegistry';
import type { TextEntityProps, TextFollow, TextProps } from './TextTypes';

/**
 * Creates a text in the 3D world: a string in a loaded font, laid out and drawn before the next
 * frame, sized in metres or CSS pixels and lying in its plane or facing the camera. The handle
 * is plain gameplay API, no ECS world involved; it lives until it's disposed or the scene
 * changes (a scene switch disposes every text neither `persistent` nor bound to an entity).
 * @param props the string, its font (loaded: the scene's `fonts`, or `loadFontAsync` first), its
 *   look, layout and place
 * @returns the text's handle: its setters change it in place
 * @example
 * ```ts
 * import { createText } from 'aekasha/text';
 *
 * // A sign 2 m up, its first line's baseline centred there
 * const sign = createText({
 *   text: 'North gate',
 *   font: 'plexSans',
 *   size: 0.4,
 *   anchor: 'BASELINE_CENTER',
 *   position: { x: 0, y: 2, z: -5 },
 * });
 * sign.setText('North gate (closed)');
 * sign.setColor('#ff6644');
 * ```
 */
export const createText = (props: TextProps): TextObject => {
  if (!isTextFeatureInstalled()) {
    const msg =
      "createText: the text feature isn't installed. Add `text()` (from 'aekasha/text') to InitEngine's `features`.";
    lerror(msg);
    throw new Error(msg);
  }
  const id = props.id ?? nextTextId();
  if (getRegisteredText(id)) {
    const msg = `A text with the id "${id}" already exists. Dispose the old text first or pick another id (createText).`;
    lerror(msg);
    throw new Error(msg);
  }
  const text = new TextObject(id, props);
  registerText(text);
  return text;
};

/**
 * A live text by id: one made by `createText` with an `id`, a text entity, or a scene JSON's
 * text (made by the scene load after the scene code: look it up in an enter listener, or later).
 * @param id the text's id (`TextProps.id`, or the generated `text_<n>`)
 * @returns the text, or undefined when none has the id
 * @example
 * ```ts
 * import { getText } from 'aekasha/text';
 *
 * getText('scoreLabel')?.setText('Score: 120');
 * ```
 */
export const getText = (id: string) => getRegisteredText(id);

/**
 * Sets the clock the texts' effects animate by (a pulse's cycle), in seconds, read once a frame;
 * `null` goes back to the default, the main loop's time (`getElapsedTime`: it follows the play
 * speed and stands still while the loop is paused). A clock of the physics step makes a pulse
 * replay the same with a recorded input, and a scene's snapshot the same on every run; a cutscene
 * can run its texts on its own timeline. The clock is app-wide, not a scene's: a scene that sets
 * one sets `null` on its exit.
 * @param clock returns the effects' time in seconds; `null` for the main loop's time
 * @example
 * ```ts
 * import { setTextEffectClock } from 'aekasha/text';
 *
 * let seconds = 0;
 * setTextEffectClock(() => seconds); // advanced by the app's own timeline
 * seconds += 1 / 60;
 * setTextEffectClock(null);
 * ```
 */
export const setTextEffectClock = (clock: (() => number) | null) => setTextEffectClockFn(clock);

// ----------------------------------------------------------------------------
// ECS
// ----------------------------------------------------------------------------

/**
 * Creates a text as an ECS entity: the entity's `OBJECT3D` is an empty Object3D its transform
 * places (and parenting moves), which the text follows; the props' `position`, `rotation` or
 * `quaternion` and `scale` are the transform's start. Deleting the entity disposes the text, and
 * disposing the text deletes the entity. The entity's options' `persistent` keeps both across
 * scene switches, and their `appId` is the text's id when the props have none.
 * @param props the text's props, as `createText`'s (no `attach`: the entity places it)
 * @param opts the entity's options (`doNotAddToScene` adds its Object3D nowhere) and its world
 *   (default: the default world)
 * @returns the entity id
 * @example
 * ```ts
 * import { setTransform } from 'aekasha';
 * import { createTextEntity } from 'aekasha/text';
 *
 * // An exit sign: moved like any entity, deleted with its scene
 * const signId = createTextEntity(
 *   { text: 'EXIT', font: 'plexSans', size: 0.3, color: '#33ff66' },
 *   { appId: 'exitSign' }
 * );
 * setTransform(signId, { pos: { x: 4, y: 2.5, z: -10 } });
 * ```
 */
export const createTextEntity = (props: TextEntityProps, opts?: CreateEntityOpts): number =>
  createTextEntityWith(props, opts, 'createTextEntity');

/**
 * `createTextEntity`'s body: `place` puts the text on its entity's Object3D (a label's offset,
 * and what of the object's transform it follows).
 * @internal
 * @param props as `createTextEntity`'s
 * @param opts as `createTextEntity`'s
 * @param caller named in the errors
 * @param place the text's own position on the object, and its `follow`
 */
export const createTextEntityWith = (
  props: TextEntityProps,
  opts: CreateEntityOpts | undefined,
  caller: string,
  place?: { position?: THREE.Vector3Like; follow?: TextFollow }
): number => {
  const { world: ecsWorld, ...entityOpts } = opts ?? {};
  const world = ecsWorld || existsOrThrow(getECSWorld(), `Could not get ECS world in ${caller}.`);
  const rootScene = entityOpts.doNotAddToScene
    ? null
    : existsOrThrow(getRootScene(), `Could not find root scene in ${caller}.`);

  const { position, rotation, quaternion, scale, ...textProps } = props;
  const obj = new THREE.Object3D();
  if (position) obj.position.copy(position);
  if (quaternion) {
    obj.quaternion.copy(quaternion);
  } else if (rotation) {
    obj.rotation.set(rotation.x, rotation.y, rotation.z);
  }
  if (scale) obj.scale.copy(scale);

  // Throws for an unloaded font or a taken id before the entity exists
  const text = createText({
    ...textProps,
    id: props.id ?? entityOpts.appId,
    persistent: entityOpts.persistent ?? false,
    position: place?.position,
    attach: { to: 'OBJECT3D', object3D: obj, follow: place?.follow },
  });
  obj.name = text.name;
  obj.userData.textId = text.id;
  rootScene?.add(obj);

  const entityId = world.createEntity(entityOpts);
  obj.userData.entityId = entityId;
  text.entityBinding = { world, entityId, ownsEntity: true };
  world.addComponent(entityId, ComponentType.OBJECT3D, { value: obj, _lastVersion: -1 });
  world.addComponent(entityId, ComponentType.TEXT, { textId: text.id });

  // The ECS transform owns placement from here on, starting where the props put it
  world.setTransform(entityId, {
    pos: { x: obj.position.x, y: obj.position.y, z: obj.position.z },
    rot: { x: obj.quaternion.x, y: obj.quaternion.y, z: obj.quaternion.z, w: obj.quaternion.w },
  });
  const transform = world.getComponent(entityId, ComponentType.TRANSFORM);
  if (transform && (obj.scale.x !== 1 || obj.scale.y !== 1 || obj.scale.z !== 1)) {
    transform.scale.copy(obj.scale);
    transform.setDirty();
    world.commitTransform(entityId, transform);
  }

  return entityId;
};

/**
 * Ties an existing text's lifetime to an entity: deleting the entity (or removing its `TEXT`
 * component) disposes the text, disposing the text removes the component. Placement is separate:
 * `text.attach({ to: 'ENTITY', entityId })` makes it follow the entity. An entity holds at most
 * one text.
 * @param text the text, not disposed or fading out, and bound to no entity
 * @param entityId an entity without a text
 * @param ecsWorld the entity's world (default: the default world)
 * @example
 * ```ts
 * import { bindTextToEntity, createText } from 'aekasha/text';
 *
 * // A nameplate over an NPC's head: it follows the NPC and goes when the NPC is deleted
 * const plate = createText({ text: 'Mira', font: 'plexSans', size: 0.25, orientation: 'BILLBOARD_Y' });
 * plate.attach({ to: 'ENTITY', entityId: npcId });
 * plate.setLocalTransform({ position: { x: 0, y: 2.1, z: 0 } });
 * bindTextToEntity(plate, npcId);
 * ```
 */
export const bindTextToEntity = (text: TextObject, entityId: number, ecsWorld?: ECSWorld) => {
  const world =
    ecsWorld || existsOrThrow(getECSWorld(), 'Could not get ECS world in bindTextToEntity.');
  if (
    text.isDisposed ||
    text.isFadingOut ||
    text.entityBinding ||
    !world.isAlive(entityId) ||
    world.hasComponent(entityId, ComponentType.TEXT)
  ) {
    const msg = `Cannot bind text "${text.id}" to entity ${entityId}: the text is disposed (or fading out) or already bound, or the entity is gone or already has a text (bindTextToEntity).`;
    lerror(msg);
    throw new Error(msg);
  }
  text.entityBinding = { world, entityId, ownsEntity: false };
  world.addComponent(entityId, ComponentType.TEXT, { textId: text.id });
};

/**
 * The text an entity holds (`createTextEntity`, `bindTextToEntity`).
 * @param entityId a text entity, or one a text is bound to
 * @param ecsWorld the entity's world (default: the default world)
 * @returns the text, or undefined when the entity holds none
 * @example
 * ```ts
 * import { createTextEntity, getTextForEntity } from 'aekasha/text';
 *
 * const timerId = createTextEntity({ text: '60', font: 'digitsDisplay', size: 0.6 });
 * // Later, from anything that has the entity id
 * getTextForEntity(timerId)?.setText('59');
 * ```
 */
export const getTextForEntity = (entityId: number, ecsWorld?: ECSWorld) => {
  const world = ecsWorld || getECSWorld();
  const textId = world?.getComponent(entityId, ComponentType.TEXT)?.textId;
  return textId === undefined ? undefined : getRegisteredText(textId);
};
