import { expect, test, vi } from 'vitest';
import type { AnimGraphDef } from '../../graph/AnimGraphTypes';
import { type AnimationEditorFactsCtx, getFactsFolder } from './_dbg__AnimationEditorFactItems';
import { type FactValues, withFactValues } from './_dbg__SandboxFacts';

const GRAPH: Pick<AnimGraphDef, 'facts' | 'layers'> = {
  facts: {
    speed: { type: 'NUMBER' },
    stance: { type: 'ENUM', names: ['UNARMED', 'PISTOL'] },
    aimYaw: { type: 'NUMBER' },
    aimPitch: { type: 'NUMBER' },
    hitYaw: { type: 'NUMBER' },
    exertion: { type: 'NUMBER' },
    armed: { type: 'BOOL' },
    fire: { type: 'TRIGGER' },
    stopAction: { type: 'TRIGGER' },
  },
  layers: [
    {
      name: 'base',
      entry: 'shot',
      states: [{ name: 'shot', motion: { slot: 'shot' }, action: 'fire' }],
    },
  ],
};

type Item = { label?: string; title?: string; kind?: string } & Record<string, unknown>;

const build = (graph: typeof GRAPH | null = GRAPH) => {
  let values: FactValues | undefined;
  let isRunning = false;
  const ctx = {
    getValues: () => values,
    setValues: vi.fn((changes: FactValues) => (values = withFactValues(GRAPH, values, changes))),
    setTrigger: vi.fn(),
    reset: vi.fn(() => (values = undefined)),
    isRunning: () => isRunning,
  } satisfies AnimationEditorFactsCtx;
  const items = getFactsFolder(ctx, graph).items as unknown as Item[];
  const item = (name: string) => items.find(({ label, title }) => (label ?? title) === name)!;
  return {
    ctx,
    items,
    item,
    run: () => (isRunning = true),
    read: (name: string) => (item(name).get as () => unknown)(),
    write: (name: string, value: unknown, last = true) =>
      (item(name).onChange as (value: unknown, change: { last: boolean }) => void)(value, { last }),
  };
};

test("a field per Fact by its type, the aim a pad, the character's and the actions left out", () => {
  const { items } = build();
  expect(items.map(({ label, title, kind, type }) => [label ?? title, kind ?? type])).toEqual([
    ['stance', 'select'],
    ['aim', 'pad2d'],
    ['hitYaw', 'slider'],
    ['exertion', 'number'],
    ['armed', 'switch'],
    ['Set stopAction', 'button'],
    ['Back to the defaults', 'button'],
    [undefined, 'custom'],
  ]);
});

test('the pad writes both Facts in radians, the yaw positive left, right on the pad', () => {
  const { ctx, read, write } = build();
  expect(read('aim')).toEqual({ x: 0, y: 0 });
  write('aim', { x: -90, y: 45 }, false);
  expect(ctx.setValues).toHaveBeenLastCalledWith(
    { aimYaw: Math.PI / 2, aimPitch: Math.PI / 4 },
    false
  );
  expect(read('aim')).toEqual({ x: -90, y: 45 });
  write('hitYaw', 30);
  expect(ctx.getValues()!.hitYaw).toBeCloseTo(Math.PI / 6);
  expect(read('hitYaw')).toBe(30);
});

test('a trigger needs a running graph; the defaults are a button once one is set', () => {
  const { ctx, item, run, write } = build();
  const isOff = (name: string) => (item(name).disabled as () => boolean)();
  expect([isOff('Set stopAction'), isOff('Back to the defaults')]).toEqual([true, true]);
  run();
  write('stance', 'PISTOL');
  expect([isOff('Set stopAction'), isOff('Back to the defaults')]).toEqual([false, false]);
  (item('Set stopAction').onClick as () => void)();
  expect(ctx.setTrigger).toHaveBeenCalledWith('stopAction');
});

test('without a graph it is a note alone', () => {
  expect(build(null).items).toHaveLength(1);
});
