import { beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { stubKitDomAsync } from '../../../../ui/testing/KitDom';
import type { CMPHandle } from '../../../../ui/core/CMPTypes';
import { createBindingScheduler } from '../../../../ui/forms/binding/BindingScheduler';
import type { EditorClip, EditorClipGroup } from './_dbg__AnimationEditorAssets';
import {
  type AnimationEditorTabsCtx,
  createAnimationEditorTabs,
} from './_dbg__AnimationEditorTabs';

beforeAll(async () => {
  await stubKitDomAsync();
});

const clip = (importId: string, name: string, clipSets: string[] = []): EditorClip => ({
  importId,
  name,
  key: `${importId}/${name}`,
  duration: 1,
  frameRate: 30,
  speed: name === 'Walk' ? 1.5 : 0,
  clipSets,
  namingSets: clipSets,
});

const GROUPS: EditorClipGroup[] = [
  { importId: 'robot', title: 'Own clips', clips: [clip('robot', 'Boot')] },
  {
    importId: 'moves',
    title: 'The moves',
    clips: [clip('moves', 'Walk', ['locomotion']), clip('moves', 'Run')],
  },
];

let shownKey: string | null;
let status: string | null;
let filter: string;
const playClip = vi.fn((next: EditorClip) => (shownKey = next.key));

const mount = (groups = GROUPS) => {
  const [clips] = createAnimationEditorTabs({
    getGroups: () => groups,
    getClipKey: () => shownKey,
    playClip,
    getStatus: () => status,
    getFilter: () => filter,
    setFilter: (query: string) => (filter = query),
    refresh: () => clips.onRefresh?.(),
  } as unknown as AnimationEditorTabsCtx);
  // The crossfade's pane, then the lists
  const [, root] = clips.content({ scheduler: createBindingScheduler() }) as [unknown, CMPHandle];
  document.body.append(root.elem);
  const rows = () => [...root.elem.querySelectorAll<HTMLElement>('[data-key]')];
  return {
    root: root.elem,
    refresh: () => clips.onRefresh?.(),
    row: (key: string) => rows().find((row) => row.dataset.key === key)!,
    shown: () =>
      rows()
        .filter((row) => !row.hasAttribute('hidden'))
        .map((row) => row.dataset.key),
    selected: () =>
      rows()
        .filter((row) => row.getAttribute('aria-selected') === 'true')
        .map((row) => row.dataset.key),
  };
};

beforeEach(() => {
  shownKey = 'robot/Boot';
  status = null;
  filter = '';
  playClip.mockClear();
});

describe('the Clips tab', () => {
  test('lists the clips by import with their figures and clip sets, the shown one selected', () => {
    const { root, row, selected } = mount();
    const headings = [...root.querySelectorAll('h4')].map((elem) => elem.textContent);
    expect(headings[0]).toContain('Own clips');
    expect(headings[1]).toContain('The moves');
    expect(row('moves/Walk').textContent).toContain('1.00 s · 1.50 m/s');
    expect(row('moves/Walk').querySelector('.aekBadge')?.textContent).toBe('locomotion');
    expect(selected()).toEqual(['robot/Boot']);
  });

  test("a click plays a clip, over the lists: the last one's is selected no more", () => {
    const { row, refresh, selected } = mount();
    row('moves/Run').click();
    expect(playClip).toHaveBeenCalledExactlyOnceWith(GROUPS[1].clips[1]);
    refresh();
    expect(selected()).toEqual(['moves/Run']);
    // A clip that failed to play isn't shown: picked again, it's tried again
    shownKey = null;
    refresh();
    expect(selected()).toEqual([]);
    row('moves/Run').click();
    expect(playClip).toHaveBeenCalledTimes(2);
  });

  test('the search filters every list by name and clip set, from its saved text', () => {
    filter = 'run';
    expect(mount().shown()).toEqual(['moves/Run']);
    filter = 'locomotion';
    expect(mount().shown()).toEqual(['moves/Walk']);
    filter = '';
    const { root, shown } = mount();
    const input = root.querySelector('input')!;
    input.value = 'boo';
    input.dispatchEvent(new window.Event('input', { bubbles: true }));
    expect(shown()).toEqual(['robot/Boot']);
    expect(filter).toBe('boo');
    // A list without a match clears the search for all (its click takes the focus from the field)
    input.dispatchEvent(new window.Event('blur'));
    root.querySelector<HTMLElement>('.aekList__clear')!.click();
    expect(shown()).toHaveLength(3);
    expect([filter, input.value]).toEqual(['', '']);
  });

  test("says what's loading, and a model without clips", () => {
    status = 'Loading The moves…';
    const { root, refresh } = mount();
    const line = root.querySelector('[role="status"]')!;
    expect(line.textContent).toBe('Loading The moves…');
    status = null;
    refresh();
    expect(line.textContent).toBe('');
    const empty = mount([]);
    expect(empty.root.textContent).toContain('No clips for this model.');
    expect(empty.root.querySelector('input')).toBeNull();
  });
});

describe("the Clips tab's crossfade", () => {
  type Item = Record<string, unknown> & { label?: string };
  const getFolder = (ctx: Partial<AnimationEditorTabsCtx>) => {
    const [clips] = createAnimationEditorTabs({
      getGroups: () => GROUPS,
      getClipKey: () => shownKey,
      getStatus: () => null,
      getFilter: () => '',
      ...ctx,
    } as unknown as AnimationEditorTabsCtx);
    const [pane] = clips.content({ scheduler: createBindingScheduler() }) as unknown as [
      { content: [{ title: string; content: Item[] }] },
    ];
    return pane.content[0];
  };
  const CROSSFADE = {
    isOn: true,
    clip: { importId: 'moves', name: 'Run' },
    duration: 0.3,
    start: 0.7,
    from: 0,
    isFirstLooping: true,
  };

  test('its fields read the crossfade and change it, disabled without a clip', () => {
    const setCrossfade = vi.fn();
    const setCrossfadeClip = vi.fn();
    const folder = getFolder({
      getCrossfade: () => CROSSFADE,
      setCrossfade,
      setCrossfadeClip,
      getCrossfadeOptions: () => [{ label: 'Run', value: 'moves/Run' }],
    });
    expect(folder.title).toBe('Crossfade');
    const item = (label: string) => folder.content.find((one) => one.label === label)!;
    expect(folder.content.map(({ label }) => label)).toEqual([
      'Crossfade',
      'Second clip',
      'Fade',
      'Starts at',
      'Second from',
      'First loops',
    ]);
    expect((item('Second clip').get as () => string)()).toBe('moves/Run');
    expect((item('Starts at').get as () => number)()).toBe(0.7);
    (item('Second clip').onChange as (value: unknown) => void)('moves/Walk');
    expect(setCrossfadeClip).toHaveBeenCalledWith('moves/Walk');
    (item('Fade').onChange as (value: unknown, change: { last: boolean }) => void)(0.4, {
      last: false,
    });
    expect(setCrossfade).toHaveBeenLastCalledWith({ duration: 0.4 }, false);
    (item('Crossfade').onChange as (value: unknown) => void)(false);
    expect(setCrossfade).toHaveBeenLastCalledWith({ isOn: false }, true);
    expect((item('Fade').disabled as () => boolean)()).toBe(false);
    const none = getFolder({ getCrossfade: () => null });
    expect((none.content[2].disabled as () => boolean)()).toBe(true);
    expect((none.content[0].get as () => boolean)()).toBe(false);
  });
});
