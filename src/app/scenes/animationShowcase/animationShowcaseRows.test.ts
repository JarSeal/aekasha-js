import * as THREE from 'three';
import { expect, test } from 'vitest';
import keys from './animationShowcaseKeys.inputMap.json';
import scene from './animationShowcase.scene.json';
import { getCopyX, getRowPose, GRAPH_ROW_CHARACTER, SHOWCASE_ROWS } from './animationShowcaseRows';

test('the rows: unique ids, front to back, a key each after the overview', () => {
  const ids = SHOWCASE_ROWS.map((row) => row.id);
  expect(new Set(ids).size).toBe(ids.length);
  for (let i = 1; i < SHOWCASE_ROWS.length; i++) {
    expect(SHOWCASE_ROWS[i].z).toBeLessThan(SHOWCASE_ROWS[i - 1].z);
  }
  expect(Object.keys(keys.actions)).toEqual(['overview', ...ids].map((_id, i) => `view${i}`));
});

test('a row’s preset frames every copy of it at the camera’s aspect', () => {
  for (const aspect of [16 / 9, 4 / 3]) {
    for (const row of SHOWCASE_ROWS) {
      const { pos, look } = getRowPose(row, 50, aspect);
      const camera = new THREE.PerspectiveCamera(50, aspect, 0.1, 300);
      camera.position.set(pos.x, pos.y, pos.z);
      camera.lookAt(look.x, look.y, look.z);
      camera.updateMatrixWorld();
      for (const i of [0, row.copies.length - 1]) {
        for (const y of [0, row.height]) {
          const ndc = new THREE.Vector3(getCopyX(row, i), y, row.z).project(camera);
          expect(Math.abs(ndc.x), `${row.id} copy ${i}`).toBeLessThan(1);
          expect(Math.abs(ndc.y), `${row.id} copy ${i}`).toBeLessThan(1);
        }
      }
    }
  }
});

test("the graph row's JSON character stands at its copy's place", () => {
  const row = SHOWCASE_ROWS.find(({ id }) => id === 'graph')!;
  const index = row.copies.findIndex(({ character }) => character === GRAPH_ROW_CHARACTER);
  const entry = scene.characters.find(({ id }) => id === GRAPH_ROW_CHARACTER)!;
  expect(index).toBe(row.copies.length - 1);
  expect(entry.position.x).toBeCloseTo(getCopyX(row, index));
  expect(entry.position.z).toBe(row.z);
});
