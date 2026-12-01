// The text showcase's HTML / CSS station (p399 Phase 1, the epic p390's station 7): the Labels
// station's crate, moving platform and falling box again, a wall with a post behind it and a cart
// with a nameplate, each labelled by a UI kit world anchor (`aekasha/ui`, moved by the toolkit's
// `WorldAnchorSync`) instead of an MSDF label, so the two routes compare side by side; a row of
// anchors each with a CSS effect (an outline, a glow, a blur, a pulse, a fade); and the Hub guide's
// "HTML or MSDF labels" table on a board, in world text. Its own module, imported by the scene
// with `import()` after the Decals station, so the UI kit's anchors and the toolkit's sync aren't
// in the scene's chunk, and every entity made before it keeps its id. The anchors are HTML over
// the canvas: no snapshot of the canvas (the scene runner's) shows them. Their CSS is the
// stylesheet beside this module, as an app's own would be; it stays loaded after the scene (its
// rules only match the station's classes).
import { existsOrThrow, getMeshByAppId, type ECSWorld } from 'aekasha';
import { createPhysicsEntity } from 'aekasha/physics';
import { createText } from 'aekasha/text';
import {
  createMovingPlatform,
  registerWorldAnchorSync,
  unregisterWorldAnchorSync,
  WorldAnchorComponentType,
} from 'aekasha/toolkit/ecs';
import { createWorldAnchorLayer, getHUDRootCMP, type WorldAnchor } from 'aekasha/ui';
import {
  createTextShowcaseBox,
  createTextShowcaseSign,
  TEXT_SHOWCASE_COLORS as COLORS,
  TEXT_SHOWCASE_FONTS,
  type TextShowcaseStation,
} from './textShowcaseStations';
import './textShowcaseHtmlLabels.scss';

/** Each thing's place across the station, metres from its centre on x (the Labels station's) */
const PLACE = { crate: -3.5, drop: -1.6, platform: 0.15, wall: 2.55, post: 2.55 };
/** The box's drop, as the Labels station's: at the frozen step (120) 35 steps into a fall */
const DROP = { y: 2.8, size: 0.7, cycleSteps: 240, startSteps: 155 };
const DROP_ROTATION = { x: 0.2588, y: 0, z: 0, w: 0.9659 }; // 30° about x
const DROP_SPIN = { x: 1, y: 1.5, z: -2 };
const ZERO = { x: 0, y: 0, z: 0 };
const PLATFORM = { y: 0.15, nearZ: 2, farZ: -2.5, legMs: 3000 };
const WALL = { width: 1.6, height: 1.97, z: 1.5 };
const POST = { height: 1, z: -0.5 };
/** The cart's run on z either way, right of the wall, metres, and its period in steps */
const CART = { x: 4.3, run: 1.6, periodSteps: 360, y: 0.4, z: 1.2 };
/** The effects' row: tall posts behind the labels, a CSS effect's anchor on each above the
 * labels' (seen from the station's camera) */
const EFFECTS_ROW = { z: -1.8, spacing: 1.8, postHeight: 2.1 };
/** The fade's anchor: shown, then faded out by a transition, every 120 steps (2 s) */
const FADE_STEPS = 120;
/** The anchors hide past this distance (the MSDF crate label's fade ends at 30 m) */
const MAX_DISTANCE = 30;
/** The guide's board, right of the station, facing the camera (+z) */
const GUIDE = { x: 7.6, y: 1.75, z: -1, width: 4.9, height: 3.3 };

