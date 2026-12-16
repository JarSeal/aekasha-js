import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { AnimGraphDef } from 'aekasha/animation';
import {
  EXERTION,
  HIT_AREA_LABELS,
  HIT_DART,
  LOCOMOTION_HITS,
  parseHeldExertion,
  stepExertion,
  writeHitDartOffset,
} from './animationShowcaseHits';
import {
  AIM_TARGET,
  LOCOMOTION_STANCE_SECONDS,
  LOCOMOTION_STANCES,
} from './animationShowcaseStances';

const graph = JSON.parse(
  fs.readFileSync(
    path.join(
      __dirname,
      '../../../toolkit/animations/humanoidLocomotion/humanoidLocomotion.animGraph.json'
    ),
    'utf8'
  )
) as AnimGraphDef;

describe("the locomotion row's hits", () => {
  it('land within their turn, in order, past the probes', () => {
    for (const stance of LOCOMOTION_STANCES) {
      const times = LOCOMOTION_HITS[stance].map(({ at }) => at);
      expect(times).toEqual([...times].sort((a, b) => a - b));
      expect(times[0]).toBeGreaterThanOrEqual(4);
      expect(times.at(-1)).toBeLessThan(LOCOMOTION_STANCE_SECONDS[stance]);
    }
    // `locomotionActions`' probe, 13 s into the unarmed turn: no hit over the throw till then, from
    // the clock's start at 11 s
    expect(LOCOMOTION_HITS.UNARMED.some(({ at }) => at > 11 && at <= 13.2)).toBe(false);
  });

  it("set the toolkit graph's Facts: every area, every side, one over another", () => {
    const { hitArea, hitStrength, hitYaw, hit } = graph.facts!;
    expect(hitYaw).toBeDefined();
    expect(hitStrength).toBeDefined();
    expect(hit).toEqual({ type: 'TRIGGER' });
    const names = (hitArea as unknown as { names: string[] }).names;
    expect(Object.keys(HIT_AREA_LABELS).sort()).toEqual([...names].sort());
    const hits = LOCOMOTION_STANCES.flatMap((stance) => LOCOMOTION_HITS[stance]);
    expect(new Set(hits.map(({ area }) => area))).toEqual(new Set(names));
    for (const side of [0, 90, 180, -90]) {
      expect(hits.some(({ area, from }) => area === 'CHEST' && from === side)).toBe(true);
    }
    for (const { strength = 1 } of hits) {
      expect(strength).toBeGreaterThan(0);
      expect(strength).toBeLessThanOrEqual(1);
    }
    // A hit during a hit: the second within the chest's clip (0.33 s)
    const { UNARMED } = LOCOMOTION_HITS;
    expect(UNARMED.some(({ at }, i) => i > 0 && at - UNARMED[i - 1].at < 0.33)).toBe(true);
  });

  it('are marked on the side they come from, over the ground', () => {
    const out = { x: 0, y: 0, z: 0 };
    for (const from of [0, 90, 180, -90]) {
      writeHitDartOffset({ at: 0, area: 'CHEST', from }, out);
      const degrees = (Math.atan2(out.x, out.z) * 180) / Math.PI;
      expect(Math.cos(((degrees - from) * Math.PI) / 180)).toBeCloseTo(1);
      expect(Math.hypot(out.x, out.z)).toBeCloseTo(HIT_DART.distance);
      expect(out.y + AIM_TARGET.bodyCentre).toBeGreaterThan(1);
    }
  });
});

describe("the locomotion row's exertion", () => {
  it('rises while a body sprints, falls slower after, and stays in 0-1', () => {
    let exertion = 0;
    for (let t = 0; t < EXERTION.riseSeconds / 2 - 1e-6; t += 0.1) {
      exertion = stepExertion(exertion, 8.25, 0.1);
    }
    expect(exertion).toBeCloseTo(0.5);
    // A jog rests it
    expect(stepExertion(exertion, 5.36, 0.8)).toBeCloseTo(0.5 - 0.8 / EXERTION.fallSeconds);
    expect(stepExertion(0.99, 8.25, 1)).toBe(1);
    expect(stepExertion(0.01, 0, 1)).toBe(0);
  });

  it('is held by the parameter, clamped, and by nothing else', () => {
    expect(parseHeldExertion('0.3')).toBeCloseTo(0.3);
    expect(parseHeldExertion('0')).toBe(0);
    expect(parseHeldExertion('7')).toBe(1);
    expect(parseHeldExertion('-1')).toBe(0);
    expect(parseHeldExertion('')).toBeNull();
    expect(parseHeldExertion('tired')).toBeNull();
    expect(parseHeldExertion(null)).toBeNull();
  });
});
