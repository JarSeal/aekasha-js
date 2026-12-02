import * as THREE from 'three/webgpu';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ECSWorld } from '../../kernel/ecs/ECS';
import { ComponentType } from '../../kernel/ecs/ECSCoreComponents';
import type { MeshProps } from '../../kernel/mesh/Mesh';
import { setRandomSeed } from '../../utils/RandomStreams';
import type { FontData } from '../text/Fonts';
import {
  createDecalEntityAsync,
  decalSyncSystem,
  getDecalEntityPlace,
  updateDecalEntity,
} from './DecalEntities';
import type { CreateDecalEntityProps } from './DecalEntities';
import { spawnDecalAsync } from './DecalSpawn';
import { decalState } from './DecalState';
import { meshDecalSurface } from './DecalSurfaces';
import { buildTextDecalGrid, TextDecalGridBuffer, type TextDecalGridStore } from './TextDecalGrid';
import { TEXT_DECAL_ROW_ATTRIBUTE } from './TextDecalMaterial';
import type { TextDecalRowValues } from './TextDecalRow';
import { createTextDecalPool, registerTextDecalSource } from './TextDecals';
import type { TextDecalSource } from './TextDecalSource';

// The kernel's and merging's calls the pool makes, recorded (as DecalPools.test.ts); the fonts
// the test's own
const kernel = vi.hoisted(() => ({
  meshes: [] as { props: MeshProps; entityId: number }[],
  materials: new Map<string, unknown>(),
  fonts: new Map<string, unknown>(),
  warn: vi.fn(),
  rows: vi.fn(),
  /** Each row write's grid: its span's start and glyphs, or null for a flat decal */
  gridRows: [] as ({ start: number; glyphCount: number } | null)[],
  /** Each row write's values and its layout's texels */
  rowValues: [] as { values: TextDecalRowValues; texels: number }[],
  /** Each text pool's grids, as its material was made */
  grids: [] as TextDecalGridStore[],
}));
vi.mock(import('../../kernel/config/Config'), async (importOriginal) => {
  const original = await importOriginal();
  return Object.defineProperties({ ...original }, { IS_DEBUG_ENV: { get: () => true } });
});
vi.mock(import('../../utils/Logger'), async (importOriginal) => ({
  ...(await importOriginal()),
  lwarn: kernel.warn,
}));
vi.mock(import('../../kernel/assets/Material'), () => ({
  getMaterial: ((id: string) => kernel.materials.get(id)) as never,
  saveMaterial: ((material: unknown, id: string) => kernel.materials.set(id, material)) as never,
  deleteMaterial: ((id: string) => kernel.materials.delete(id)) as never,
}));
vi.mock(import('../../kernel/assets/Geometry'), () => ({
  saveBufferGeometry: ((geometry: THREE.BufferGeometry) => geometry) as never,
}));
vi.mock(import('../../kernel/mesh/Mesh'), () => ({
  createMeshEntity: ((props: MeshProps, opts: { world: ECSWorld; appId?: string }) => {
    const entityId = opts.world.createEntity({ appId: opts.appId });
    const mesh = new THREE.Mesh(props.geo as THREE.BufferGeometry);
    opts.world.addComponent(entityId, ComponentType.OBJECT3D, { value: mesh, _lastVersion: 0 });
    kernel.meshes.push({ props, entityId });
    return entityId;
  }) as never,
}));
vi.mock(import('../merging/MergeGroups'), () => ({
  createMergeGroup: vi.fn() as never,
  addToMergeGroup: vi.fn(),
  updateMergeMember: vi.fn(),
  dissolveMergeGroup: vi.fn(),
}));
vi.mock(import('../merging/MergeMemberColor'), () => ({ setMergeMemberColor: vi.fn() }));
vi.mock(import('../text/Fonts'), async (importOriginal) => ({
  ...(await importOriginal()),
  getFont: ((id: string) => kernel.fonts.get(id)) as never,
}));
vi.mock(import('./TextDecalRow'), async (importOriginal) => {
  const original = await importOriginal();
  return {
    ...original,
    writeTextDecalRow: (...args: Parameters<typeof original.writeTextDecalRow>) => {
      const values = args[3];
      kernel.rows(
        args[2],
        values.fill.getHexString(),
        values.outline.getHexString(),
        values.outlineWidth
      );
      kernel.gridRows.push(
        values.grid ? { start: values.gridStart, glyphCount: values.grid.glyphCount } : null
      );
      kernel.rowValues.push({
        values: { ...values, effects: { ...values.effects } },
        texels: args[1].texels,
      });
      original.writeTextDecalRow(...args);
    },
  };
});
vi.mock(import('./TextDecalMaterial'), async (importOriginal) => {
  const original = await importOriginal();
  return {
    ...original,
    createTextDecalMaterial: (...args: Parameters<typeof original.createTextDecalMaterial>) => {
      kernel.grids.push(args[2]);
      return original.createTextDecalMaterial(...args);
    },
  };
});

