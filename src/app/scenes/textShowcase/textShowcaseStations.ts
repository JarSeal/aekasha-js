// The text showcase's stations (p392 Phase 2): a station per thing the text feature does, side by
// side along x, each signposted by a title and a line under it (texts themselves). Each builder
// makes its station's meshes and texts around its x; the attached station also returns its step
// system. The Scene JSON station's texts and crate are the scene JSON's (`textShowcase.scene.json`'s
// `texts` and `meshes`, p392 Phase 3): only its sign is made here. The Effects station (p393) has
// each effect alone and all together, its pulses on the scene's step clock (`textShowcase.ts`);
// the Glow and shadow station (p393 Phase 2) the effects reaching out from the edge, in
// `plexSansDisplay` (encoded with twice the others' distance range), seen near and from afar; the
// Fades station (p393 Phase 3) texts spawned and removed with fades on the step clock. The Labels
// station (p394 Phase 1) is its own module, `textShowcaseLabels.ts`, sharing the box and palette,
// and the Screen text station (p394 Phase 2) too, `textShowcaseScreenText.ts`, and the Decals
// station (p396 Phase 3: the epic p390's decals), `textShowcaseDecals.ts`, its crate, barrel, wall
// and decals the scene JSON's (p397's text decals among them; its rock's made by code), and right
// of it material decals (Phase 4). The HTML / CSS station (p399 Phase 1) is its own module too,
// `textShowcaseHtmlLabels.ts`, made after the Decals station with its own sign
// (`createTextShowcaseSign`), so the entities before it keep their ids, and the Dynamic fonts
// station (p395 Phase 4), `textShowcaseDynamic.ts`, made after the walk.
import * as THREE from 'three/webgpu';
import { createMaterial, createMeshEntity, type ECSWorld } from 'aekasha';
import {
  bindTextToEntity,
  createText,
  createTextEntity,
  getTextForEntity,
  type TextAnchor,
  type TextObject,
  type TextProps,
} from 'aekasha/text';

/** The fonts the scene lists (`textShowcase.scene.json`'s `fonts`) */
export const TEXT_SHOWCASE_FONTS = {
  SANS: 'plexSans',
  MONO: 'plexMono',
  DIGITS: 'digitsDisplay',
  DISPLAY: 'plexSansDisplay',
} as const;

/** A station: its id, its title and its line, its centre on x; `ownSign` when its module makes
 * its sign (a station made after the others, so the ground's signs don't shift their ids) */
export type TextShowcaseStation = {
  id: string;
  title: string;
  line: string;
  x: number;
  ownSign?: boolean;
};

/** The stations, west to east */
export const TEXT_SHOWCASE_STATIONS: TextShowcaseStation[] = [
  {
    // The walk's start (`textShowcaseWalk.ts`): the player in front of it, the stations listed
    id: 'start',
    title: 'Text showcase',
    line: 'WASD walk · Shift run · Space jump · N day / night',
    x: -37,
    ownSign: true,
  },
  { id: 'sizing', title: 'Sizing', line: 'WORLD metres · SCREEN pixels', x: -26 },
  { id: 'orientation', title: 'Orientation', line: 'PLANE · BILLBOARD · BILLBOARD_Y', x: -13 },
  { id: 'layout', title: 'Wrapping and alignment', line: 'maxWidth · align · anchor', x: 0 },
  { id: 'attached', title: 'Attached', line: 'an entity · a text entity · setText', x: 13 },
  { id: 'sharpness', title: 'Sharpness', line: '6 px to 3 m · grazing · swinging', x: 26 },
  { id: 'json', title: 'Scene JSON', line: 'texts · entityOpts.parent · { r, g, b }', x: 39 },
  { id: 'effects', title: 'Effects', line: 'outline · softness · pulse · gradient', x: 52 },
  {
    id: 'glow',
    title: 'Glow and shadow',
    line: 'glow · shadow · near and far · WORLD and SCREEN',
    x: 65,
  },
  { id: 'fades', title: 'Fades', line: 'fadeIn · dispose({ fade }) · interrupted', x: 78 },
  { id: 'labels', title: 'Labels', line: 'createLabel · plate · leader · occlusion · fade', x: 91 },
  {
    id: 'screenText',
    title: 'Screen text',
    line: 'createTextPool · spawnNumber · rise · scale · fade out',
    x: 104,
  },
  {
    id: 'decals',
    title: 'Decals',
    line: 'scene · text · createDecalEntityAsync · turning · material decals',
    x: 117,
  },
  {
    // East of the Decals station's views (to about x 131)
    id: 'htmlLabels',
    title: 'HTML / CSS',
    line: 'world anchors · stroke · glow · blur · @keyframes · transition',
    x: 143,
    ownSign: true,
  },
  {
    // East of the HTML / CSS station's guide board (to about x 153); its module makes it after the
    // walk (p395 Phase 4)
    id: 'dynamic',
    title: 'Dynamic fonts',
    line: 'type your name · glyphs made at runtime · KANA · JOYO_KANJI',
    x: 166,
    ownSign: true,
  },
];

