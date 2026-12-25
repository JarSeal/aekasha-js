import { ComponentType, getECSWorld, getEntityIdByAppId, lwarn } from 'aekasha';
import { getAnimState, getAnimStatePart } from 'aekasha/animation';
import { getCharacterById, type DynamicCharacterState } from 'aekasha/character';
import { createLabel } from 'aekasha/text';
import { getLandingLegs, LANDING_COPIES } from './animationShowcaseLandingLegs';
import type { LocomotionRunner } from './animationShowcaseLocomotion';
import { getCopyX, type ShowcaseRow } from './animationShowcaseRows';

// animationShowcase's landings row (p389 Phase 1 section 3): its JSON characters' runners for the
// locomotion script (`animationShowcaseLocomotion.ts`, which runs every row's in one step system;
// the legs are `animationShowcaseLandingLegs.ts`'), and a label over each: its drop, its base
// AnimState and Phrase part, the impact layer's dip, its body's locomotion state and its leg (but
// the drop's, which the first line says).

const FONT = 'plexSans';
/** How high over its character a label stands, m (the locomotion row's) */
const LABEL_Y = 2.1;
/** The labels' distance fade (m, from the camera): whole within the row's preset at 16:9 (33 m at
 * most: a body lifted 5.5 m at a jog's run-up; at 4:3 the farthest fade a little), gone from the
 * overview (38 m and more: a jog's run-out, a lift) and the presets in front of it (the locomotion
 * row's labels' reason) */
export const LANDING_LABEL_FADE = { near: 35, far: 38 };

/** The row's copies as the locomotion script's runners (each at its copy's place, its own legs) */
export const getLandingRunners = (row: ShowcaseRow): LocomotionRunner[] =>
  row.copies.map(({ character }, i) => ({
    characterId: character!,
    x: getCopyX(row, i),
    z: row.z,
    isMirrored: false,
    legs: getLandingLegs(LANDING_COPIES[i]),
  }));

/** What the row's owner gives it: a runner's leg's label (the script's), where its frame updates
 * go */
export type LandingsRowOptions = {
  getLegLabel: (characterId: string) => string;
  addUpdate: (update: () => void) => void;
};

/** The row's labels, over its JSON characters (made by the scene load), and their frame updates */
export const showLandingsRow = (row: ShowcaseRow, opts: LandingsRowOptions) => {
  const world = getECSWorld();
  row.copies.forEach(({ character, label: name }) => {
    const entityId = getEntityIdByAppId(character!, world);
    if (entityId === undefined || !world.getComponent(entityId, ComponentType.ANIMATION)) {
      lwarn(
        `animationShowcase: the scene JSON's character "${character}" has no animated instance.`
      );
      return;
    }
    const label = createLabel({
      id: `${character}:label`,
      font: FONT,
      target: entityId,
      offset: { x: 0, y: LABEL_Y, z: 0 },
      fade: LANDING_LABEL_FADE,
    });
    let shown = '';
    opts.addUpdate(() => {
      const state = getAnimState(entityId, 'base') ?? '—';
      const part = getAnimStatePart(entityId, 'base');
      const dip = getAnimState(entityId, 'impact') === 'dip' ? ' · dip' : '';
      const body = (
        getCharacterById(character!)?.controller?.state as
          | Readonly<DynamicCharacterState>
          | undefined
      )?.locomotionState;
      // The leg only when it isn't the drop (the first line's): `stop`, `back`, `standing`
      const leg = opts.getLegLabel(character!);
      const legWords = leg.startsWith('dropped') ? '' : ` · ${leg}`;
      const text = `${name}\n${state}${part ? ` · ${part}` : ''}${dip}\nbody ${body ?? '—'}${legWords}`;
      if (text === shown) return;
      shown = text;
      label.setText(text);
    });
  });
};
