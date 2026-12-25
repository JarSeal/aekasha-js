import { expect, test } from 'vitest';
import scene from './animationShowcase.scene.json';
import {
  getFallSeconds,
  getLandingLegs,
  getLiftSeconds,
  LANDING_CONTACT,
  LANDING_COPIES,
  LANDING_ROUND,
  LANDING_ROW_CHARACTERS,
  LANDING_RUN_OUT,
  LANDING_RUN_UP,
} from './animationShowcaseLandingLegs';
import { getLandingRunners, LANDING_LABEL_FADE } from './animationShowcaseLandings';
import { LOCOMOTION_HEIGHT } from './animationShowcaseLocomotionLegs';
import {
  getCopyX,
  getRowPose,
  isInRowView,
  OVERVIEW_POSE,
  SHOWCASE_ROWS,
} from './animationShowcaseRows';

const row = SHOWCASE_ROWS.find(({ id }) => id === 'landings')!;
/** The scene runner's probe, s (120 steps at 60 Hz) */
const PROBE_SECONDS = 2;

test("the row's JSON characters: the locomotion row's asset, at their places, facing the camera", () => {
  LANDING_ROW_CHARACTERS.forEach((id, i) => {
    expect(row.copies[i].character).toBe(id);
    const entry = scene.characters.find((character) => character.id === id)!;
    expect(entry.character, id).toBe('animationShowcaseLocomotion');
    expect(entry.position.x).toBeCloseTo(getCopyX(row, i));
    // A jog's run-up starts behind its place
    expect(entry.position.z).toBe(row.z - (LANDING_COPIES[i].isMoving ? LANDING_RUN_UP : 0));
    expect(entry.rotation?.y).toBeCloseTo(-Math.PI / 2);
  });
  expect(getLandingRunners(row).map(({ characterId }) => characterId)).toEqual(
    LANDING_ROW_CHARACTERS
  );
});

test('every copy is lifted once a round, landing at the same time, before the probe', () => {
  expect(LANDING_CONTACT).toBeLessThan(PROBE_SECONDS);
  for (const copy of LANDING_COPIES) {
    const legs = getLandingLegs(copy);
    const lift = getLiftSeconds(copy);
    expect(lift, copy.label).toBeGreaterThan(0);
    expect(lift + getFallSeconds(copy.height)).toBeCloseTo(LANDING_CONTACT);
    const lifted = legs.filter((leg) => leg.lift !== undefined);
    expect(lifted, copy.label).toHaveLength(1);
    expect(lifted[0].lift).toBe(copy.height);
    // Standing, the lift is the start of the wait that follows the one until it; at a jog, timed
    // into the run-up, the first leg
    if (copy.isMoving) expect(legs.indexOf(lifted[0])).toBe(0);
    else expect(legs[0]).toMatchObject({ kind: 'WAIT', until: lift });
    expect(lifted[0].startAt ?? lift).toBeCloseTo(lift);
    // The round ends with a wait until its length
    expect(legs[legs.length - 1]).toMatchObject({ kind: 'WAIT', until: LANDING_ROUND });
  }
});

test("the copies' paths, their lifts and their labels in the preset's view (not the overview's labels), over the ground body", () => {
  const ground = scene.physicsBodies.find(({ id }) => id === 'animationShowcaseLandingGround')!;
  const [box] = ground.colliders;
  const pose = getRowPose(row, 50, 16 / 9);
  LANDING_COPIES.forEach((copy, i) => {
    const x = getCopyX(row, i);
    const zs = copy.isMoving ? [row.z - LANDING_RUN_UP, row.z + LANDING_RUN_OUT] : [row.z];
    for (const z of zs) {
      expect(Math.abs(x - ground.position.x) + 1, `${copy.label} x`).toBeLessThan(box.hx);
      expect(Math.abs(z - ground.position.z) + 1, `${copy.label} z ${z}`).toBeLessThan(box.hz);
      const top = copy.height + LOCOMOTION_HEIGHT;
      for (const y of [0, top]) {
        for (const aspect of [16 / 9, 4 / 3]) {
          expect(isInRowView(row, 50, aspect, x, y, z), `${copy.label} ${y}, ${z}`).toBe(true);
        }
        // A label whole within the preset (its fade starts past it)
        const distance = Math.hypot(x - pose.pos.x, y + 2 - pose.pos.y, z - pose.pos.z);
        expect(distance, `${copy.label} label`).toBeLessThan(LANDING_LABEL_FADE.near);
        // And gone from the overview, which looks over the row (its fade ends before it)
        const { pos } = OVERVIEW_POSE;
        const fromOverview = Math.hypot(x - pos.x, y + 2 - pos.y, z - pos.z);
        expect(fromOverview, `${copy.label} label from the overview`).toBeGreaterThan(
          LANDING_LABEL_FADE.far
        );
      }
    }
  });
});