/** A camera pose: where it stands and the point it looks at */
export type TextShowcasePose = {
  pos: { x: number; y: number; z: number };
  look: { x: number; y: number; z: number };
};

/** The scene camera's own pose (`textShowcaseCamera.camera.json`) */
export const TEXT_SHOWCASE_OVERVIEW: TextShowcasePose = {
  pos: { x: 6.5, y: 10, z: 46 },
  look: { x: 6.5, y: 1.5, z: -4 },
};

/** In front of a station, a little above its texts, looking at its middle */
export const getTextShowcaseStationPose = (x: number): TextShowcasePose => ({
  pos: { x, y: 2.6, z: 9 },
  look: { x, y: 1.6, z: -1 },
});

/** The hour the scene's sky stands still at (`textShowcaseSky.skybox.json`'s `timeOfDay`): a view
 * at another time sets it back when the camera flies elsewhere */
export const TEXT_SHOWCASE_DAY_HOUR = 11;
/** The night's hour (the walk's `N` key, the tab's Day / night and the night view): the emissive
 * decals glow */
export const TEXT_SHOWCASE_NIGHT_HOUR = 22;

/** A close view: its id, title and pose, and the hour its sky is set to (default the scene's) */
export type TextShowcaseView = {
  id: string;
  title: string;
  pose: TextShowcasePose;
  timeOfDay?: number;
};

/** Closer looks than a station's (`?textShowcaseStation=<id>` takes these ids too): the Æ
 * magnified past the screen's height, and low over the ground line toward its far end */