/** The anchors' classes (`textShowcaseHtmlLabels.scss`) */
const CLASS = {
  plate: ['textShowcaseHtml', 'textShowcaseHtml_plate'],
  nameplate: ['textShowcaseHtml', 'textShowcaseHtml_nameplate'],
  effect: ['textShowcaseHtml', 'textShowcaseHtml_effect'],
};
/** Each effect: its anchor's text and class, and the CSS it shows, written in front of its post */
const EFFECTS = [
  { text: 'Outline', class: 'textShowcaseHtml_outline', css: '-webkit-text-stroke' },
  { text: 'Glow', class: 'textShowcaseHtml_glow', css: 'text-shadow' },
  { text: 'Blur', class: 'textShowcaseHtml_blur', css: 'filter: blur()' },
  { text: 'Pulse', class: 'textShowcaseHtml_pulse', css: '@keyframes' },
  { text: 'Fade', class: 'textShowcaseHtml_fade', css: 'transition' },
] as const;
/** The fade's anchor's attribute the transition runs on */
const FADED_ATTR = 'data-faded';

/** The Hub's Text page's "HTML or MSDF labels" table (`hub/pages/features/text/guide.md`), as
 * two lists */
const GUIDE_TEXT = [
  'Pick HTML world anchors when…',
  '· it’s interactive (buttons, focus, hover)',
  '· screen readers must read it',
  '· it needs rich layout (icons, bars, mixed styles)',
  '· a handful at a time',
  '· it’s a HUD element',
  '',
  'Pick MSDF labels when…',
  '· it’s only read',
  '· it must hide behind walls (occlusion: DEPTH)',
  '· it must be in snapshots, PostFX or a viewport',
  '· dozens to thousands at once',
  '· it lives in the world (signs, damage numbers)',
].join('\n');

/**
 * HTML / CSS: the Labels station's things labelled by world anchors, the CSS effects' row and the
 * guide's board, its sign `station`'s. The anchor layer goes on the HUD root, its sync on `world`.
 * @returns the step system's work (the drop, the cart, the fade) and the scene exit's removal (the
 *   sync and the layer; the meshes and bodies go with the scene)
 */
export const createHtmlLabelsStationAsync = async (
  station: TextShowcaseStation,
  world: ECSWorld
) => {
  const { x } = station;
  createTextShowcaseSign(station);
  // #region html-anchor-layer (shown in the Hub: examples/text, "The HTML / CSS station")
  const layer = createWorldAnchorLayer({ cullDistance: MAX_DISTANCE });
  getHUDRootCMP().add(layer.cmp);
  registerWorldAnchorSync(world, { layer });
  /** An anchor kept on an entity, `offsetY` metres above its origin */
  const anchorOn = (entityId: number, anchor: WorldAnchor, offsetY: number) =>
    world.addComponent(entityId, WorldAnchorComponentType.WORLD_ANCHOR, { anchor, offsetY });

  // The Labels station's crate, with the MSDF label's look: a plate, 14 px
  const crateId = createTextShowcaseBox(
    'HtmlCrate',
    { x: 1, y: 1, z: 1 },
    { x: x + PLACE.crate, y: 0.5, z: 0 },
    '#8a6a45'
  );
  anchorOn(crateId, layer.addAnchor({ content: 'Crate', class: CLASS.plate, align: 'above' }), 1.1);
  // #endregion html-anchor-layer

  const stepDrop = await createDropAsync(x, world, layer.addAnchor, anchorOn);
  await createPlatformAsync(x, layer.addAnchor, anchorOn);
  createBehindPair(x, layer.addAnchor);
  const stepCart = createCart(x, world, layer.addAnchor, anchorOn);
  const fade = createEffectsRow(x, layer.addAnchor);
  createGuideBoard(x);

  // #region html-anchor-step (shown in the Hub: examples/text, "The HTML / CSS station")
  const step = (step: number) => {
    stepDrop(step);
    stepCart(step);
    fade.toggleAttribute(FADED_ATTR, Math.floor(step / FADE_STEPS) % 2 === 1);
  };
  const remove = () => {
    unregisterWorldAnchorSync(world);
    layer.clear();
    layer.cmp.remove();
  };
  // #endregion html-anchor-step
  return { step, remove };
};

type AddAnchor = ReturnType<typeof createWorldAnchorLayer>['addAnchor'];
type AnchorOn = (entityId: number, anchor: WorldAnchor, offsetY: number) => void;

