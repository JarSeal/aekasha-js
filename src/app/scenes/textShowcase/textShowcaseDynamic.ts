// The text showcase's Dynamic fonts station (p395 Phase 4): "type your name". A UI kit text field
// in a HUD panel (shown while the camera is near the station) writes the name into a world text
// on a board and into a label over the walk's player, in a dynamic font: `plexSansJpDynamic`
// (IBM Plex Sans JP, an ASCII atlas, its Latin, Greek, Cyrillic, kana and kanji made at runtime),
// or `plexSansDynamic` (IBM Plex Sans, Latin, Greek and Cyrillic) with the panel's switch. A
// character neither atlas holds is drawn as the fallback for a frame or two, then as its glyph
// once the assets worker made it and it landed on the font's pages; one the font's subset lacks
// stays the fallback (Hangul in both, kana and kanji in Plex Sans, Vietnamese's ặ in Plex Sans
// JP). Beside the name a guest book of names in every script, the same font, and under the name
// the font's glyph counts. The panel's keys stop at the panel, so typing moves no player and
// fires no debug key. Its own module, imported by the scene with `import()` after the walk, so
// the UI kit's fields are loaded for it only and every entity made before it keeps its id. It
// stands on a ground of its own east of the scene's, with its own collider: a longer ground
// collider changed the player's path (the scene runner's character path hash).
import * as THREE from 'three/webgpu';
import { ECSSystemStage, getCameraByAppId, type ECSWorld } from 'aekasha';
import { createPhysicsEntity } from 'aekasha/physics';
import { createLabel, createText, getFont, type TextObject } from 'aekasha/text';
import {
  createButton,
  createSegmentedControl,
  createTextField,
  getHUDRootCMP,
  type Field,
} from 'aekasha/ui';
import {
  createTextShowcaseBox,
  createTextShowcaseSign,
  TEXT_SHOWCASE_COLORS as COLORS,
  type TextShowcaseStation,
} from './textShowcaseStations';
import './textShowcaseDynamic.scss';

const SYSTEM_ID = 'textShowcaseDynamic';
/** The station's two dynamic fonts (`plexSansJpDynamic/`, `plexSansDynamic.font.json`) */
const FONTS = [
  { id: 'plexSansJpDynamic', label: 'Plex Sans JP' },
  { id: 'plexSansDynamic', label: 'Plex Sans' },
] as const;
type StationFontId = (typeof FONTS)[number]['id'];

/** The guest book's names and the panel's buttons: one a script, and two that a font can't make
 * whole (its subset lacks them: they keep the fallback) */
const SAMPLES = [
  { script: 'Latin', name: 'Zoë Łukasz' },
  { script: 'Greek', name: 'Ελένη' },
  { script: 'Cyrillic', name: 'Олександр' },
  { script: 'Kana', name: 'さくら' },
  { script: 'Kanji', name: '山田翔太' },
  { script: 'Vietnamese', name: 'Đặng Thị Hà' },
  { script: 'Hangul', name: '김민준' },
] as const;
/** The name at the load: Latin, kana and kanji together, none of them in the ASCII atlas */
const START_NAME = 'Zoë 山田さくら';
const NAME_MAX_LENGTH = 32;
/** The board shows this while the name is empty, the player's label the other */
const EMPTY_NAME = 'Type your name';
const EMPTY_NAMEPLATE = 'Player';

/** The station's ground, from the scene's east edge (x 160) to 11 m past the station's centre */
const GROUND = { x: 2.5, width: 17, depth: 100, color: '#4c5248' };
/** Each thing's place across the station, metres from its centre on x */
const NAME_BOARD = { x: -1.6, y: 1.7, z: -1, width: 5.6, height: 1.5 };
const GUEST_BOOK = { x: 3.3, y: 1.5, z: -1, width: 3.4, height: 2.8 };
/** The player's label: above the capsule's centre, faded out from 12 to 25 m */
const NAMEPLATE = { y: 1.25, fadeNear: 12, fadeFar: 25 };
/** The panel shows while the camera is within this of the station's centre on the ground */
const PANEL_DISTANCE = 15;