export const TEXT_SHOWCASE_VIEWS: TextShowcaseView[] = [
  {
    id: 'closeUp',
    title: 'Æ close up',
    pose: { pos: { x: 23.5, y: 1.5, z: 1.2 }, look: { x: 23.5, y: 1.5, z: -1 } },
  },
  {
    id: 'grazing',
    title: 'Grazing',
    pose: { pos: { x: 27.5, y: 0.35, z: 7 }, look: { x: 27.5, y: 0, z: -20 } },
  },
  {
    // The Glow and shadow station from 25 m: its WORLD texts about 10 px tall, its SCREEN ones
    // the size they are up close
    id: 'glowFar',
    title: 'Glow and shadow from afar',
    pose: { pos: { x: 65, y: 2.6, z: 24 }, look: { x: 65, y: 1.3, z: -1 } },
  },
  {
    // The Decals station's text decals (p397 Phase 1): FRAGILE on the crate, the wall's plate
    id: 'textDecals',
    title: 'Text decals',
    pose: { pos: { x: 115.6, y: 1.6, z: 3.6 }, look: { x: 115.6, y: 1.2, z: -0.6 } },
  },
  {
    // The Decals station's text decals on curved surfaces (p397 Phase 2): round the barrel and on
    // the rock, low enough to see them wrap
    id: 'curvedTextDecals',
    title: 'Curved text decals',
    pose: { pos: { x: 116.9, y: 1.1, z: 3 }, look: { x: 116.9, y: 0.5, z: 0.9 } },
  },
  {
    // Right of the Decals station: the material decals' crate, panel and sign (p396 Phase 4)
    id: 'materialDecals',
    title: 'Material decals',
    pose: { pos: { x: 122.7, y: 1.5, z: 4.2 }, look: { x: 122.7, y: 0.5, z: 0.4 } },
  },
  {
    // Behind and left of the material decals: the serial crates' material text decals, a worn
    // stamp and a raised stencil on every face (p397 Phase 4)
    id: 'materialTextDecals',
    title: 'Material text decals',
    // From the front right: past the turning box's sweep and the stamped crate's left edge
    pose: { pos: { x: 120.6, y: 1.3, z: 1.0 }, look: { x: 119.95, y: 0.55, z: -1.3 } },
  },
  {
    // Behind the material decals' panel: a crate's eight material decals live, and its twin's
    // baked into one BAKED decal (p398 Phase 4), from between them and the panel
    id: 'bakedMaterialDecals',
    title: 'Baked material decals',
    pose: { pos: { x: 123.75, y: 1.35, z: 0.3 }, look: { x: 123.75, y: 0.35, z: -1.3 } },
  },
  {
    // Right of the material decals: DANGER plain, worn, thick, stencilled and glowing (p397
    // Phase 3), and the same at night, where the emissive one glows
    id: 'textDecalEffects',
    title: 'Text decal effects',
    pose: { pos: { x: 128.2, y: 1.4, z: 5.4 }, look: { x: 128.2, y: 0.8, z: 0.3 } },
  },
  {
    id: 'textDecalEffectsNight',
    title: 'Text decal effects at night',
    pose: { pos: { x: 128.2, y: 1.4, z: 5.4 }, look: { x: 128.2, y: 0.8, z: 0.3 } },
    timeOfDay: TEXT_SHOWCASE_NIGHT_HOUR,
  },
  {
    // Right of the HTML / CSS station: the Hub guide's "HTML or MSDF labels" table on its board
    id: 'htmlLabelsGuide',
    title: 'HTML or MSDF labels',
    pose: { pos: { x: 150.6, y: 1.9, z: 4.6 }, look: { x: 150.6, y: 1.75, z: -1 } },
  },
];

/** The signs' place: behind each station, facing the camera (+z) */
const SIGN = { z: -3, titleY: 4.2, lineY: 3.6, titleSize: 0.55, lineSize: 0.22 };
/** The scene's palette (the Labels station's module shares it) */
export const TEXT_SHOWCASE_COLORS = {
  title: '#f4efe6',
  line: '#c9c2b4',
  accent: '#ffcc4d',
  cool: '#8fd3ff',
  dark: '#1d2228',
  marker: '#ff5a4d',
};
/** The cart's run on x either way, metres, and its period in physics steps (60 a second) */
const CART = { run: 2.5, periodSteps: 360, y: 0.4 };
/** The counter's circle around the cart, metres, and its period in steps */
const ORBIT = { radius: 1.6, periodSteps: 240, y: 1.8 };
/** The turning text's swing either way, radians, and its period in steps */
const TURN_SWING = Math.PI / 3;
const TURN_PERIOD_STEPS = 600;

const COLORS = TEXT_SHOWCASE_COLORS;

/** A matte material per colour (the same id on every visit: `createMaterial` returns it) */
const material = (color: string) =>
  createMaterial({
    id: `textShowcase_${color.slice(1)}`,
    type: 'STANDARD',
    params: { color, roughness: 0.85, metalness: 0 },
  });

/** A box mesh entity in a matte colour, app id `textShowcase<name>`; its entity id */
export const createTextShowcaseBox = (
  name: string,
  size: { x: number; y: number; z: number },
  position: { x: number; y: number; z: number },
  color: string
) =>
  createMeshEntity(
    {
      geo: { type: 'BOX', params: { width: size.x, height: size.y, depth: size.z } },
      mat: material(color),
      position,
      castShadow: true,
      receiveShadow: true,
    },
    { appId: `textShowcase${name}`, debugData: { name: `Text showcase: ${name}` } }
  );

const box = createTextShowcaseBox;

const text = (props: Omit<TextProps, 'font'> & { font?: string }) =>
  createText({ font: TEXT_SHOWCASE_FONTS.SANS, ...props });

