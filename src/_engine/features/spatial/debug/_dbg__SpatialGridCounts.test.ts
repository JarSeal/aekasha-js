import { beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import type * as THREE from 'three/webgpu';

const m = vi.hoisted(() => ({
  draws: [] as { at: number[]; text: string; color: unknown }[],
  overlays: [] as (() => void)[],
  removed: 0,
  grids: new Map<string, unknown>(),
}));
vi.mock(import('../../../debug/DebugText'), async (importOriginal) => ({
  ...(await importOriginal()),
  drawDebugText: (position, text, opts) => {
    m.draws.push({ at: [position.x, position.y, position.z], text, color: opts?.color });
  },
  addDebugTextOverlay: (draw) => {
    m.overlays.push(draw);
    return () => {
      m.removed++;
    };
  },
}));
vi.mock(import('../../../debug/_dbg__DebugTextView'), async (importOriginal) => ({
  ...(await importOriginal()),
  updateDebugTextView: () => true,
  isInDebugTextView: (point: THREE.Vector3, radius: number) =>
    point.z < 0 && point.length() <= radius,
}));
vi.mock(import('../SpatialDomains'), async (importOriginal) => ({
  ...(await importOriginal()),
  getSpatialDomain: (_world, id) => m.grids.get(id) as never,
}));

import { ECSWorld } from '../../../kernel/ecs/ECS';
import { SpatialGrid } from '../SpatialGrid';
import { drawSpatialCellCounts, syncSpatialCellCounts } from './_dbg__SpatialGridCounts';
import { spatialGridTabState } from './_dbg__SpatialGridSettings';

const settings = (showCounts: boolean, cellsColor: number) => ({
  showCells: false,
  cellsColor,
  showOversized: false,
  oversizedColor: 0,
  showCounts,
});

describe('the spatial cell counts overlay (p394 D4)', () => {
  beforeAll(() => {
    new ECSWorld({ maxEntities: 10 });
  });

  beforeEach(() => {
    m.draws.length = 0;
    m.grids.clear();
    spatialGridTabState.domains = {};
  });

  test('each occupied cell’s count at its floor’s centre, in its domain’s colour (lightened), for the domains with them on; in view only', () => {
    const grid = new SpatialGrid({ cellSize: 10, maxMembers: 8 });
    grid.addMember(1, 5, 5, -5, 1);
    grid.addMember(2, 6, 5, -5, 1);
    grid.addMember(3, 15, 5, -5, 1);
    // Behind the camera
    grid.addMember(4, 5, 5, 5, 1);
    grid.rebuild();
    const other = new SpatialGrid({ cellSize: 10, maxMembers: 8 });
    other.addMember(5, 5, 5, -15, 1);
    other.rebuild();
    m.grids.set('DEFAULT', grid);
    m.grids.set('FOLIAGE', other);
    spatialGridTabState.domains = {
      DEFAULT: settings(true, 0xff0000),
      FOLIAGE: settings(false, 0x00ff00),
    };
    expect(drawSpatialCellCounts()).toBe(2);
    expect(m.draws).toEqual([
      { at: [5, 0, -5], text: '2', color: 0xff6666 },
      { at: [15, 0, -5], text: '1', color: 0xff6666 },
    ]);
    // The second domain on, and an entry without the key (saved before it): off
    spatialGridTabState.domains.FOLIAGE.showCounts = true;
    spatialGridTabState.domains.OLD = {
      showCells: true,
      cellsColor: 1,
      showOversized: false,
      oversizedColor: 0,
    };
    m.draws.length = 0;
    expect(drawSpatialCellCounts()).toBe(3);
    expect(m.draws[2]).toEqual({ at: [5, 0, -15], text: '1', color: 0x66ff66 });
    // A domain not registered: nothing
    m.grids.delete('FOLIAGE');
    expect(drawSpatialCellCounts()).toBe(2);
  });

  test('the overlay while any domain has the counts on', () => {
    const before = m.overlays.length;
    spatialGridTabState.domains = { DEFAULT: settings(true, 1), FOLIAGE: settings(true, 2) };
    syncSpatialCellCounts();
    syncSpatialCellCounts();
    expect(m.overlays.length).toBe(before + 1);
    spatialGridTabState.domains.DEFAULT.showCounts = false;
    syncSpatialCellCounts();
    expect(m.removed).toBe(0);
    spatialGridTabState.domains = {};
    syncSpatialCellCounts();
    expect(m.removed).toBe(1);
  });
});
