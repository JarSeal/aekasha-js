import { afterEach, beforeAll, expect, test, vi } from 'vitest';
import { createDebugWindowGrid } from '../../../../debug/_dbg__DebugWindowGrid';
import type { CMPHandle } from '../../../../ui/core/CMPTypes';
import { stubKitDomAsync } from '../../../../ui/testing/KitDom';
import { getTargetsFolder } from './_dbg__AnimationEditorTargetItems';
import type { SandboxTarget } from './_dbg__SandboxTargets';

// p401 Phase 4: the Graph tab's IK targets folder

const built: CMPHandle[] = [];
beforeAll(async () => {
  await stubKitDomAsync();
});
afterEach(() => {
  for (const cmp of built.splice(0)) cmp.remove();
});

const labels = (root: HTMLElement) =>
  [...root.querySelectorAll('.aekField__label')].map((label) => label.textContent);

test('a row per target, its place and a TRANSFORM one’s turn; none without targets', () => {
  const held: Record<string, SandboxTarget> = {};
  const ik = {
    getTarget: (name: string) => held[name],
    setOn: vi.fn((name: string, isOn: boolean) => {
      held[name] = { isOn, position: { x: 0, y: 1, z: 0 }, rotation: { x: 0, y: 0, z: 0 } };
    }),
    setTarget: vi.fn(),
    putAtEnd: vi.fn(),
  };
  const ctx = { ik, isRunning: () => true };
  expect(getTargetsFolder(ctx, { targets: {} })).toBeNull();
  expect(getTargetsFolder(ctx, null)).toBeNull();
  const folder = getTargetsFolder(ctx, {
    targets: { reach: { type: 'POINT' }, grip: { type: 'TRANSFORM' } },
  })!;
  expect(folder.title).toBe('IK targets (2)');
  const grid = createDebugWindowGrid({ items: folder.items });
  built.push(grid.cmp);
  document.body.append(grid.cmp.elem);
  const root = grid.cmp.elem;
  expect(labels(root)).toEqual(['reach', 'Position (m)', 'grip', 'Position (m)', 'Rotation (°)']);
  // Off: its place can't be edited, nor put where it reaches
  const button = [...root.querySelectorAll('button')].find(
    (b) => b.textContent === 'To where it reaches'
  )!;
  expect(button.disabled).toBe(true);
  root.querySelector<HTMLInputElement>('.aekField input')!.click();
  expect(ik.setOn).toHaveBeenCalledWith('reach', true);
  grid.grid.refresh();
  expect(button.disabled).toBe(false);
  button.click();
  expect(ik.putAtEnd).toHaveBeenCalledWith('reach');
});