/** The ground and each station's sign: a board, its title and its line */
export const createTextShowcaseGround = () => {
  createMeshEntity(
    {
      // West edge at x -43, behind the start sign (the Glow and shadow station's far view sees no
      // corner); east to 160,
      // past the HTML / CSS station's guide board (the Dynamic fonts station has a ground of its
      // own east of it: a longer collider moves the player's path)
      geo: { type: 'BOX', params: { width: 203, height: 0.2, depth: 100 } },
      mat: material('#4c5248'),
      position: { x: 58.5, y: -0.1, z: 0 },
      receiveShadow: true,
    },
    { appId: 'textShowcaseGround', debugData: { name: 'Text showcase: ground' } }
  );
  for (const station of TEXT_SHOWCASE_STATIONS) {
    if (!station.ownSign) createTextShowcaseSign(station);
  }
};

/** A station's sign: a board behind it, its title and its line */
export const createTextShowcaseSign = (station: TextShowcaseStation) => {
  box(
    `${station.id}Board`,
    { x: 7.5, y: 1.6, z: 0.15 },
    { x: station.x, y: 3.9, z: SIGN.z - 0.1 },
    COLORS.dark
  );
  text({
    id: `textShowcase_${station.id}_title`,
    text: station.title,
    size: SIGN.titleSize,
    color: COLORS.title,
    anchor: 'BASELINE_CENTER',
    position: { x: station.x, y: SIGN.titleY, z: SIGN.z },
  });
  text({
    id: `textShowcase_${station.id}_line`,
    text: station.line,
    size: SIGN.lineSize,
    color: COLORS.line,
    anchor: 'BASELINE_CENTER',
    position: { x: station.x, y: SIGN.lineY, z: SIGN.z },
  });
};

/** Sizing: at each distance a WORLD text (0.35 m) left of a SCREEN one (18 px), both turning
 * about Y to the camera, on a post */
export const createSizingStation = (x: number) => {
  [0, -8, -20, -40].forEach((z, i) => {
    box(`sizingPost${i}`, { x: 0.12, y: 1, z: 0.12 }, { x, y: 0.5, z }, COLORS.line);
    const label = `${-z} m`;
    // #region text-sizing (shown in the Hub: features/text, "Sizing and orientation")
    text({
      text: `WORLD ${label}`,
      size: 0.35,
      orientation: 'BILLBOARD_Y',
      anchor: 'BOTTOM_RIGHT',
      color: COLORS.accent,
      position: { x: x - 0.15, y: 1.1, z },
    });
    text({
      text: `SCREEN ${label}`,
      size: 18,
      sizing: 'SCREEN',
      orientation: 'BILLBOARD',
      anchor: 'BOTTOM_LEFT',
      color: COLORS.cool,
      position: { x: x + 0.15, y: 1.1, z },
    });
    // #endregion text-sizing
  });
};

/** Orientation: PLANE on a wall, on the ground and turned; BILLBOARD and BILLBOARD_Y above */
export const createOrientationStation = (x: number) => {
  box('orientationWall', { x: 4, y: 1.6, z: 0.2 }, { x: x - 2.5, y: 0.8, z: 0 }, '#6d655a');
  text({
    text: 'PLANE on a wall',
    size: 0.32,
    color: COLORS.title,
    position: { x: x - 2.5, y: 0.9, z: 0.11 },
  });
  text({
    text: 'PLANE on the ground',
    size: 0.45,
    color: COLORS.accent,
    rotation: { x: -Math.PI / 2, y: 0, z: 0 },
    position: { x: x - 2.5, y: 0.01, z: 2 },
  });
  text({
    text: 'PLANE turned 40°',
    size: 0.32,
    color: COLORS.cool,
    rotation: { x: 0, y: (-40 * Math.PI) / 180, z: 0 },
    position: { x: x + 2.6, y: 0.9, z: 0.5 },
  });
  text({
    text: 'BILLBOARD',
    size: 0.4,
    orientation: 'BILLBOARD',
    color: COLORS.title,
    position: { x: x + 0.2, y: 2.6, z: 0.5 },
  });
  text({
    text: 'BILLBOARD_Y',
    size: 0.4,
    orientation: 'BILLBOARD_Y',
    color: COLORS.accent,
    position: { x: x + 0.2, y: 1.9, z: 0.5 },
  });
};

const PARAGRAPH =
  'Texts wrap at maxWidth on the last space, or after a hyphen: sharp-edged glyphs at any size.\n\nA blank line above.';
