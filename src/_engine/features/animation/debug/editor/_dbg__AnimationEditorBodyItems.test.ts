import { expect, test, vi } from 'vitest';
import { type AnimationEditorBodyCtx, getBodyFolder } from './_dbg__AnimationEditorBodyItems';
import { type BodyControls, createBodyControls, type SandboxBody } from './_dbg__BodyControls';
import { createBodyMotion, DEFAULT_BODY_CONFIG } from './_dbg__BodyMotion';

type Item = { label?: string; title?: string } & Record<string, unknown>;

const build = (hasMotion: boolean) => {
  const config = { ...DEFAULT_BODY_CONFIG, turnToMoveDirection: true };
  const body: SandboxBody = { config, jumpSpeed: 5, mount: undefined, characterId: 'hero' };
  const motion = createBodyMotion('hero', config);
  const controls = createBodyControls();
  const ctx = {
    getControls: () => controls,
    setControls: vi.fn((changes: Partial<BodyControls>) => Object.assign(controls, changes)),
    getBody: () => body,
    getMotion: () => (hasMotion ? motion : null),
    restart: vi.fn(),
  } satisfies AnimationEditorBodyCtx;
  const { content } = getBodyFolder(ctx) as unknown as { content: Item[] };
  const item = (name: string) => content.find(({ label, title }) => (label ?? title) === name)!;
  const read = (name: string) => (item(name).get as () => unknown)();
  const write = (name: string, value: unknown) =>
    (item(name).onChange as (value: unknown, change: { last: boolean }) => void)(value, {
      last: true,
    });
  return { ctx, motion, item, read, write };
};

test('says what the body does and whose it is', () => {
  const { read, motion, item } = build(true);
  expect([read('Now'), read('Height')]).toEqual(['IDLE · 0.00 m/s', '0.00 m']);
  expect(read('As')).toBe('hero · 1.60 m · run ×1.5 · crouch ×0.9');
  (item('Drop').onClick as () => void)();
  expect([motion.place.y, read('Height')]).toEqual([3.8, '3.00 m']);
});

test('without a graph its buttons are off', () => {
  const { item, read } = build(false);
  expect(read('Now')).toContain('no graph runs');
  for (const name of ['Jump (J)', 'Drop', 'Start again']) {
    expect((item(name).disabled as () => boolean)()).toBe(true);
  }
});

test("the stick and a turn stand still again; the turn to the move is the character's by default", () => {
  const { ctx, item, read, write } = build(true);
  const isStill = item('Stand still').disabled as () => boolean;
  expect(isStill()).toBe(true);
  write('Move', { x: 0.5, y: 1 });
  expect([read('Move'), isStill()]).toEqual([{ x: 0.5, y: 1 }, false]);
  (item('Stand still').onClick as () => void)();
  expect(isStill()).toBe(true);
  expect(read('Turns to its move')).toBe(true);
  write('Turns to its move', false);
  expect(ctx.setControls).toHaveBeenLastCalledWith({ turnsToMove: false }, true);
  write('Turns to its move', true);
  expect(ctx.setControls).toHaveBeenLastCalledWith({ turnsToMove: null }, true);
});
