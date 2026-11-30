// The current render's pixels per CSS pixel of the view it draws, for graphs that size things in
// CSS pixels (SCREEN texts, FAT lines). three's `screenDPR` is the renderer's pixel ratio, which
// is right for the canvas and for the PostFX passes sized from the drawing buffer, but not for a
// snapshot: its target has the snapshot's pixels, so a CSS-pixel size measured against them
// changed its share of the frame with the snapshot's size (i175).
import { renderGroup, uniform } from 'three/tsl';

let snapshotPixelRatio: number | null = null;

const createViewPixelRatioNode = () =>
  uniform(1)
    .setGroup(renderGroup)
    .onRenderUpdate(({ renderer }) => snapshotPixelRatio ?? renderer?.getPixelRatio() ?? 1);
let viewPixelRatioNode: ReturnType<typeof createViewPixelRatioNode> | null = null;

/**
 * Sets the pixel ratio a snapshot renders at: its height over the canvas's CSS height, so a size
 * in CSS pixels keeps the share of the frame the canvas gives it; `null` when the snapshot ends.
 * @internal
 */
export const setSnapshotPixelRatio = (ratio: number | null) => {
  snapshotPixelRatio = ratio !== null && Number.isFinite(ratio) && ratio > 0 ? ratio : null;
};

/**
 * The view's pixels per CSS pixel, updated on every render call: the renderer's pixel ratio, or a
 * snapshot's while one renders (`setSnapshotPixelRatio`). A graph sizing in CSS pixels divides
 * `viewport` by it in place of three's `screenDPR`. Made on first use and shared.
 * @internal
 */
export const getViewPixelRatioNode = () => (viewPixelRatioNode ??= createViewPixelRatioNode());