const ANCHORS: TextAnchor[] = ['TOP_LEFT', 'MIDDLE_CENTER', 'BASELINE_LEFT', 'BOTTOM_RIGHT'];

/** Wrapping and alignment: one paragraph wrapped at 3.2 m three ways, and four anchors over their
 * markers */
export const createLayoutStation = (x: number) => {
  // #region text-wrapping (shown in the Hub: features/text, "Layout")
  (['LEFT', 'CENTER', 'RIGHT'] as const).forEach((align, i) => {
    const columnX = x + (i - 1) * 3.6;
    text({
      text: `${align}\n${PARAGRAPH}`,
      size: 0.2,
      maxWidth: 3.2,
      align,
      anchor: 'TOP_CENTER',
      color: i === 1 ? COLORS.accent : COLORS.title,
      position: { x: columnX, y: 2.7, z: 0 },
    });
  });
  // #endregion text-wrapping
  ANCHORS.forEach((anchor, i) => {
    const anchorX = x - 4.5 + i * 3;
    // The anchor point: a small marker the text's box is placed on
    box(
      `layoutAnchor${i}`,
      { x: 0.08, y: 0.08, z: 0.08 },
      { x: anchorX, y: 0.6, z: 0 },
      COLORS.marker
    );
    text({
      text: anchor,
      font: TEXT_SHOWCASE_FONTS.MONO,
      size: 0.22,
      anchor,
      color: COLORS.cool,
      position: { x: anchorX, y: 0.6, z: 0 },
    });
  });
};

/**
 * Attached: a cart sliding on x by the physics step clock with a nameplate attached to its entity
 * (and bound to it), and a counter text entity circling it, rewritten every step.
 * @returns the step system's work: moves both from the step index
 */
export const createAttachedStation = (x: number, world: ECSWorld) => {
  // #region text-attached (shown in the Hub: features/text, "Following an entity")
  const cartId = box('cart', { x: 1.2, y: 0.8, z: 0.8 }, { x, y: CART.y, z: 0 }, '#a04a3a');
  const plate = text({
    text: 'Cart (attached)',
    size: 0.28,
    orientation: 'BILLBOARD_Y',
    anchor: 'BOTTOM_CENTER',
    color: COLORS.title,
  });
  plate.attach({ to: 'ENTITY', entityId: cartId, world });
  plate.setLocalTransform({ position: { x: 0, y: 0.55, z: 0 } });
  bindTextToEntity(plate, cartId, world);
  // #endregion text-attached

  // #region text-entity-counter (shown in the Hub: features/text, "Following an entity")
  const counterId = createTextEntity(
    {
      text: '0',
      font: TEXT_SHOWCASE_FONTS.DIGITS,
      size: 0.5,
      orientation: 'BILLBOARD',
      color: COLORS.accent,
      position: { x: x + ORBIT.radius, y: ORBIT.y, z: 0 },
    },
    { world, appId: 'textShowcaseCounter' }
  );
  const counter = getTextForEntity(counterId, world) as TextObject;

  const cartPos = new THREE.Vector3();
  const counterPos = new THREE.Vector3();
  return (step: number) => {
    const cartX = x + CART.run * Math.sin((step / CART.periodSteps) * Math.PI * 2);
    cartPos.set(cartX, CART.y, 0);
    world.setTransform(cartId, { pos: cartPos });
    const angle = (step / ORBIT.periodSteps) * Math.PI * 2;
    counterPos.set(cartX + ORBIT.radius * Math.cos(angle), ORBIT.y, ORBIT.radius * Math.sin(angle));
    world.setTransform(counterId, { pos: counterPos });
    counter.setText(String(step));
  };
  // #endregion text-entity-counter
};

/**
 * Sharpness: a 3 m Æ, 4 and 6 px SCREEN texts, a long line lying on the ground (grazing from the
 * camera) and a text swinging ±60° on the step clock.
 * @returns the step system's work: turns the swinging text
 */
