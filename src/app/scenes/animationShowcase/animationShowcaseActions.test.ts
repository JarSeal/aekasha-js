import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { AnimGraphDef } from 'aekasha/animation';
import {
  CARRY_FLOOR_PLACES,
  CARRY_HANG_SECONDS,
  CARRY_WAYS,
  describeActionEvent,
  getCarryHangShare,
  getCarryWay,
  isActionDue,
  LOCOMOTION_ACTIONS,
  PICK_UP_WAIT,
  THROW_ARC,
  writeThrowArc,
} from './animationShowcaseActions';
import { LOCOMOTION_STANCE_SECONDS, LOCOMOTION_STANCES } from './animationShowcaseStances';

const TOOLKIT = path.join(__dirname, '../../../toolkit');
const graph = JSON.parse(
  fs.readFileSync(
    path.join(TOOLKIT, 'animations/humanoidLocomotion/humanoidLocomotion.animGraph.json'),
    'utf8'
  )
) as AnimGraphDef;
/** The graph's actions: the triggers an AnimState names */
const actions = new Set(
  graph.layers.flatMap(({ states }) => states.flatMap(({ action }) => (action ? [action] : [])))
);

describe("the locomotion row's actions", () => {
  it("ask for the toolkit graph's actions and triggers, each turn's inside it, in order", () => {
    for (const stance of LOCOMOTION_STANCES) {
      const requests = LOCOMOTION_ACTIONS[stance];
      for (const { at, action, trigger } of requests) {
        expect(at, `${stance} ${action ?? trigger}`).toBeGreaterThan(0);
        expect(at).toBeLessThan(LOCOMOTION_STANCE_SECONDS[stance]);
        if (action) expect(actions, action).toContain(action);
        else expect(graph.facts?.[trigger!]).toEqual({ type: 'TRIGGER' });
      }
      const times = requests.map(({ at }) => at);
      expect(times).toEqual([...times].sort((a, b) => a - b));
    }
    // Every gesture and body action of the graph is asked for unarmed, the guns' armed
    expect(LOCOMOTION_ACTIONS.UNARMED.map(({ action, trigger }) => action ?? trigger)).toEqual([
      'interact',
      'yes',
      'no',
      'take',
      'throw',
      'interactLow',
      'dance',
      'stopAction',
    ]);
    expect(new Set(LOCOMOTION_ACTIONS.PISTOL.map(({ action }) => action))).toEqual(
      new Set(['fire', 'reload', 'interact'])
    );
  });

  it("start after the scene runner's probe (2 s), unarmed and armed first", () => {
    expect(LOCOMOTION_ACTIONS.UNARMED[0].at).toBeGreaterThan(2);
    expect(LOCOMOTION_ACTIONS.PISTOL[0].at).toBeGreaterThan(2);
  });

  it('are due once, between the last frame and this one', () => {
    const [first] = LOCOMOTION_ACTIONS.UNARMED;
    expect(isActionDue(first, -1, first.at)).toBe(true);
    expect(isActionDue(first, first.at, first.at + 0.1)).toBe(false);
    expect(isActionDue(first, first.at - 0.1, first.at - 0.01)).toBe(false);
  });

  it('get and leave the carries by the graph’s actions, the items held at the rigs’ sockets', () => {
    expect(getCarryWay('PISTOL')).toBeNull();
    expect(getCarryWay('CARRY')).toBe(CARRY_WAYS.CARRY);
    for (const way of Object.values(CARRY_WAYS)) {
      expect(actions).toContain(way.pickUp);
      expect(actions).toContain(way.putDown);
    }
    const rigSockets = (rig: string) =>
      Object.keys(
        (
          JSON.parse(
            fs.readFileSync(path.join(TOOLKIT, `models/characters/${rig}/${rig}.rig.json`), 'utf8')
          ) as { sockets: Record<string, unknown> }
        ).sockets
      );
    for (const rig of ['aekashaMannequin', 'mpfbHuman']) {
      for (const way of Object.values(CARRY_WAYS)) {
        expect(rigSockets(rig)).toEqual(expect.arrayContaining([way.gripSocket, way.holdSocket]));
      }
    }
    // A switch from the pistol plays its holster (1.23 s) before the pick-up can start
    expect(PICK_UP_WAIT).toBeGreaterThan(1.3);
    // Each copy's items stand ahead of it, the lantern to its right
    for (const places of Object.values(CARRY_FLOOR_PLACES)) {
      expect(places.crate.z).toBeGreaterThan(0.4);
      expect(places.lantern.x).toBeLessThan(0);
    }
  });

  it('throws the ball ahead and up, falling back under its height within its time', () => {
    const out = { ahead: 0, up: 0 };
    expect(writeThrowArc(0, out)).toEqual({ ahead: 0, up: 0 });
    writeThrowArc(0.2, out);
    expect(out.ahead).toBeCloseTo(THROW_ARC.ahead * 0.2);
    expect(out.up).toBeGreaterThan(0);
    expect(writeThrowArc(THROW_ARC.seconds, out).up).toBeLessThan(-1);
  });

  it('eases a hanging item’s hang in after the grip and out over the put-down', () => {
    expect(getCarryHangShare(0, false)).toBe(0);
    expect(getCarryHangShare(CARRY_HANG_SECONDS / 2, false)).toBeCloseTo(0.5);
    expect(getCarryHangShare(CARRY_HANG_SECONDS * 2, false)).toBe(1);
    expect(getCarryHangShare(0, true)).toBe(1);
    expect(getCarryHangShare(CARRY_HANG_SECONDS, true)).toBe(0);
    // The crate doesn't hang; the lantern hangs under the fist as before p386 Phase 4
    expect(CARRY_WAYS.CARRY.hang).toBe(0);
    expect(CARRY_WAYS.CARRY_ONE_HAND.hang).toBeCloseTo(0.14);
  });

  it('describes an event for the label', () => {
    expect(describeActionEvent('REFUSED', 'throw')).toBe('throw REFUSED');
  });
});
