// p394 D4: the Spatial index tab's cell counts overlay: each occupied cell of a domain with "Show
// cell counts" on, labelled with its member count at the centre of its floor (its centre floats
// half a cell up, a 20 m cell's 10 m: above the view of a camera standing in it) in debug text, in
// the domain's cell colour (lightened for the plate), as of the domain's last rebuild: the cells
// whose floor centre is in the active camera's view within 150 m,
// the first 4,096 of each domain. Drawn from the debug text's frame callback (while the app loop
// is paused too). The default world's domains only, as the other overlays.
import * as THREE from 'three/webgpu';
import { addDebugTextOverlay, drawDebugText } from '../../../debug/DebugText';
import {
  isInDebugTextView,
  toDebugTextColor,
  updateDebugTextView,
} from '../../../debug/_dbg__DebugTextView';
import { DEFAULT_ECS_WORLD_ID, ECSWorld } from '../../../kernel/ecs/ECS';
import { getSpatialDomain } from '../SpatialDomains';
import { getDomainSettings, spatialGridTabState } from './_dbg__SpatialGridSettings';

/** Cells read per domain a frame (the cell wireframe's ceiling) */
export const CELL_COUNTS_MAX_CELLS = 4096;
/** How far from the camera a cell's floor centre is labelled, in metres */
export const CELL_COUNTS_RADIUS = 150;

const bounds = new Float32Array(CELL_COUNTS_MAX_CELLS * 6);
const counts = new Uint32Array(CELL_COUNTS_MAX_CELLS);
const centre = new THREE.Vector3();
/** A count's text, made once per number */
const countLabels: string[] = [];
const textOpts = { size: 11, anchor: 'BOTTOM_CENTER' as const, color: 0xffffff };
let removeOverlay: (() => void) | null = null;

const getCountLabel = (count: number) => (countLabels[count] ??= String(count));

/**
 * Draws the counts of every domain with them on (the overlay's frame callback; the tests call it).
 * @returns the labels drawn
 */
export const drawSpatialCellCounts = () => {
  const world = ECSWorld.getWorld(DEFAULT_ECS_WORLD_ID);
  if (!world || !updateDebugTextView()) return 0;
  let drawn = 0;
  for (const domainId in spatialGridTabState.domains) {
    const settings = getDomainSettings(domainId);
    if (settings.showCounts !== true) continue;
    // Read every frame: re-registering a domain replaces its grid, unregistering drops it
    const grid = getSpatialDomain(world, domainId);
    if (!grid) continue;
    const cells = Math.min(
      grid.getOccupiedCellBoundsInto(bounds),
      grid.getOccupiedCellCountsInto(counts),
      CELL_COUNTS_MAX_CELLS
    );
    textOpts.color = toDebugTextColor(settings.cellsColor);
    for (let c = 0; c < cells; c++) {
      const i = c * 6;
      centre.set(
        (bounds[i] + bounds[i + 3]) / 2,
        bounds[i + 1],
        (bounds[i + 2] + bounds[i + 5]) / 2
      );
      if (!isInDebugTextView(centre, CELL_COUNTS_RADIUS)) continue;
      drawDebugText(centre, getCountLabel(counts[c]), textOpts);
      drawn++;
    }
  }
  return drawn;
};

/** Draws the counts while any domain has them on (the tab's checkbox, its registration and its
 * clear-LS reset). */
export const syncSpatialCellCounts = () => {
  let isAnyShown = false;
  for (const domainId in spatialGridTabState.domains) {
    if (getDomainSettings(domainId).showCounts === true) isAnyShown = true;
  }
  if (isAnyShown && !removeOverlay) {
    removeOverlay = addDebugTextOverlay(drawSpatialCellCounts);
  } else if (!isAnyShown && removeOverlay) {
    removeOverlay();
    removeOverlay = null;
  }
};