export const createSharpnessStation = (x: number) => {
  text({
    text: 'Æ',
    size: 3,
    color: COLORS.title,
    anchor: 'BOTTOM_CENTER',
    position: { x: x - 2.5, y: 0, z: -1 },
  });
  text({
    text: 'SCREEN 4 px',
    size: 4,
    sizing: 'SCREEN',
    orientation: 'BILLBOARD',
    color: COLORS.cool,
    position: { x: x + 1.8, y: 2.35, z: 0 },
  });
  text({
    text: 'SCREEN 6 px: the smallest readable',
    size: 6,
    sizing: 'SCREEN',
    orientation: 'BILLBOARD',
    color: COLORS.cool,
    position: { x: x + 1.8, y: 2.6, z: 0 },
  });
  text({
    text: 'A long line lying on the ground, read at a grazing angle from far away: no shimmer, no gaps.',
    size: 0.5,
    color: COLORS.accent,
    anchor: 'MIDDLE_LEFT',
    rotation: { x: -Math.PI / 2, y: 0, z: Math.PI / 2 },
    position: { x: x + 1.5, y: 0.01, z: 4 },
  });
  const turning = text({
    text: 'Swinging',
    size: 0.6,
    color: COLORS.title,
    position: { x: x + 1.8, y: 1.4, z: 0 },
  });
  const rotation = { x: 0, y: 0, z: 0 };
  return (step: number) => {
    // A swing, not a full turn: a plane text's back draws nothing
    rotation.y = TURN_SWING * Math.sin((step / TURN_PERIOD_STEPS) * Math.PI * 2);
    turning.setLocalTransform({ rotation });
  };
};

/** Effects: each effect alone in a column, all four together under them, and two large ones: an
 * outlined, gradient Æ and a soft word */
export const createEffectsStation = (x: number) => {
  const left = x - 3.6;
  const row = (y: number, label: string, effects: TextProps['effects']) =>
    text({
      text: label,
      size: 0.38,
      color: COLORS.title,
      anchor: 'MIDDLE_LEFT',
      effects,
      position: { x: left, y, z: 0 },
    });
  // #region text-effects (shown in the Hub: features/text, "Effects")
  row(2.75, 'Outline 0.06 em', { outline: { width: 0.06, color: COLORS.dark } });
  row(2.2, 'Softness 0.04 em', { softness: 0.04 });
  // A quarter in: halfway to red at each whole second (the scene runner's frozen step shows it)
  row(1.65, 'Pulse every 2 s', {
    pulse: { color: COLORS.marker, period: 2, mix: 1, phase: 0.25 },
  });
  row(1.1, 'Gradient top to bottom', { gradient: { top: COLORS.accent, bottom: COLORS.marker } });
  row(0.55, 'All four together', {
    outline: { width: 0.05, color: COLORS.dark },
    softness: 0.02,
    pulse: { color: '#ffffff', period: 2, mix: 0.5, phase: 0.5 },
    gradient: { top: COLORS.cool, bottom: '#3d6bff' },
  });
  // #endregion text-effects
  text({
    text: 'Æ',
    size: 2,
    color: COLORS.title,
    anchor: 'BOTTOM_CENTER',
    effects: {
      outline: { width: 0.07, color: COLORS.dark },
      gradient: { top: COLORS.accent, bottom: '#ff8a3d' },
    },
    position: { x: x + 2.4, y: 1.1, z: 0 },
  });
  text({
    text: 'blur',
    size: 0.8,
    color: COLORS.dark,
    effects: { softness: 0.15 },
    position: { x: x + 2.4, y: 0.6, z: 0 },
  });
};

/** Glow and shadow: the glows on a dark wall, the shadows on a light one, a SCREEN text with each
 * above them, all in `plexSansDisplay` (a reach of 0.15 em); the far view (`glowFar`) sees the
 * same texts from 25 m */
