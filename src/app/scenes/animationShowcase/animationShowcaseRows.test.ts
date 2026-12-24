import * as THREE from 'three';
import { expect, test } from 'vitest';
import keys from './animationShowcaseKeys.inputMap.json';
import scene from './animationShowcase.scene.json';
import {
  FRONT_STAGE_Z,
  getCopyX,
  getCopyZ,
  getRowPose,
  GRAPH_ROW_CHARACTER,
  LOCOMOTION_ROW_CHARACTERS,
  OVERVIEW_POSE,
  SHOWCASE_ROWS,
} from './animationShowcaseRows';

test('the rows: unique ids, the stage’s front to back then the front stage’s outward, a key each after the overview', () => {
  const ids = SHOWCASE_ROWS.map((row) => row.id);
  expect(new Set(ids).size).toBe(ids.length);
  const front = SHOWCASE_ROWS.findIndex(({ z }) => z > FRONT_STAGE_Z);
  expect(front).toBeGreaterThan(0);
  for (let i = 1; i < SHOWCASE_ROWS.length; i++) {
    const isFrontStage = SHOWCASE_ROWS[i].z > FRONT_STAGE_Z;
    expect(isFrontStage, SHOWCASE_ROWS[i].id).toBe(i >= front);
    // The stage's front to back; the front stage's each in front of the last (behind its camera)
    if (i < front) expect(SHOWCASE_ROWS[i].z).toBeLessThan(SHOWCASE_ROWS[i - 1].z);
    if (i > front) expect(SHOWCASE_ROWS[i].z).toBeGreaterThan(SHOWCASE_ROWS[i - 1].z);
  }
  expect(Object.keys(keys.actions)).toEqual(['overview', ...ids].map((_id, i) => `view${i}`));
});

test('a row’s preset frames every copy of it at the camera’s aspect (not a row with its own)', () => {
  for (const aspect of [16 / 9, 4 / 3]) {
    for (const row of SHOWCASE_ROWS.filter(({ pose }) => !pose)) {
      const { pos, look } = getRowPose(row, 50, aspect);
      const camera = new THREE.PerspectiveCamera(50, aspect, 0.1, 300);
      camera.position.set(pos.x, pos.y, pos.z);
      camera.lookAt(look.x, look.y, look.z);
      camera.updateMatrixWorld();
      for (let i = 0; i < row.copies.length; i++) {
        for (const y of [0, row.height]) {
          const ndc = new THREE.Vector3(getCopyX(row, i), y, getCopyZ(row, i)).project(camera);
          expect(Math.abs(ndc.x), `${row.id} copy ${i}`).toBeLessThan(1);
          expect(Math.abs(ndc.y), `${row.id} copy ${i}`).toBeLessThan(1);
        }
      }
    }
  }
});

test('an area’s preset frames its corners, and neither the overview nor a row behind it sees it', () => {
  const rows = SHOWCASE_ROWS.filter(({ area }) => area);
  expect(rows.map(({ id }) => id)).toEqual(['locomotion', 'upperBody', 'landings']);
  for (const aspect of [16 / 9, 4 / 3]) {
    for (const row of rows) {
      const area = row.area!;
      const { pos, look } = getRowPose(row, 50, aspect);
      const camera = new THREE.PerspectiveCamera(50, aspect, 0.1, 300);
      camera.position.set(pos.x, pos.y, pos.z);
      camera.lookAt(look.x, look.y, look.z);
      camera.updateMatrixWorld();
      for (const x of [area.minX, area.maxX]) {
        for (const z of [area.minZ, area.maxZ]) {
          const ndc = new THREE.Vector3(x, 0, z).project(camera);
          expect(Math.abs(ndc.x), `${row.id} ${x}, ${z}`).toBeLessThan(1);
          expect(Math.abs(ndc.y), `${row.id} ${x}, ${z}`).toBeLessThan(1);
        }
      }
      // The overview and the presets of the rows behind it: no point of the area (a metre's grid,
      // on the ground and at the row's height) in their views. A row in front of it looks back over
      // it (the front stage's over the whole stage)
      const others = [
        OVERVIEW_POSE,
        ...SHOWCASE_ROWS.filter((other) => other.z < row.z).map((other) =>
          getRowPose(other, 50, aspect)
        ),
      ];
      for (const other of others) {
        const view = new THREE.PerspectiveCamera(50, aspect, 0.1, 300);
        view.position.set(other.pos.x, other.pos.y, other.pos.z);
        view.lookAt(other.look.x, other.look.y, other.look.z);
        view.updateMatrixWorld();
        for (let x = area.minX; x <= area.maxX; x++) {
          for (let z = area.minZ; z <= area.maxZ; z++) {
            for (const y of [0, row.height]) {
              const ndc = new THREE.Vector3(x, y, z).project(view);
              const isSeen = Math.abs(ndc.x) < 1 && Math.abs(ndc.y) < 1 && Math.abs(ndc.z) < 1;
              expect(isSeen, `${row.id} ${x}, ${y}, ${z} from ${other.pos.z}`).toBe(false);
            }
          }
        }
      }
    }
  }
});

test("the locomotion row's JSON characters stand at their copies' places, facing the camera", () => {
  const row = SHOWCASE_ROWS.find(({ id }) => id === 'locomotion')!;
  LOCOMOTION_ROW_CHARACTERS.forEach((id, i) => {
    expect(row.copies[i].character).toBe(id);
    const entry = scene.characters.find((character) => character.id === id)!;
    expect(entry.position.x).toBeCloseTo(getCopyX(row, i));
    expect(entry.position.z).toBe(row.z);
    expect(entry.rotation?.y).toBeCloseTo(-Math.PI / 2);
  });
});

test("the graph row's JSON character stands at its copy's place", () => {
  const row = SHOWCASE_ROWS.find(({ id }) => id === 'graph')!;
  const index = row.copies.findIndex(({ character }) => character === GRAPH_ROW_CHARACTER);
  const entry = scene.characters.find(({ id }) => id === GRAPH_ROW_CHARACTER)!;
  expect(index).toBe(row.copies.length - 1);
  expect(entry.position.x).toBeCloseTo(getCopyX(row, index));
  expect(entry.position.z).toBe(row.z);
});
