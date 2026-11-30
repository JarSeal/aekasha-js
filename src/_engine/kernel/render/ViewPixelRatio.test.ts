import { afterEach, describe, expect, it } from 'vitest';
import { getViewPixelRatioNode, setSnapshotPixelRatio } from './ViewPixelRatio';

/** Runs the node's render update as three does before a render call, and reads its value */
const valueFor = (pixelRatio: number) => {
  const node = getViewPixelRatioNode();
  const renderer = { getPixelRatio: () => pixelRatio };
  (node.update as (frame: { renderer: typeof renderer }) => void)({ renderer });
  return node.value;
};

describe('ViewPixelRatio', () => {
  afterEach(() => setSnapshotPixelRatio(null));

  it("is the renderer's pixel ratio outside a snapshot, one shared node", () => {
    expect(getViewPixelRatioNode()).toBe(getViewPixelRatioNode());
    expect(valueFor(2)).toBe(2);
    expect(valueFor(0.5)).toBe(0.5);
  });

  it("is the snapshot's while one renders, the renderer's again after", () => {
    // A 512 × 288 snapshot of a 576 px tall canvas at a pixel ratio of 1, or of 2
    setSnapshotPixelRatio(288 / 576);
    expect(valueFor(1)).toBe(0.5);
    expect(valueFor(2)).toBe(0.5);
    setSnapshotPixelRatio(null);
    expect(valueFor(2)).toBe(2);
  });

  it('ignores a ratio that is not a finite number above 0', () => {
    for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      setSnapshotPixelRatio(bad);
      expect(valueFor(1.5)).toBe(1.5);
    }
  });
});