export const createGlowStation = (x: number) => {
  const wall = { width: 4.2, height: 2.4, gap: 0.6 };
  const darkX = x - (wall.width + wall.gap) / 2;
  const lightX = x + (wall.width + wall.gap) / 2;
  box(
    'glowDarkWall',
    { x: wall.width, y: wall.height, z: 0.2 },
    { x: darkX, y: 1.2, z: 0 },
    COLORS.dark
  );
  box(
    'glowLightWall',
    { x: wall.width, y: wall.height, z: 0.2 },
    { x: lightX, y: 1.2, z: 0 },
    '#d9d3c7'
  );
  const row = (
    wallX: number,
    y: number,
    label: string,
    color: string,
    effects: TextProps['effects']
  ) =>
    text({
      text: label,
      font: TEXT_SHOWCASE_FONTS.DISPLAY,
      size: 0.34,
      color,
      anchor: 'MIDDLE_LEFT',
      effects,
      position: { x: wallX - wall.width / 2 + 0.3, y, z: 0.11 },
    });
  // #region text-glow-shadow (shown in the Hub: features/text, "Effects")
  row(darkX, 1.9, 'Glow 0.12 em', COLORS.title, {
    glow: { radius: 0.12, color: '#ff8a3d' },
  });
  // Past an intensity of 1 the glow is brighter than its colour, its alpha saturated
  row(darkX, 1.2, 'Intensity 2.5', '#ffe2c4', {
    glow: { radius: 0.14, color: '#ff5a2d', intensity: 2.5 },
  });
  row(darkX, 0.5, 'All together', COLORS.title, {
    outline: { width: 0.04, color: '#0d1a33' },
    glow: { radius: 0.14, color: COLORS.cool },
    shadow: { offset: { x: 0.06, y: -0.06 }, softness: 0.08 },
    gradient: { top: '#ffffff', bottom: COLORS.cool },
  });
  row(lightX, 1.9, 'Drop shadow', COLORS.accent, {
    shadow: { offset: { x: 0.05, y: -0.06 }, opacity: 0.7 },
  });
  row(lightX, 1.2, 'Soft 0.12 em', COLORS.title, {
    shadow: { offset: { x: 0.08, y: -0.08 }, softness: 0.12, opacity: 0.9 },
  });
  // A dark glow: a halo that keeps a light text legible on a light ground (an intensity of 2
  // keeps it opaque further out)
  row(lightX, 0.5, 'Dark halo', COLORS.title, {
    glow: { radius: 0.15, color: '#000000', intensity: 2 },
  });
  // #endregion text-glow-shadow
  // SCREEN: the same pixels near and far (its em is 18 px, so its glow's 0.15 em is 2.7 px)
  text({
    text: 'Glow 18 px',
    font: TEXT_SHOWCASE_FONTS.DISPLAY,
    size: 18,
    sizing: 'SCREEN',
    orientation: 'BILLBOARD',
    anchor: 'BOTTOM_CENTER',
    color: COLORS.title,
    effects: { glow: { radius: 0.15, color: '#ff8a3d', intensity: 1.5 } },
    position: { x: darkX, y: wall.height + 0.08, z: 0 },
  });
  text({
    text: 'Shadow 18 px',
    font: TEXT_SHOWCASE_FONTS.DISPLAY,
    size: 18,
    sizing: 'SCREEN',
    orientation: 'BILLBOARD',
    anchor: 'BOTTOM_CENTER',
    color: COLORS.title,
    effects: { shadow: { offset: { x: 0.06, y: -0.08 }, opacity: 0.8 } },
    position: { x: lightX, y: wall.height + 0.08, z: 0 },
  });
};

/** The Fades station's cycle in steps (4 s), each slot's fades (1 s) and its interrupted text's */
const FADE = { cycleSteps: 240, inSteps: 60, outStartSteps: 120, ms: 1000 };
const INTERRUPTED = { inMs: 2000, outMs: 1000, cutSteps: 60 };
/** Each slot's place in the cycle at step 0, in steps: at the scene runner's frozen step (120)
 * the four are mid fade-in, shown, mid fade-out and gone, and so at every 4 s after */
const FADE_SLOT_STARTS = [-90, -30, 30, 90];
const INTERRUPTED_START = -45;

/** A step's place in a cycle that was at `start` at step 0 */
const cyclePlace = (step: number, start: number) =>
  (((step + start) % FADE.cycleSteps) + FADE.cycleSteps) % FADE.cycleSteps;

/**
 * Fades: four texts in a column, each made with `fadeIn` and removed with `dispose({ fade })` on a
 * 4 s cycle a second apart (a plain one, one with effects, a text entity, a SCREEN text), and a
 * 2 s fade-in cut at its half by a 1 s fade-out (seen mid fade-out at the frozen step).
 * @returns the step system's work: makes and removes the texts by the step index
 */