/** The station's state while the scene runs: the tab's buttons write through it */
let station: { setName: (name: string) => void; setFont: (id: StationFontId) => void } | null =
  null;

/**
 * The names the scene tab's buttons write (the panel's own buttons).
 * @internal
 */
export const TEXT_SHOWCASE_DYNAMIC_SAMPLES = SAMPLES;

/**
 * Writes a name into the station's board and the player's label (the tab's buttons); a no-op off
 * the scene.
 * @internal
 */
export const setTextShowcaseName = (name: string) => station?.setName(name);

const formatGuestBook = () =>
  ['Guest book', ...SAMPLES.map((sample) => `${sample.name}  · ${sample.script}`)].join('\n');

/** The font's glyphs: the atlas's and the runtime's so far (an evicted glyph's index stays in
 * `glyphCount`) */
const formatCounts = (fontId: StationFontId) => {
  const font = getFont(fontId);
  if (!font) return `${fontId}: not loaded`;
  const runtime = font.glyphCount - font.staticGlyphCount;
  return `${fontId} · ${font.staticGlyphCount} atlas + ${runtime} runtime glyphs`;
};

/**
 * The Dynamic fonts station: its ground and its collider, its sign, the name's board and the guest
 * book, the player's label, the HUD panel and the system that shows it near the station and keeps
 * the glyph counts.
 * @param player the walk's player capsule, which the name's label follows
 * @returns what the scene's exit calls: the panel's and the system's removal (the texts and the
 *   boxes go with the scene)
 */
export const createDynamicFontsStationAsync = async (
  stationDef: TextShowcaseStation,
  player: THREE.Object3D,
  world: ECSWorld
) => {
  const { x } = stationDef;
  const groundId = createTextShowcaseBox(
    'DynamicGround',
    { x: GROUND.width, y: 0.2, z: GROUND.depth },
    { x: x + GROUND.x, y: -0.1, z: 0 },
    GROUND.color
  );
  // A scene-load body: the load's physics hold covers it (p101)
  await createPhysicsEntity({
    colliders: { type: 'BOX', friction: 0.8 },
    body: { rigidType: 'FIXED' },
    target: groundId,
  });
  createTextShowcaseSign(stationDef);
  createTextShowcaseBox(
    'DynamicNameBoard',
    { x: NAME_BOARD.width, y: NAME_BOARD.height, z: 0.15 },
    { x: x + NAME_BOARD.x, y: NAME_BOARD.y, z: NAME_BOARD.z - 0.1 },
    COLORS.dark
  );
  createTextShowcaseBox(
    'DynamicGuestBook',
    { x: GUEST_BOOK.width, y: GUEST_BOOK.height, z: 0.15 },
    { x: x + GUEST_BOOK.x, y: GUEST_BOOK.y, z: GUEST_BOOK.z - 0.1 },
    COLORS.dark
  );

  const state = { name: START_NAME, font: FONTS[0].id as StationFontId };
  // #region text-dynamic-name (shown in the Hub: features/text, "Dynamic fonts")
  // A dynamic font draws any character its subset has: the atlas holds only ASCII, so the rest
  // is drawn as the fallback for a frame or two, then as its glyph once it's made
  const nameText = createText({
    id: 'textShowcase_dynamic_name',
    text: state.name,
    font: 'plexSansJpDynamic',
    size: 0.5,
    maxWidth: NAME_BOARD.width - 0.4,
    color: COLORS.accent,
    position: { x: x + NAME_BOARD.x, y: NAME_BOARD.y + 0.15, z: NAME_BOARD.z },
  });
  // #endregion text-dynamic-name
  const countsText = createText({
    id: 'textShowcase_dynamic_counts',
    text: formatCounts(state.font),
    font: state.font,
    size: 0.15,
    color: COLORS.line,
    anchor: 'BASELINE_CENTER',
    position: { x: x + NAME_BOARD.x, y: NAME_BOARD.y - 0.55, z: NAME_BOARD.z },
  });
  const guestBook = createText({
    id: 'textShowcase_dynamic_guestBook',
    text: formatGuestBook(),
    font: state.font,
    size: 0.2,
    lineHeight: 1.4,
    align: 'LEFT',
    anchor: 'MIDDLE_CENTER',
    color: COLORS.title,
    position: { x: x + GUEST_BOOK.x, y: GUEST_BOOK.y, z: GUEST_BOOK.z },
  });
  const nameplate = createLabel({
    id: 'textShowcase_dynamic_nameplate',
    text: state.name,
    font: state.font,
    target: player,
    offset: { x: 0, y: NAMEPLATE.y, z: 0 },
    fade: { near: NAMEPLATE.fadeNear, far: NAMEPLATE.fadeFar },
  });
  const fontTexts: TextObject[] = [nameText, countsText, guestBook, nameplate];

  let field: Field<string> | null = null;
  const setName = (name: string) => {
    state.name = name;
    nameText.setText(name.trim() ? name : EMPTY_NAME);
    nameplate.setText(name.trim() ? name : EMPTY_NAMEPLATE);
    field?.refresh();
  };
  const setFont = (id: StationFontId) => {
    state.font = id;
    for (const text of fontTexts) text.setFont(id);
  };
  station = { setName, setFont };

  const panel = createPanel(state, setName, setFont);
  field = panel.field;

  // Presentation only: the panel near the station, the counts when the font grew or changed
  const cameraPos = new THREE.Vector3();
  let shownCounts = '';
  let isPanelShown = true;
  world.addSystem(ECSSystemStage.APP_LOGIC, SYSTEM_ID, () => {
    const camera = getCameraByAppId('textShowcaseCamera');
    if (camera) {
      camera.getWorldPosition(cameraPos);
      const isNear = Math.hypot(cameraPos.x - x, cameraPos.z) < PANEL_DISTANCE;
      if (isNear !== isPanelShown) {
        isPanelShown = isNear;
        panel.cmp.elem.style.display = isNear ? '' : 'none';
      }
    }
    const counts = formatCounts(state.font);
    if (counts !== shownCounts) {
      shownCounts = counts;
      countsText.setText(counts);
    }
  });
  return () => {
    station = null;
    world.removeSystem(SYSTEM_ID);
    panel.cmp.remove();
  };
};

