import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import {
  getCopyX,
  getCopyZ,
  getRowPose,
  isInRowView,
  SHOWCASE_ROWS,
  UPPER_BODY_GAIT_LABELS,
  UPPER_BODY_STANCE_LABELS,
} from './animationShowcaseRows';
import { LOCOMOTION_STANCE_LABELS } from './animationShowcaseStances';
import {
  AIM_TARGET,
  getUpperBodyCopy,
  getUpperBodyHeaders,
  HEADER_SIZE,
  LOOK_ORB,
  UPPER_BODY_LABEL_FADE,
  UPPER_BODY_GAITS,
  UPPER_BODY_STANCES,
  writeLookOrb,
} from './animationShowcaseUpperBody';

const row = SHOWCASE_ROWS.find(({ id }) => id === 'upperBody')!;

test('the block: a copy per gait and stance, labelled as the row module says', () => {
  expect(UPPER_BODY_GAITS.map(({ label }) => label)).toEqual(UPPER_BODY_GAIT_LABELS);
  expect(UPPER_BODY_STANCES.map((stance) => LOCOMOTION_STANCE_LABELS[stance])).toEqual(
    UPPER_BODY_STANCE_LABELS
  );
  expect(row.lines?.columns).toBe(UPPER_BODY_GAITS.length);
  expect(row.copies).toHaveLength(UPPER_BODY_GAITS.length * UPPER_BODY_STANCES.length);
  row.copies.forEach(({ label }, i) => {
    const { gait, stance } = getUpperBodyCopy(i);
    expect(label).toBe(`${gait.label} · ${LOCOMOTION_STANCE_LABELS[stance]}`);
  });
  // The crate line: the clips' crate and the wide one side by side
  const crates = row.copies.flatMap((_, i) =>
    getUpperBodyCopy(i).stance === 'CARRY' ? [getUpperBodyCopy(i).crate] : []
  );
  expect(crates).toEqual(['CLIP', 'WIDE', 'CLIP', 'WIDE']);
});

test('the gaits: their states are the graph’s, the moving ones forward at a blend point', () => {
  const graph = JSON.parse(
    readFileSync(
      new URL(
        '../../../toolkit/animations/humanoidLocomotion/humanoidLocomotion.animGraph.json',
        import.meta.url
      ),
      'utf8'
    )
  ) as { facts: { locomotionState: { names: string[] } } };
  for (const gait of UPPER_BODY_GAITS) {
    expect(graph.facts.locomotionState.names).toContain(gait.locomotionState);
    expect(gait.speed > 0, gait.label).toBe(gait.locomotionState !== 'IDLE');
  }
});

test('every copy, its label and a pistol copy’s target inside the area and in its preset', () => {
  const area = row.area!;
  for (let i = 0; i < row.copies.length; i++) {
    const x = getCopyX(row, i);
    const z = getCopyZ(row, i);
    const points: [number, number, number][] = [
      [x, 0, z],
      [x, row.height, z],
    ];
    if (getUpperBodyCopy(i).stance === 'PISTOL')
      points.push([x, AIM_TARGET.up, z + AIM_TARGET.ahead]);
    for (const [px, py, pz] of points) {
      const at = `copy ${i}: ${px}, ${py}, ${pz}`;
      expect(px >= area.minX && px <= area.maxX && pz >= area.minZ && pz <= area.maxZ, at).toBe(
        true
      );
      for (const aspect of [16 / 9, 4 / 3]) {
        expect(isInRowView(row, 50, aspect, px, py, pz), at).toBe(true);
      }
    }
  }
});

test('the pistols’ line is the front one, so its targets stand clear of the other lines', () => {
  const front = getCopyZ(row, 0);
  row.copies.forEach((_copy, i) => {
    const isPistol = getUpperBodyCopy(i).stance === 'PISTOL';
    expect(getCopyZ(row, i) === front, `copy ${i}`).toBe(isPistol);
  });
});