/**
 * A font of round numbers: `A`, `B` and the fallback `?` advance 0.5 em, their quads `0, −0.2,
 * 0.5, 1` from the pen, a space 0.25; ascender 0.8, descender −0.2 (a line's box 1 em high).
 * Its distance range reaches 0.075 em (pxRange 8 at 48 px).
 */
const createTestFont = (id: string): FontData => {
  const codePoints = [0x20, 0x3f, 0x41, 0x42];
  const count = codePoints.length;
  const advances = new Float32Array([0.25, 0.5, 0.5, 0.5]);
  const planeRects = new Float32Array(count * 4);
  const atlasRects = new Float32Array(count * 4);
  for (let i = 1; i < count; i++) {
    planeRects.set([0, -0.2, 0.5, 1], i * 4);
    atlasRects.set([i / 4, 0, 0.25, 0.25], i * 4);
  }
  return {
    id,
    type: 'MTSDF',
    atlas: new THREE.DataTexture(new Uint8Array(64 * 64 * 4), 64, 64),
    atlasWidth: 64,
    atlasHeight: 64,
    size: 48,
    pxRange: 8,
    metrics: {
      ascender: 0.8,
      descender: -0.2,
      lineHeight: 1.2,
      underlineY: -0.1,
      underlineThickness: 0.05,
    },
    glyphCount: count,
    staticGlyphCount: count,
    codePoints: new Uint32Array(codePoints),
    advances,
    planeRects,
    atlasRects,
    glyphIndices: new Map(codePoints.map((codePoint, i) => [codePoint, i])),
    fallbackIndex: 1,
    kerning: new Map(),
  };
};

const worldIds: string[] = [];
beforeAll(async () => {
  await meshDecalSurface.loadAsync!();
  registerTextDecalSource();
});
beforeEach(() => {
  decalState.isInstalled = true;
  decalState.exitListeners.clear();
  kernel.meshes.length = 0;
  kernel.materials.clear();
  kernel.materials.set('walls_cutout', { transparent: false });
  kernel.fonts.clear();
  kernel.fonts.set('testSans', createTestFont('testSans'));
  kernel.fonts.set('testSerif', createTestFont('testSerif'));
  kernel.warn.mockClear();
  kernel.rows.mockClear();
  kernel.gridRows.length = 0;
  kernel.rowValues.length = 0;
  kernel.grids.length = 0;
  setRandomSeed(397);
});
afterEach(() => {
  for (const id of worldIds.splice(0)) ECSWorld.deleteWorld(id);
});

