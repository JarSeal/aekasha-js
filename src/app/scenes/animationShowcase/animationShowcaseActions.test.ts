import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { AnimGraphDef } from 'aekasha/animation';
import {
  CARRY_FLOOR_PLACES,
  CARRY_WAYS,
  CRATES,
  describeActionEvent,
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

  it('holds the items by their handles: the crate by its sides, the lantern over its top', () => {
    const scene = JSON.parse(
      fs.readFileSync(path.join(__dirname, 'animationShowcase.scene.json'), 'utf8')
    ) as { geometries: { id: string; params: Record<string, number> }[] };
    const geometry = (id: string) => scene.geometries.find((each) => each.id === id)?.params;
    // The crates' widths are their geometries' (the HAND_IKs' handles at their sides' centres)
    for (const { geo, width } of Object.values(CRATES)) {
      expect(geometry(geo)?.width).toBe(width);
      expect(geometry(geo)?.height).toBe(CARRY_WAYS.CARRY.halfHeight * 2);
    }
    // The clips' crate: the right hand on its right side's centre
    expect(CARRY_WAYS.CARRY.handle).toEqual({ x: -CRATES.CLIP.width / 2, y: 0, z: 0 });
    expect(CARRY_WAYS.CARRY.hangsInIdle).toBe(false);
    // The lantern by its handle 4 cm over its top, where the clips' fist closes, throughout
    const lantern = geometry('animationShowcaseLanternGeo');
    expect(lantern?.height).toBe(CARRY_WAYS.CARRY_ONE_HAND.halfHeight * 2);
    expect(CARRY_WAYS.CARRY_ONE_HAND.handle).toEqual({ x: 0, y: 0.14, z: 0 });
    expect(CARRY_WAYS.CARRY_ONE_HAND.hangsInIdle).toBe(true);
  });

  it('describes an event for the label', () => {
    expect(describeActionEvent('REFUSED', 'throw')).toBe('throw REFUSED');
  });
});