test('the headers: a gait’s over each column in front, a stance’s left of each line, in view', () => {
  const headers = getUpperBodyHeaders(row);
  expect(headers.map(({ text }) => text)).toEqual([
    ...UPPER_BODY_GAIT_LABELS,
    ...UPPER_BODY_STANCE_LABELS,
  ]);
  const area = row.area!;
  const targetsZ = getCopyZ(row, 0) + AIM_TARGET.ahead;
  for (const { text, x, z, anchor } of headers) {
    // A stance's header ends at its x: about 0.6 of its size a character to the left of it
    const left = anchor === 'BOTTOM_RIGHT' ? x - text.length * 0.6 * HEADER_SIZE : x;
    if (anchor === 'BOTTOM_CENTER') expect(z, text).toBeGreaterThan(targetsZ);
    else expect(x, text).toBeLessThan(getCopyX(row, 0));
    for (const px of [left, x]) {
      expect(px >= area.minX && px <= area.maxX && z >= area.minZ && z <= area.maxZ, text).toBe(
        true
      );
      expect(isInRowView(row, 50, 16 / 9, px, 0.3, z), text).toBe(true);
    }
  }
});

test('the labels whole within the preset, gone from the landings row’s', () => {
  const own = getRowPose(row, 50, 16 / 9).pos;
  const landings = getRowPose(SHOWCASE_ROWS.find(({ id }) => id === 'landings')!, 50, 16 / 9).pos;
  for (let i = 0; i < row.copies.length; i++) {
    const [x, y, z] = [getCopyX(row, i), 2.1, getCopyZ(row, i)];
    const distance = (pos: { x: number; y: number; z: number }) =>
      Math.hypot(x - pos.x, y - pos.y, z - pos.z);
    expect(distance(own), `copy ${i}`).toBeLessThan(UPPER_BODY_LABEL_FADE.near);
    expect(distance(landings), `copy ${i}`).toBeGreaterThan(UPPER_BODY_LABEL_FADE.far);
  }
});

// p403 Phase 3
test('the look’s orb: across the block in front of the front line, in the preset, ahead of every copy', () => {
  const area = row.area!;
  const left = getCopyX(row, 0);
  const right = getCopyX(row, UPPER_BODY_GAITS.length - 1);
  const front = getCopyZ(row, 0);
  const at = { x: 0, y: 0, z: 0 };
  let least = Infinity;
  let most = -Infinity;
  for (let time = 0; time < LOOK_ORB.period; time += 0.05) {
    writeLookOrb(row, time, at);
    least = Math.min(least, at.x);
    most = Math.max(most, at.x);
    const where = `${time.toFixed(2)} s: ${at.x.toFixed(2)}`;
    expect(at.z, where).toBeGreaterThan(front);
    // Short of the pistols' targets, so it never passes in front of one's laser-straight line
    expect(at.z, where).toBeLessThan(front + AIM_TARGET.ahead);
    expect(at.x >= area.minX && at.x <= area.maxX, where).toBe(true);
    for (const aspect of [16 / 9, 4 / 3]) {
      expect(isInRowView(row, 50, aspect, at.x, at.y, at.z), where).toBe(true);
    }
    // Ahead of every copy (within LOOK_AT's 100° of its forward, +z): none lets it go
    for (let i = 0; i < row.copies.length; i++) {
      const angle = Math.atan2(Math.abs(at.x - getCopyX(row, i)), at.z - getCopyZ(row, i));
      expect(angle, `${where}, copy ${i}`).toBeLessThan((100 * Math.PI) / 180);
    }
  }
  expect(least).toBeCloseTo(left - LOOK_ORB.beyond, 1);
  expect(most).toBeCloseTo(right + LOOK_ORB.beyond, 1);
  // At the scene runner's probe (2 s), right of the centre
  expect(writeLookOrb(row, 2, at).x).toBeGreaterThan((left + right) / 2);
});