/** A world with a 2 m wall facing +z, its centre at (4, 1, −2), and a ball of 0.5 m at the origin */
const createWorld = () => {
  const id = `textDecals-${worldIds.length}`;
  worldIds.push(id);
  const world = new ECSWorld({ id, maxEntities: 64 });
  const addMesh = (geometry: THREE.BufferGeometry, x: number, y: number, z: number) => {
    const entityId = world.createEntity();
    const mesh = new THREE.Mesh(geometry);
    mesh.position.set(x, y, z);
    world.addComponent(entityId, ComponentType.OBJECT3D, { value: mesh, _lastVersion: 0 });
    return entityId;
  };
  return {
    world,
    wall: addMesh(new THREE.PlaneGeometry(2, 2, 2, 2), 4, 1, -2),
    ball: addMesh(new THREE.SphereGeometry(0.5, 16, 12), 0, 0, 0),
  };
};

const text = (fields: Partial<TextDecalSource> = {}): TextDecalSource => ({
  kind: 'TEXT',
  text: 'AB',
  font: 'testSans',
  ...fields,
});

/** A text on the wall's middle, in the wall's own space */
const onWall = (
  target: number,
  fields: Partial<CreateDecalEntityProps> = {}
): CreateDecalEntityProps => ({
  target,
  position: { x: 0, y: 0, z: 0 },
  normal: { x: 0, y: 0, z: 1 },
  source: text(),
  ...fields,
});

const getGeometry = (world: ECSWorld, entityId: number) =>
  (world.getComponent(entityId, ComponentType.OBJECT3D)!.value as THREE.Mesh).geometry;

/** The drawn quads' world box */
const readBox = (geometry: THREE.BufferGeometry) => {
  const box = new THREE.Box3();
  const position = geometry.getAttribute('position');
  const index = geometry.index!;
  for (let i = 0; i < index.count; i++) {
    box.expandByPoint(new THREE.Vector3().fromBufferAttribute(position, index.getX(i)));
  }
  return box;
};