/** The HUD panel: the name's field, the font switch and a button per sample name */
const createPanel = (
  state: { name: string; font: StationFontId },
  setName: (name: string) => void,
  setFont: (id: StationFontId) => void
) => {
  const panel = getHUDRootCMP().add({
    class: 'textShowcaseDynamicHud',
    attr: { role: 'group', 'aria-label': 'Dynamic fonts: your name' },
  });
  // The panel's keys are its own: a key typed into the field (W, Space, H) reaches neither the
  // walk's action maps nor the debug keys, which listen on the window. Keyups pass, so a key held
  // before the field took the focus is let go
  panel.elem.addEventListener('keydown', (e) => e.stopPropagation());
  // #region text-dynamic-field (shown in the Hub: features/text, "Dynamic fonts")
  const field = createTextField({
    label: 'Your name',
    get: () => state.name,
    set: (name) => setName(name),
    placeholder: 'Type a name in any script',
    maxLength: NAME_MAX_LENGTH,
    live: true, // every keystroke writes the world text
  });
  // #endregion text-dynamic-field
  panel.add(field.cmp);
  panel.add(
    createSegmentedControl<StationFontId>({
      label: 'Font',
      get: () => state.font,
      set: (id) => setFont(id),
      options: FONTS.map((font) => ({ value: font.id, label: font.label })),
      fill: true,
    }).cmp
  );
  const samples = panel.add({ class: 'textShowcaseDynamicHud__samples' });
  for (const sample of SAMPLES) {
    samples.add(
      createButton({
        label: sample.name,
        size: 'sm',
        variant: 'secondary',
        tooltip: sample.script,
        onClick: () => setName(sample.name),
      }).cmp
    );
  }
  return { cmp: panel, field };
};