/** The falling box on its plinth, as the Labels station's, its anchor's pulse a keyframe
 * animation; returns its step work (the drop again at each cycle's start) */
const createDropAsync = async (
  x: number,
  world: ECSWorld,
  addAnchor: AddAnchor,
  anchorOn: AnchorOn
) => {
  const plinthId = createTextShowcaseBox(
    'HtmlPlinth',
    { x: 1.4, y: 0.1, z: 2.4 },
    { x: x + PLACE.drop, y: 0.05, z: 0 },
    COLORS.line
  );
  await createPhysicsEntity({
    colliders: { type: 'BOX', friction: 0.8 },
    body: { rigidType: 'FIXED', translation: { x: x + PLACE.drop, y: 0.05, z: 0 } },
    target: plinthId,
  });
  const dropAt = { x: x + PLACE.drop, y: DROP.y, z: 0 };
  const boxId = createTextShowcaseBox(
    'HtmlBox',
    { x: DROP.size, y: DROP.size, z: DROP.size },
    dropAt,
    COLORS.marker
  );
  await createPhysicsEntity({
    colliders: { type: 'BOX', friction: 0.8, restitution: 0.3 },
    body: { rigidType: 'DYNAMIC', translation: dropAt, rotation: DROP_ROTATION, angvel: DROP_SPIN },
    target: boxId,
  });
  anchorOn(boxId, addAnchor({ content: 'Falling box', class: CLASS.plate, align: 'above' }), 0.6);
  return (step: number) => {
    if ((step + DROP.startSteps) % DROP.cycleSteps !== 0) return;
    const body = world.getRigidBody(boxId);
    if (!body) return;
    body.setTranslation(dropAt, false);
    body.setRotation(DROP_ROTATION, false);
    body.setLinvel(ZERO, false);
    body.setAngvel(DROP_SPIN, true);
  };
};

/** The toolkit's moving platform on a run toward the camera, as the Labels station's */
const createPlatformAsync = async (x: number, addAnchor: AddAnchor, anchorOn: AnchorOn) => {
  const platformAppId = 'textShowcaseHtmlPlatform';
  createTextShowcaseBox(
    'HtmlPlatform',
    { x: 1.2, y: 0.2, z: 1.2 },
    { x: x + PLACE.platform, y: PLATFORM.y, z: PLATFORM.nearZ },
    COLORS.cool
  );
  const platform = await createMovingPlatform({
    id: 'textShowcaseHtmlLabels',
    shape: {
      mesh: existsOrThrow(
        getMeshByAppId(platformAppId),
        `Could not find the platform "${platformAppId}".`
      ),
    },
    physicsParams: [{ collider: { type: 'BOX' }, rigidBody: { rigidType: 'POS_BASED' } }],
    points: [
      { pos: { x: x + PLACE.platform, y: PLATFORM.y, z: PLATFORM.nearZ }, dur: PLATFORM.legMs },
      { pos: { x: x + PLACE.platform, y: PLATFORM.y, z: PLATFORM.farZ }, dur: PLATFORM.legMs },
    ],
  });
  anchorOn(
    platform.entityId,
    addAnchor({ content: 'Platform', class: CLASS.plate, align: 'above' }),
    0.6
  );
};