describe('a text decal on a flat surface', () => {
  it('draws a quad per glyph in its scene pool for its font and blend, its row its place', async () => {
    const { world, wall } = createWorld();
    const props = onWall(wall, {
      size: [1, 0.5],
      source: text({ color: '#ff0000', outline: { color: '#00ff00' } }),
    });
    const id = (await createDecalEntityAsync(props, { world }))!;
    const { state, place } = getDecalEntityPlace(id, world)!;
    expect(state!.pool).toMatchObject({
      id: 'textDecals:testSans:BLEND',
      maxDecals: 1024,
      material: 'textDecal:textDecals:testSans:BLEND:1',
    });
    const geometry = getGeometry(world, id);
    expect(geometry.index!.count).toBe(12);
    const rows = geometry.getAttribute(TEXT_DECAL_ROW_ATTRIBUTE);
    expect([rows.itemSize, rows.getX(0), rows.getX(7)]).toEqual([1, place, place]);
    // "AB" is 1 em square: contained in 1 × 0.5 m at 0.5 m an em, centred on the wall, lifted 5 mm
    const box = readBox(geometry);
    expect(box.min.x).toBeCloseTo(3.75, 5);
    expect(box.max.x).toBeCloseTo(4.25, 5);
    expect(box.min.y).toBeCloseTo(0.75, 5);
    expect(box.max.z).toBeCloseTo(-1.995, 5);
    // The row: the fill and the outline (its default width, 0.05 em in field units: × 48 ÷ 8)
    expect(kernel.rows).toHaveBeenCalledWith(place, 'ff0000', '00ff00', expect.any(Number));
    expect(kernel.rows.mock.calls[0][3]).toBeCloseTo(0.3, 6);
    // No grid: the flat path's quads carry the atlas UVs
    expect(kernel.gridRows).toEqual([null]);
    // A second decal of the font and blend shares the pool; another blend has its own
    const second = (await createDecalEntityAsync(onWall(wall), { world }))!;
    expect(getDecalEntityPlace(second, world)!.state!.pool).toBe(state!.pool);
    const cutout = (await createDecalEntityAsync(
      onWall(wall, { source: text({ blend: 'CUTOUT' }) }),
      { world }
    ))!;
    expect(getDecalEntityPlace(cutout, world)!.state!.pool.id).toBe('textDecals:testSans:CUTOUT');
  });

  it("sizes the decal by the text's box: at fontSize without a size, a width with its aspect", async () => {
    const { world, wall } = createWorld();
    // "AAB" is 1.5 em × 1 em: at the default 0.1 m an em
    const natural = (await createDecalEntityAsync(onWall(wall, { source: text({ text: 'AAB' }) }), {
      world,
    }))!;
    const box = readBox(getGeometry(world, natural));
    expect(box.max.x - box.min.x).toBeCloseTo(0.15, 5);
    const wide = (await createDecalEntityAsync(
      onWall(wall, { size: 0.6, source: text({ text: 'AAB', fit: 'NONE', fontSize: 0.05 }) }),
      { world }
    ))!;
    // fit NONE: at its fontSize in a box 0.6 × 0.4 m
    expect(readBox(getGeometry(world, wide)).max.x - 4).toBeCloseTo(0.0375, 5);
  });

  it('clamps an outline to its font’s reach, warned once a font, and draws the fallback for a missing glyph', async () => {
    const { world, wall } = createWorld();
    // A scene JSON's colours ({ r, g, b } 0-255) too
    await createDecalEntityAsync(
      onWall(wall, {
        source: text({ color: { r: 0, g: 0, b: 255 }, outline: { width: 0.2, color: '#ff0000' } }),
      }),
      { world }
    );
    await createDecalEntityAsync(onWall(wall, { source: text({ outline: { width: 0.3 } }) }), {
      world,
    });
    // The reach, 0.075 em, in field units
    expect(kernel.rows.mock.calls[0].slice(1, 3)).toEqual(['0000ff', 'ff0000']);
    expect(kernel.rows.mock.calls[0][3]).toBeCloseTo(0.45, 6);
    expect(kernel.warn.mock.calls.map(([message]) => message as string)).toEqual([
      expect.stringMatching(/outline of 0.2 em is past the font "testSans"'s reach, 0.075 em/),
    ]);
    kernel.warn.mockClear();
    const id = (await createDecalEntityAsync(onWall(wall, { source: text({ text: 'AZ' }) }), {
      world,
    }))!;
    expect(getGeometry(world, id).index!.count).toBe(12);
    expect(kernel.warn.mock.calls[0][0]).toMatch(/has no glyph for "Z"/);
  });

  it("draws a dynamic font's runtime glyph as the fallback: a decal samples the atlas", async () => {
    const { world, wall } = createWorld();
    const font = createTestFont('testSans');
    // C as a runtime glyph past the atlas's four (on the font's pages, `u` from 2)
    (font.glyphIndices as Map<number, number>).set(0x43, 4);
    font.glyphCount = 5;
    kernel.fonts.set('testSans', font);
    const id = (await createDecalEntityAsync(onWall(wall, { source: text({ text: 'AC' }) }), {
      world,
    }))!;
    // Two quads: A and the fallback
    expect(getGeometry(world, id).index!.count).toBe(12);
    expect(kernel.warn.mock.calls[0][0]).toMatch(
      /draws "C" \(U\+43\) only from its dynamic pages, and a decal samples its atlas/
    );
  });

  it('refuses a font not loaded, a pool of another font, blend or source, and a fit it doesn’t know', async () => {
    const { world, wall } = createWorld();
    await expect(
      createDecalEntityAsync(onWall(wall, { source: text({ font: 'nope' }) }), { world })
    ).rejects.toThrow(/the font "nope" isn't loaded/);
    const serif = createTextDecalPool({ id: 'serif', font: 'testSerif', world });
    await expect(createDecalEntityAsync(onWall(wall, { pool: serif }), { world })).rejects.toThrow(
      /draws the font "testSerif", not "testSans"/
    );
    await expect(
      createDecalEntityAsync(
        onWall(wall, { pool: serif, source: text({ font: 'testSerif', blend: 'CUTOUT' }) }),
        { world }
      )
    ).rejects.toThrow(/draws BLEND text decals, not CUTOUT/);
    await expect(
      createDecalEntityAsync(onWall(wall, { material: 'walls_cutout' }), { world })
    ).rejects.toThrow(/doesn't draw text decals/);
    await expect(
      createDecalEntityAsync(onWall(wall, { source: text({ fit: 'FILL' as never }) }), { world })
    ).rejects.toThrow(/fit is "FILL"/);
    expect(() => createTextDecalPool({ id: 'x', font: 'testSans', blend: 'ADD' as never })).toThrow(
      /blend is "ADD"/
    );
  });
});

describe('a text decal on a curved surface', () => {
  /** A text on the ball's front */
  const onBall = (
    ball: number,
    fields: Partial<CreateDecalEntityProps> = {}
  ): CreateDecalEntityProps => ({
    target: ball,
    position: { x: 0, y: 0, z: 0.5 },
    normal: { x: 0, y: 0, z: 1 },
    size: 0.4,
    source: text(),
    ...fields,
  });

  it('keeps its surface’s patch, its uv over the box, and writes its glyph grid into its place’s span', async () => {
    const { world, ball, wall } = createWorld();
    const id = (await createDecalEntityAsync(onBall(ball), { world }))!;
    expect(id).not.toBeNull();
    expect(kernel.warn).not.toHaveBeenCalled();
    const { place } = getDecalEntityPlace(id, world)!;
    const geometry = getGeometry(world, id);
    // The ball's triangles under the box, not a quad per glyph
    const vertexCount = geometry.index!.count;
    expect(vertexCount).toBeGreaterThan(8);
    const rows = geometry.getAttribute(TEXT_DECAL_ROW_ATTRIBUTE);
    const uv = geometry.getAttribute('uv');
    for (let i = 0; i < vertexCount; i++) {
      const v = geometry.index!.getX(i);
      expect(rows.getX(v)).toBe(place);
      expect(uv.getX(v)).toBeGreaterThanOrEqual(-1e-6);
      expect(uv.getX(v)).toBeLessThanOrEqual(1 + 1e-6);
    }
    // Its grid: "AB" in the 0.4 m box, contained (0.4 m an em), at its span
    expect(kernel.gridRows).toEqual([{ start: 0, glyphCount: 2 }]);
    const expected = buildTextDecalGrid(
      {
        count: 2,
        planeRects: new Float32Array([0, -0.2, 0.5, 1, 0.5, -0.2, 0.5, 1]),
        atlasRects: new Float32Array([0.5, 0, 0.25, 0.25, 0.75, 0, 0.25, 0.25]),
        minX: 0,
        minY: -0.2,
        maxX: 1,
        maxY: 0.8,
      },
      { width: 0.4, height: 0.4, scale: 0.4, align: 'CENTER' },
      new TextDecalGridBuffer()
    );
    const [grid] = kernel.grids;
    for (let i = 0; i < expected.texels * 4; i++) {
      expect(grid.data[i]).toBeCloseTo(expected.floats[i], 6);
    }
    expect(grid.isDirty).toBe(false);
    // A text on the flat wall, in the same pool, takes the flat path
    const flat = (await createDecalEntityAsync(onWall(wall), { world }))!;
    expect(getDecalEntityPlace(flat, world)!.state!.pool).toBe(
      getDecalEntityPlace(id, world)!.state!.pool
    );
    expect(kernel.gridRows.at(-1)).toBeNull();
  });

  it('writes nothing to its grids when a rebuild gives the same grid, and grows its span for a longer text', async () => {
    const { world, ball } = createWorld();
    const id = (await createDecalEntityAsync(onBall(ball), { world }))!;
    const [grid] = kernel.grids;
    const version = grid.texture.version;
    // Moved over the ball: a new patch, the same grid in box space
    updateDecalEntity(id, { position: { x: 0.1, y: 0, z: 0.49 } }, world);
    decalSyncSystem(world);
    expect(kernel.gridRows).toHaveLength(2);
    expect(grid.texture.version).toBe(version);
    // A longer text outgrows the span: a new one past it
    updateDecalEntity(id, { source: text({ text: 'ABBA' }) }, world);
    decalSyncSystem(world);
    const last = kernel.gridRows.at(-1)!;
    expect(last.glyphCount).toBe(4);
    expect(last.start).toBeGreaterThan(0);
    expect(grid.texture.version).toBe(version + 1);
  });

  it('warns once a decal of glyphs left out of a crowded cell', async () => {
    const { world, ball } = createWorld();
    // Glyphs 0.05 em apart: ten overlap
    const source = text({ text: 'AAAAAAAAAA', letterSpacing: -0.45 });
    const id = (await createDecalEntityAsync(onBall(ball, { source }), { world }))!;
    expect(id).not.toBeNull();
    updateDecalEntity(id, { position: { x: 0.1, y: 0, z: 0.49 } }, world);
    decalSyncSystem(world);
    expect(kernel.warn).toHaveBeenCalledTimes(1);
    expect(kernel.warn.mock.calls[0][0]).toMatch(
      /text "AAAAAAAAAA" decal .*: \d+ of its glyphs' cell entries are left out/
    );
  });
});

describe('text decal effects', () => {
  it('puts a decal with effects in its scene pool for them, its row in their layout', async () => {
    const { world, wall } = createWorld();
    const source = text({
      wear: { amount: 0.5, seed: 7 },
      paint: { thickness: 0.5, roughness: 0.3, metalness: 0.2 },
      emissive: { intensity: 2 },
      color: '#ff0000',
    });
    const id = (await createDecalEntityAsync(onWall(wall, { size: [1, 0.5], source }), {
      world,
    }))!;
    const pool = getDecalEntityPlace(id, world)!.state!.pool;
    expect(pool.id).toBe('textDecals:testSans:BLEND:wear+thickness+emissive');
    const material = kernel.materials.get(pool.material) as THREE.Material;
    expect(material.name).toBe('textDecal:testSans:BLEND:wear+thickness+emissive');
    // The base texels, the box, the wear and the emissive
    const [{ values, texels }] = kernel.rowValues;
    expect(texels).toBe(7);
    expect(values.effects).toMatchObject({
      roughness: 0.3,
      metalness: 0.2,
      wearAmount: 0.5,
      wearScale: 6,
      wearEdge: 0.6,
      wearSeed: 7,
      emissiveIntensity: 2,
    });
    // The emissive's colour the fill's; the bevel the thickness × its width (0.04 em, within the
    // font's reach of 0.075)
    expect(values.effects.emissive.getHexString()).toBe('ff0000');
    expect(values.effects.paintHeight).toBeCloseTo(0.02, 6);
    // "AB", 1 em square, contained in 1 × 0.5 m: 0.5 m an em, the box 2 × 1 em
    expect([values.boxWidth, values.boxHeight, values.metresPerEm]).toEqual([2, 1, 0.5]);
    // Without effects: the plain pool, the paint's defaults
    const plain = (await createDecalEntityAsync(onWall(wall), { world }))!;
    expect(getDecalEntityPlace(plain, world)!.state!.pool.id).toBe('textDecals:testSans:BLEND');
    expect(kernel.rowValues[1].texels).toBe(4);
    expect(kernel.rowValues[1].values.effects).toMatchObject({ roughness: 0.6, metalness: 0 });
  });

  it('draws a decal without some of its pool’s effects, and refuses one its pool isn’t built for', async () => {
    const { world, wall } = createWorld();
    const pool = createTextDecalPool({
      id: 'signs',
      font: 'testSans',
      effects: ['stencil', 'emissive'],
      world,
    });
    const id = await createDecalEntityAsync(
      onWall(wall, { pool, source: text({ emissive: {} }) }),
      { world }
    );
    expect(id).not.toBeNull();
    expect(kernel.rowValues[0].texels).toBe(7);
    await expect(
      createDecalEntityAsync(onWall(wall, { pool, source: text({ wear: {} }) }), { world })
    ).rejects.toThrow(
      /"signs" isn't built for the text decal effect wear \(it draws stencil\+emissive\)/
    );
    // A placed decal stays in its pool: a source needing another effect is refused
    const plain = (await createDecalEntityAsync(onWall(wall), { world }))!;
    expect(() =>
      updateDecalEntity(plain, { source: text({ stencil: {}, wear: {} }) }, world)
    ).toThrow(/effects wear\+stencil \(it draws none\).*place it again/);
    // Dropping one is fine: drawn with the pool's
    updateDecalEntity(id!, { source: text() }, world);
    expect(() =>
      createTextDecalPool({ id: 'x', font: 'testSans', effects: ['glow' as never], world })
    ).toThrow(/effect is "glow"/);
  });

  it('refuses effect values out of range', async () => {
    const { world, wall } = createWorld();
    const place = (source: TextDecalSource) =>
      createDecalEntityAsync(onWall(wall, { source }), { world });
    await expect(place(text({ wear: { amount: 1.5 } }))).rejects.toThrow(
      /wear.amount is 1.5: use 0 to 1/
    );
    await expect(place(text({ wear: { scale: 0 } }))).rejects.toThrow(
      /wear.scale is 0: use more than 0/
    );
    await expect(place(text({ wear: { seed: 0.5 } }))).rejects.toThrow(/wear.seed is 0.5/);
    await expect(place(text({ paint: { thickness: -1 } }))).rejects.toThrow(
      /paint.thickness is -1: use at least 0/
    );
    await expect(place(text({ paint: { roughness: NaN } }))).rejects.toThrow(/paint.roughness/);
    await expect(place(text({ stencil: { width: 0.5, spacing: 0.4 } }))).rejects.toThrow(
      /stencil gap of 0.5 em isn't narrower than its spacing, 0.4 em/
    );
    await expect(place(text({ stencil: { offset: Infinity } }))).rejects.toThrow(
      /stencil.offset is Infinity: use a finite number/
    );
    await expect(place(text({ emissive: { intensity: -2 } }))).rejects.toThrow(
      /emissive.intensity is -2/
    );
  });
});

describe('createTextDecalPool', () => {
  it("makes a pool of the font's material that spawnDecal stamps texts into", async () => {
    const { world, wall } = createWorld();
    const pool = createTextDecalPool({
      id: 'stamps',
      font: 'testSans',
      blend: 'CUTOUT',
      maxDecals: 4,
      world,
    });
    const material = kernel.materials.get(pool.material) as THREE.MeshStandardNodeMaterial;
    expect([material.alphaTest, material.transparent, material.polygonOffset]).toEqual([
      0.5,
      false,
      true,
    ]);
    const id = await spawnDecalAsync(pool, {
      target: wall,
      position: { x: 4, y: 1, z: -2 },
      normal: { x: 0, y: 0, z: 1 },
      rotation: 0,
      source: text(),
      size: 0.4,
    });
    expect(id).not.toBeNull();
    expect(kernel.meshes[0].props.mat).toBe(pool.material);
  });

  it('gives its material back when the pool can’t be made', () => {
    const { world } = createWorld();
    const before = kernel.materials.size;
    expect(() =>
      createTextDecalPool({ id: 'stamps', font: 'testSans', maxDecals: 0, world })
    ).toThrow(/maxDecals is 0/);
    expect(kernel.materials.size).toBe(before);
    expect(() => createTextDecalPool({ id: 'stamps', font: 'nope', world })).toThrow(
      /"nope" isn't loaded/
    );
  });
});
