import { describe, expect, test, vi } from 'vitest';
import type { EditorClip } from './_dbg__AnimationEditorAssets';
import { type AnimationEditorClipCtx, getClipTab } from './_dbg__AnimationEditorClipTab';
import type { MetadataEditing } from './_dbg__AnimationEditorMetadata';
import type { MetadataEdits, SelectedMetadataItem } from './_dbg__AnimationEditorMetadataEdits';

const CLIP = { key: 'moves/Walk', name: 'Walk', duration: 1, speed: 1 } as EditorClip;

type Item = { type?: string; title?: string; label?: string; content?: Item[] } & Record<
  string,
  unknown
>;

const createCtx = () => {
  let selected: SelectedMetadataItem | null = null;
  let reason: string | null = null;
  const edits = {
    getSelected: () => selected,
    getFindPlantsReason: () => reason,
  } as unknown as MetadataEdits;
  const ctx: AnimationEditorClipCtx = {
    getEdits: () => edits,
    getEditing: () => ({ setId: 'base', clip: CLIP }) as MetadataEditing,
    getClip: () => CLIP,
    isCrossfading: () => false,
    hasDraft: () => false,
    getBoneOptions: () => [],
    notify: vi.fn(),
    rebuild: vi.fn(),
    sets: {
      getSaveProblem: () => null,
      getSyncWarnings: () => [],
      getOtherSetIds: () => [],
      getDifferences: () => [],
      getDraftedKinds: () => [],
      copyToOthers: () => [],
      getAddTargets: () => [],
      addToSetAsync: () => Promise.resolve(null),
    },
  };
  return {
    ctx,
    select: (item: string | null) => {
      selected = item
        ? ({
            lane: 'markers',
            target: { kind: 'markers' },
            item: { id: item, time: 0 },
          } as SelectedMetadataItem)
        : null;
    },
    setReason: (text: string | null) => {
      reason = text;
    },
  };
};

const flatten = (items: Item[]): Item[] =>
  items.flatMap((item) => [item, ...(item.content ? flatten(item.content) : [])]);

const build = (ctx: AnimationEditorClipCtx) => {
  const tab = getClipTab(ctx);
  const sections = (tab.content as (ctx: unknown) => { content: Item[] }[])({});
  return { tab, items: flatten(sections[0].content) };
};

describe('the Clip tab', () => {
  test('is built again when the selected item changes, once', async () => {
    const { ctx, select } = createCtx();
    const { tab } = build(ctx);
    tab.onRefresh!();
    await Promise.resolve();
    expect(ctx.rebuild).not.toHaveBeenCalled();
    select('i1');
    tab.onRefresh!();
    tab.onRefresh!();
    await Promise.resolve();
    expect(ctx.rebuild).toHaveBeenCalledTimes(1);
  });

  test('"Find the plants" is on without a reason, off with it shown', () => {
    const { ctx, setReason } = createCtx();
    const { items } = build(ctx);
    const button = items.find(
      (item) => item.title === 'Find the plants' && item.type === 'button'
    )!;
    const off = items.find((item) => item.label === 'Off')!;
    expect((button.disabled as () => boolean)()).toBe(false);
    expect((off.hidden as () => boolean)()).toBe(true);
    setReason('The clip’s import hasn’t loaded');
    expect((button.disabled as () => boolean)()).toBe(true);
    expect((off.get as () => string)()).toBe('The clip’s import hasn’t loaded');
  });

  test('its read-only rows are monitors', () => {
    const { ctx } = createCtx();
    const { items } = build(ctx);
    for (const label of ['Clip', 'Root speed', 'Selected', 'Frame', 'Off']) {
      expect(items.find((item) => item.label === label)?.readonly).toBe(true);
    }
  });
});