/** A post behind a wall, its anchor at the MSDF pair's height: HTML is drawn over the wall */
const createBehindPair = (x: number, addAnchor: AddAnchor) => {
  createTextShowcaseBox(
    'HtmlWall',
    { x: WALL.width, y: WALL.height, z: 0.2 },
    { x: x + PLACE.wall, y: WALL.height / 2, z: WALL.z },
    '#6d655a'
  );
  createTextShowcaseBox(
    'HtmlPost',
    { x: 0.12, y: POST.height, z: 0.12 },
    { x: x + PLACE.post, y: POST.height / 2, z: POST.z },
    COLORS.marker
  );
  // #region html-anchor-fixed (shown in the Hub: examples/text, "The HTML / CSS station")
  addAnchor({
    content: 'Behind',
    class: CLASS.plate,
    align: 'above',
    position: { x: x + PLACE.post, y: POST.height + 0.6, z: POST.z },
  });
  // #endregion html-anchor-fixed
  createText({
    text: 'HTML: always\non top',
    font: TEXT_SHOWCASE_FONTS.MONO,
    size: 0.2,
    color: COLORS.accent,
    position: { x: x + PLACE.wall, y: WALL.height - 0.45, z: WALL.z + 0.11 },
  });
};

/** A cart sliding on z right of the wall by the step clock, a nameplate over it (the kit's look:
 * no plate, a halo); returns its step work */
const createCart = (x: number, world: ECSWorld, addAnchor: AddAnchor, anchorOn: AnchorOn) => {
  const cartId = createTextShowcaseBox(
    'HtmlCart',
    { x: 1.2, y: 0.8, z: 0.8 },
    { x: x + CART.x, y: CART.y, z: CART.z },
    '#a04a3a'
  );
  anchorOn(cartId, addAnchor({ content: 'Cart', class: CLASS.nameplate, align: 'above' }), 0.55);
  const pos = { x: x + CART.x, y: CART.y, z: CART.z };
  return (step: number) => {
    pos.z = CART.z + CART.run * Math.sin((step / CART.periodSteps) * Math.PI * 2);
    world.setTransform(cartId, { pos });
  };
};

/** The effects' row: a post per CSS effect, its anchor on top and the CSS under it; returns the fade's anchor's element (the step toggles its attribute) */
const createEffectsRow = (x: number, addAnchor: AddAnchor) => {
  let fade: HTMLElement | null = null;
  for (const [i, effect] of EFFECTS.entries()) {
    const postX = x + (i - (EFFECTS.length - 1) / 2) * EFFECTS_ROW.spacing;
    createTextShowcaseBox(
      `HtmlEffectPost${i}`,
      { x: 0.1, y: EFFECTS_ROW.postHeight, z: 0.1 },
      { x: postX, y: EFFECTS_ROW.postHeight / 2, z: EFFECTS_ROW.z },
      COLORS.line
    );
    const anchor = addAnchor({
      content: effect.text,
      class: [...CLASS.effect, effect.class],
      align: 'above',
      position: { x: postX, y: EFFECTS_ROW.postHeight + 0.05, z: EFFECTS_ROW.z },
    });
    if (effect.class === 'textShowcaseHtml_fade') fade = anchor.cmp.elem;
    createText({
      text: effect.css,
      font: TEXT_SHOWCASE_FONTS.MONO,
      size: 0.15,
      // Dark: the sky is behind it from the station's camera
      color: COLORS.dark,
      anchor: 'TOP_CENTER',
      position: { x: postX, y: EFFECTS_ROW.postHeight - 0.05, z: EFFECTS_ROW.z + 0.06 },
    });
  }
  if (!fade) throw new Error('[textShowcase] The fade anchor was not made.');
  return fade;
};

/** The guide's table on a dark board right of the station, in world text (`plexSans`: the mono
 * font is ASCII only) */
const createGuideBoard = (x: number) => {
  createTextShowcaseBox(
    'HtmlGuideBoard',
    { x: GUIDE.width, y: GUIDE.height, z: 0.15 },
    { x: x + GUIDE.x, y: GUIDE.y, z: GUIDE.z - 0.1 },
    COLORS.dark
  );
  createText({
    text: GUIDE_TEXT,
    size: 0.17,
    lineHeight: 1.35,
    color: COLORS.title,
    align: 'LEFT',
    anchor: 'MIDDLE_CENTER',
    font: TEXT_SHOWCASE_FONTS.SANS,
    position: { x: x + GUIDE.x, y: GUIDE.y, z: GUIDE.z },
  });
};