export const createFadesStation = (x: number, world: ECSWorld) => {
  box('fadesWall', { x: 8.4, y: 2.8, z: 0.2 }, { x, y: 1.4, z: 0 }, COLORS.dark);
  const left = x - 3.8;
  // #region text-fades (shown in the Hub: features/text, "Fades")
  const slots: { make: (fadeIn?: number) => TextObject; text: TextObject | null }[] = [
    {
      make: (fadeIn) =>
        text({
          text: 'A plain text',
          size: 0.38,
          color: COLORS.title,
          anchor: 'MIDDLE_LEFT',
          fadeIn,
          position: { x: left, y: 2.35, z: 0.11 },
        }),
      text: null,
    },
    {
      // The effects' layers fade with the fill
      make: (fadeIn) =>
        text({
          text: 'With effects',
          size: 0.38,
          color: COLORS.title,
          anchor: 'MIDDLE_LEFT',
          effects: {
            outline: { width: 0.05, color: '#000000' },
            gradient: { top: COLORS.accent, bottom: COLORS.marker },
          },
          fadeIn,
          position: { x: left, y: 1.8, z: 0.11 },
        }),
      text: null,
    },
    {
      // dispose({ fade }) deletes the entity when the fade ends
      make: (fadeIn) => {
        const entityId = createTextEntity(
          {
            text: 'A text entity',
            font: TEXT_SHOWCASE_FONTS.SANS,
            size: 0.38,
            color: COLORS.cool,
            anchor: 'MIDDLE_LEFT',
            fadeIn,
            position: { x: left, y: 1.25, z: 0.11 },
          },
          { world }
        );
        return getTextForEntity(entityId, world) as TextObject;
      },
      text: null,
    },
    {
      make: (fadeIn) =>
        text({
          text: 'SCREEN 18 px',
          size: 18,
          sizing: 'SCREEN',
          orientation: 'BILLBOARD',
          color: COLORS.accent,
          anchor: 'MIDDLE_LEFT',
          fadeIn,
          position: { x: left, y: 0.7, z: 0.3 },
        }),
      text: null,
    },
  ];
  // #endregion text-fades
  const makeInterrupted = () =>
    text({
      text: 'Interrupted',
      size: 0.6,
      color: COLORS.accent,
      fadeIn: INTERRUPTED.inMs,
      position: { x: x + 2, y: 1.9, z: 0.11 },
    });
  let interrupted: TextObject | null = null;
  text({
    text: 'Left: 4 s cycles, a second apart: 1 s in, 1 s shown, 1 s out, 1 s gone (ease-out). Above: a 2 s fade-in cut at its half by a 1 s fade-out.',
    font: TEXT_SHOWCASE_FONTS.MONO,
    size: 0.15,
    maxWidth: 3.4,
    align: 'LEFT',
    anchor: 'TOP_CENTER',
    color: COLORS.line,
    position: { x: x + 2, y: 1.25, z: 0.11 },
  });

  // The slots shown at the start (in their first half): made without a fade
  slots.forEach((slot, i) => {
    if (cyclePlace(0, FADE_SLOT_STARTS[i]) < FADE.outStartSteps) slot.text = slot.make();
  });

  return (step: number) => {
    slots.forEach((slot, i) => {
      const place = cyclePlace(step, FADE_SLOT_STARTS[i]);
      // #region text-fades-step (shown in the Hub: features/text, "Fades")
      if (place === 0) {
        slot.text?.dispose();
        slot.text = slot.make(FADE.ms);
      } else if (place === FADE.outStartSteps && slot.text) {
        slot.text.dispose({ fade: FADE.ms }); // still live (isFadingOut) until the fade ends
        slot.text = null;
      }
      // #endregion text-fades-step
    });
    const place = cyclePlace(step, INTERRUPTED_START);
    if (place === 0) {
      interrupted?.dispose();
      interrupted = makeInterrupted();
    } else if (place === INTERRUPTED.cutSteps && interrupted) {
      // Out from where the fade-in had reached, over its own second
      interrupted.dispose({ fade: INTERRUPTED.outMs });
      interrupted = null;
    }
  };
};
