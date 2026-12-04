import { beforeAll, describe, expect, it, vi } from 'vitest';
import { stubKitDomAsync } from '../ui/testing/KitDom';
import { createHudRoot, getHUDRootCMP } from '../ui/core/HUD';
import type { OpenInEditorLinkProps } from './_dbg__OpenInEditor';
import type { SourceFileRef } from './_dbg__SaveEntries';

// p841 D7: the file row (its link made again when the file changes, hidden without one) and the
// value source rows' File row. The link is a stand-in: `_dbg__OpenInEditor.test.ts` has its own.

const links = vi.hoisted(() => ({ made: [] as OpenInEditorLinkProps[], removed: 0 }));
vi.mock(import('./_dbg__OpenInEditor'), async () => {
  const { CMP: makeCmp } = await import('../ui/core/CMP');
  return {
    createOpenInEditorLink: (props: OpenInEditorLinkProps) => {
      links.made.push(props);
      return makeCmp({
        tag: 'code',
        class: 'link',
        text: props.search ? `${props.path} @ ${props.search}` : props.path,
        onRemoveCmp: () => links.removed++,
      });
    },
  };
});

import {
  createDebugWindowGrid,
  getFileRowItem,
  getValueSourceItems,
} from './_dbg__DebugWindowGrid';

beforeAll(async () => {
  await stubKitDomAsync();
  createHudRoot({ slot: document.getElementById('hudSlot') as HTMLElement });
});

const mount = (items: Parameters<typeof createDebugWindowGrid>[0]['items']) => {
  const window = createDebugWindowGrid({ items });
  getHUDRootCMP().add(window.cmp);
  return window;
};

const getRow = (root: Element) => root.querySelector('.aekPropertyGrid__customRow') as HTMLElement;

describe('the file row (p841 D7)', () => {
  it('shows its label and the link, or hides without a file', () => {
    links.made.length = 0;
    const { cmp } = mount([
      getFileRowItem('File', { path: 'src/app/a.camera.json' }),
      getFileRowItem('Scene file', null),
    ]);
    const [withFile, without] = cmp.elem.querySelectorAll('.aekPropertyGrid__customRow');
    expect(withFile.textContent).toBe('Filesrc/app/a.camera.json');
    expect(withFile.hasAttribute('hidden')).toBe(false);
    expect(without.hasAttribute('hidden')).toBe(true);
    expect(without.querySelector('.link')).toBeNull();
    expect(links.made).toEqual([{ path: 'src/app/a.camera.json' }]);
    cmp.remove();
  });

  it('reads a function on every refresh, making the link again only when the file changes', () => {
    links.made.length = 0;
    links.removed = 0;
    let file: SourceFileRef | null = null;
    const { cmp, grid } = mount([getFileRowItem('File', () => file)]);
    const row = getRow(cmp.elem);
    expect(row.hasAttribute('hidden')).toBe(true);

    file = { path: 'src/app/s.scene.json', search: '"id": "fog"' };
    grid.refresh();
    expect(row.hasAttribute('hidden')).toBe(false);
    expect(row.querySelector('.link')?.textContent).toBe('src/app/s.scene.json @ "id": "fog"');

    // The same file in a new object: kept
    file = { path: 'src/app/s.scene.json', search: '"id": "fog"' };
    grid.refresh();
    expect(links.made).toHaveLength(1);

    file = { path: 'src/app/s.scene.json', search: '"id": "mist"' };
    grid.refresh();
    expect(links.made).toHaveLength(2);
    expect(links.removed).toBe(1);
    expect(row.querySelectorAll('.link')).toHaveLength(1);

    file = null;
    grid.refresh();
    expect(row.hasAttribute('hidden')).toBe(true);
    expect(row.querySelector('.link')).toBeNull();
    cmp.remove();
  });

  it('removes its link with the grid', () => {
    links.removed = 0;
    const { cmp } = mount([getFileRowItem('File', { path: 'a.json' })]);
    cmp.remove();
    expect(links.removed).toBe(1);
  });

  it('is a value source row after the origin, only with a file', () => {
    const labels = (file?: SourceFileRef | null) => {
      const { cmp } = mount(
        getValueSourceItems({
          source: 'SCENE_JSON',
          persistable: true,
          getOverriddenKeys: () => [],
          file,
        })
      );
      const texts = [
        ...cmp.elem.querySelectorAll('.aekField__label, .aekPropertyGrid__customRow > span'),
      ].map((elem) => elem.textContent);
      cmp.remove();
      return texts;
    };
    expect(labels({ path: 'a.light.json' }).slice(0, 2)).toEqual(['Origin', 'File']);
    expect(labels(null)).not.toContain('File');
    expect(labels()).not.toContain('File');
  });
});
