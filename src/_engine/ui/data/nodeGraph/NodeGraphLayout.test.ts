import { describe, expect, it } from 'vitest';
import { getNodeGraphWrapRows, layoutNodeGraph, type NodeGraphLayoutNode } from './NodeGraphLayout';

const node = (id: string, kind?: 'any'): NodeGraphLayoutNode => ({
  id,
  kind,
  width: 100,
  height: 40,
});

/** Each node's column, by its x */
const getColumns = (positions: Map<string, { x: number }>) => {
  const xs = [...new Set([...positions.values()].map((at) => at.x))].sort((a, b) => a - b);
  return Object.fromEntries([...positions].map(([id, at]) => [id, xs.indexOf(at.x)]));
};

describe('layoutNodeGraph', () => {
  it('puts the nodes in columns by their distance from the roots, a cycle pointing back', () => {
    const positions = layoutNodeGraph(
      [node('walk'), node('idle'), node('run'), node('jump')],
      [
        { from: 'idle', to: 'walk' },
        { from: 'walk', to: 'run' },
        { from: 'run', to: 'idle' },
        { from: 'idle', to: 'jump' },
      ],
      ['idle']
    );
    expect(getColumns(positions)).toEqual({ idle: 0, walk: 1, jump: 1, run: 2 });
    // Columns 172 px apart: 100 wide and 72 between; each centred on y 0
    expect(positions.get('idle')).toEqual({ x: 50, y: 0 });
    expect(positions.get('run')).toEqual({ x: 394, y: 0 });
    expect(positions.get('walk')!.y + positions.get('jump')!.y).toBe(0);
  });

  it('starts at the first node without roots, and lays out what no root reaches', () => {
    const positions = layoutNodeGraph(
      [node('a'), node('b'), node('island'), node('islandNext')],
      [
        { from: 'a', to: 'b' },
        { from: 'island', to: 'islandNext' },
      ]
    );
    expect(getColumns(positions)).toEqual({ a: 0, b: 1, island: 0, islandNext: 1 });
  });

  it('puts an "any" node in a column of its own before the first, its edges left out', () => {
    const positions = layoutNodeGraph(
      [node('idle'), node('fall'), node('any', 'any')],
      [
        { from: 'any', to: 'fall' },
        { from: 'idle', to: 'fall' },
      ],
      ['idle']
    );
    expect(getColumns(positions)).toEqual({ any: 0, idle: 1, fall: 2 });
    // A row above the others' tops (each 40 high, centred: -20), so its edges don't cross the entry
    expect(positions.get('any')!.y).toBe(-20 - 28 - 20);
  });

  it('orders a column by its neighbours, so two chains don’t cross', () => {
    // a -> top and a -> bottom; top -> topEnd, bottom -> bottomEnd, the ends given crossed
    const positions = layoutNodeGraph(
      [node('a'), node('top'), node('bottom'), node('bottomEnd'), node('topEnd')],
      [
        { from: 'a', to: 'top' },
        { from: 'a', to: 'bottom' },
        { from: 'top', to: 'topEnd' },
        { from: 'bottom', to: 'bottomEnd' },
      ],
      ['a']
    );
    const y = (id: string) => positions.get(id)!.y;
    expect(Math.sign(y('top') - y('bottom'))).toBe(Math.sign(y('topEnd') - y('bottomEnd')));
  });

  it('places each column by its widest node, rows by their own heights', () => {
    const positions = layoutNodeGraph(
      [
        { id: 'a', width: 200, height: 40 },
        { id: 'b', width: 80, height: 60 },
        { id: 'c', width: 80, height: 20 },
      ],
      [
        { from: 'a', to: 'b' },
        { from: 'a', to: 'c' },
      ],
      ['a']
    );
    expect(positions.get('a')).toEqual({ x: 100, y: 0 });
    // 200 + 72, then half of 80
    expect(positions.get('b')!.x).toBe(312);
    // 60 + 28 + 20 high, centred: b's centre at -54 + 30
    expect(positions.get('b')!.y).toBe(-24);
    expect(positions.get('c')!.y).toBe(44);
  });

  it('wraps a column taller than its share of rows into columns side by side', () => {
    // idle reaches 13 states: of 14 nodes, a column holds 6 (the least; √14 is under it)
    const ids = Array.from({ length: 13 }, (_, i) => `s${i}`);
    expect(getNodeGraphWrapRows(14)).toBe(6);
    expect(getNodeGraphWrapRows(64)).toBe(8);
    const positions = layoutNodeGraph(
      [node('idle'), ...ids.map((id) => node(id))],
      ids.map((id) => ({ from: 'idle', to: id })),
      ['idle']
    );
    const columns = getColumns(positions);
    // 13 in three columns of 5, 4 and 4, in their order: top to bottom, then the next one
    const counts = [1, 2, 3].map((at) => ids.filter((id) => columns[id] === at).length);
    expect(counts).toEqual([5, 4, 4]);
    expect(columns.idle).toBe(0);
    const order = [...ids].sort(
      (a, b) => columns[a] - columns[b] || positions.get(a)!.y - positions.get(b)!.y
    );
    expect(order.slice(0, 5).every((id) => columns[id] === 1)).toBe(true);
    // Each column centred on y 0: 5 rows of 40 and 4 gaps of 28, 312 high, its first at -156 + 20
    expect(Math.min(...order.slice(0, 5).map((id) => positions.get(id)!.y))).toBe(-136);
  });
});
