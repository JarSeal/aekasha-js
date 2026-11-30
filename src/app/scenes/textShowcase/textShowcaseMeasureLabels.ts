// The text showcase measurement station's label cases (p394 Phase 4, D5's guide): MSDF labels
// (`labels`) against the UI kit's HTML world anchors (`anchors`), the same strings on the same
// moving entities, for `devTools/bench/textMeasure.ts`' `labels` suite. Its own module, imported
// only for these two cases, so the UI kit's anchors and the toolkit's sync aren't in the scene's
// chunk.
import { createGroupEntity, ECSSystemStage, type ECSWorld } from 'aekasha';
import { createLabel } from 'aekasha/text';
import {
  registerWorldAnchorSync,
  unregisterWorldAnchorSync,
  WorldAnchorComponentType,
} from 'aekasha/toolkit/ecs';
import { createWorldAnchorLayer, getHUDRootCMP } from 'aekasha/ui';
import {
  createTextMeasureWall,
  getTextMeasureGrid,
  getTextMeasureString,
  TEXT_MEASURE_WALL,
  type TextMeasureParams,
  type TextMeasureState,
} from './textShowcaseMeasure';

const MOVE_SYSTEM_ID = 'textShowcaseMeasureLabelsMove';
/** The entities' sway on x, metres: about 12 px either way on the bench's 1600 px view of the
 * 32 m wall, so every anchor moves by whole pixels each frame */
const SWAY = { amplitude: 0.25, speed: 0.1 };
/** An anchor as a label: the MSDF label's plate (black at 0.8, rounded) behind 14 px text, no
 * halo, in a stylesheet of the station's (as an app's own CSS would be) */
const ANCHOR_CLASS = 'textMeasureAnchor';
const ANCHOR_CSS = `
.${ANCHOR_CLASS} { --aek-world-anchor-halo: none; }
.${ANCHOR_CLASS} .aekWorldAnchor__body {
  background: rgb(0 0 0 / 0.8); color: #f4efe6; font-size: 14px; line-height: 1.2;
  padding: 3px 6px; border-radius: 4px; white-space: nowrap; text-shadow: none;
}`;

/**
 * Builds a label case: the wall, an entity per grid cell and its label (`labels`: `createLabel`;
 * `anchors`: a world anchor on the HUD root), and the system swaying the moving ones.
 * @returns the state the probe reads, and what the scene's exit calls (the systems, the layer;
 *   the labels go with the scene)
 */
export const createLabelMeasureStation = (params: TextMeasureParams, world: ECSWorld) => {
  createTextMeasureWall();
  const state: TextMeasureState = { params, texts: 0, setTextMs: 0 };
  const grid = getTextMeasureGrid(params.count);
  const isAnchors = params.case === 'anchors';
  const layer = isAnchors ? createWorldAnchorLayer({ cullDistance: 100 }) : null;
  const style = isAnchors ? document.createElement('style') : null;
  if (layer && style) {
    style.textContent = ANCHOR_CSS;
    document.head.append(style);
    getHUDRootCMP().add(layer.cmp);
    registerWorldAnchorSync(world, { layer });
  }

  const entities: number[] = [];
  for (let i = 0; i < params.count; i++) {
    const position = { x: grid.x(i), y: grid.y(i), z: TEXT_MEASURE_WALL.z };
    const entityId = createGroupEntity({ position }, { world });
    entities.push(entityId);
    const text = getTextMeasureString(i);
    if (layer) {
      world.addComponent(entityId, WorldAnchorComponentType.WORLD_ANCHOR, {
        anchor: layer.addAnchor({ content: text, class: ANCHOR_CLASS }),
      });
    } else {
      // The label's defaults: 14 px, facing the camera, on a plate, depth tested
      createLabel({
        id: `textMeasureLabel_${i}`,
        text,
        font: params.font,
        target: entityId,
        world,
      });
    }
  }
  state.texts = isAnchors ? 0 : entities.length;

  const moved = params.move === 'all' ? entities.length : params.move === 'one' ? 1 : 0;
  const pos = { x: 0, y: 0, z: TEXT_MEASURE_WALL.z };
  let frame = 0;
  if (moved > 0) {
    world.addSystem(ECSSystemStage.APP_LOGIC, MOVE_SYSTEM_ID, () => {
      frame++;
      const dx = SWAY.amplitude * Math.sin(frame * SWAY.speed);
      for (let i = 0; i < moved; i++) {
        pos.x = grid.x(i) + dx;
        pos.y = grid.y(i);
        world.setTransform(entities[i], { pos });
      }
    });
  }

  const remove = () => {
    world.removeSystem(MOVE_SYSTEM_ID);
    if (layer) {
      unregisterWorldAnchorSync(world);
      layer.clear();
      layer.cmp.remove();
    }
    style?.remove();
  };
  return { state, remove };
};
