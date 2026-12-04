import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { stubKitDomAsync } from '../ui/testing/KitDom';
import { createHudRoot, getHUDRootCMP } from '../ui/core/HUD';
import { registerBuiltInIcons } from '../ui/core/icons/SvgIcon';
import type { DevFilesOpenBody, DevFilesSettingsBody } from './DevFilesProtocol';

// p841 D5: the open (its URL handed to the browser, every failure a toast) and the debugger's file
// link (hidden while OFF, disabled where the page can't open files). The routes are stand-ins.

const toasts = vi.hoisted(() => ({ added: [] as { type?: string; title?: unknown }[] }));
vi.mock(import('./DebuggerGUI'), () => ({
  addDebugToast: (props: { type?: string; title?: unknown }) => {
    toasts.added.push(props);
    return null;
  },
}));
const routes = vi.hoisted(() => ({
  open: vi.fn<(body: unknown) => Promise<DevFilesOpenBody>>(),
  settings: vi.fn<() => Promise<DevFilesSettingsBody>>(),
}));
vi.mock(import('./_dbg__DevFiles'), () => ({
  _postOpenInEditor: routes.open,
  _readDevFilesSettings: routes.settings,
}));

import { DevFilesError } from './DevFiles';
import {
  _openInEditorAsync,
  _refreshEditorStateAsync,
  _setEditorSettings,
  createOpenInEditorLink,
} from './_dbg__OpenInEditor';

const PATH = 'src/app/scenes/scene01/scene01.scene.json';

const settingsBody = (mode: DevFilesSettingsBody['settings']['editor']['mode']) =>
  ({
    settings: { editor: { mode } },
    fileEditor: { mode },
    projectEditor: {},
    editor: { mode: mode === 'AUTO' ? 'SERVER' : mode, command: null, commandFrom: 'GUESS' },
    file: 'aekasha.local.json',
    exists: true,
    warning: null,
  }) as DevFilesSettingsBody;

const flushAsync = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeAll(async () => {
  await stubKitDomAsync();
  createHudRoot({ slot: document.getElementById('hudSlot') as HTMLElement });
  registerBuiltInIcons();
});

beforeEach(() => {
  toasts.added.length = 0;
  routes.open.mockReset();
  routes.settings.mockReset();
});

describe('opening a file (p841 D5)', () => {
  it('posts the path and where to open it; a launch is all', async () => {
    routes.open.mockResolvedValue({
      opened: 'SERVER',
      path: PATH,
      line: 7,
      column: 3,
      searchFound: true,
    });
    expect(await _openInEditorAsync(PATH, { search: '"scene01Camera"' })).toMatchObject({
      opened: 'SERVER',
    });
    expect(routes.open).toHaveBeenCalledWith({
      path: PATH,
      line: undefined,
      column: undefined,
      search: '"scene01Camera"',
    });
    expect(toasts.added).toEqual([]);
  });

  it('hands a URL to the browser through a link’s click, and leaves no link', async () => {
    const url = 'vscode://file/repo/src/CONFIG.ts:1:1';
    routes.open.mockResolvedValue({
      url,
      path: 'src/CONFIG.ts',
      line: 1,
      column: 1,
      searchFound: null,
    });
    const clicked: string[] = [];
    const listener = (e: Event) => {
      clicked.push((e.target as HTMLAnchorElement).getAttribute('href') ?? '');
      e.preventDefault();
    };
    document.addEventListener('click', listener);
    expect(await _openInEditorAsync('src/CONFIG.ts')).toMatchObject({ url });
    document.removeEventListener('click', listener);
    expect(clicked).toEqual([url]);
    expect(document.querySelector(`a[href="${url}"]`)).toBeNull();
  });

  it('warns when the text isn’t in the file (opened at line 1)', async () => {
    routes.open.mockResolvedValue({
      opened: 'SERVER',
      path: PATH,
      line: 1,
      column: 1,
      searchFound: false,
    });
    expect(await _openInEditorAsync(PATH, { search: 'gone' })).toMatchObject({ line: 1 });
    expect(toasts.added).toMatchObject([{ type: 'warning', title: 'Opened at line 1' }]);
  });

  it('never rejects: a failure is a toast, NO_EDITOR pointing at the setting', async () => {
    routes.open.mockRejectedValue(new DevFilesError('NO_EDITOR', 'No editor found'));
    expect(await _openInEditorAsync(PATH)).toBeNull();
    expect(toasts.added).toMatchObject([
      { type: 'alert', title: `Not opened: ${PATH}`, message: expect.stringMatching(/Editor\)$/) },
    ]);
  });
});

describe('the file link (p841 D5)', () => {
  const addLink = (props: Parameters<typeof createOpenInEditorLink>[0]) => {
    const cmp = createOpenInEditorLink(props);
    getHUDRootCMP().add(cmp);
    const button = cmp.elem.querySelector('button') as HTMLButtonElement;
    return { cmp, button, code: cmp.elem.querySelector('code') as HTMLElement };
  };

  it('shows the path (or its label) and opens it at its search', async () => {
    routes.settings.mockResolvedValue(settingsBody('AUTO'));
    await _refreshEditorStateAsync();
    routes.open.mockResolvedValue({
      opened: 'SERVER',
      path: PATH,
      line: 2,
      column: 1,
      searchFound: true,
    });
    const { cmp, button, code } = addLink({ path: PATH, search: 'x', label: 'scene01.scene.json' });
    expect(code.textContent).toBe('scene01.scene.json');
    expect(button.getAttribute('aria-label')).toBe('Open in the editor');
    await flushAsync();
    expect(button.hasAttribute('hidden')).toBe(false);
    button.click();
    await flushAsync(); // the open waits for beforeOpenAsync
    expect(routes.open).toHaveBeenCalledWith({
      path: PATH,
      line: undefined,
      column: undefined,
      search: 'x',
    });
    cmp.remove();
  });

  it('hides its button while the setting is OFF, and shows it again after a change', async () => {
    routes.settings.mockResolvedValue(settingsBody('OFF'));
    await _refreshEditorStateAsync();
    const { cmp, button } = addLink({ path: PATH });
    await flushAsync();
    expect(button.hasAttribute('hidden')).toBe(true);
    _setEditorSettings(settingsBody('URL'));
    expect(button.hasAttribute('hidden')).toBe(false);
    cmp.remove();
    _setEditorSettings(settingsBody('OFF')); // a removed link isn't written
    expect(button.hasAttribute('hidden')).toBe(false);
  });

  it('runs beforeOpenAsync first, and opens nothing when it fails', async () => {
    routes.settings.mockResolvedValue(settingsBody('AUTO'));
    await _refreshEditorStateAsync();
    routes.open.mockResolvedValue({
      opened: 'SERVER',
      path: PATH,
      line: 1,
      column: 1,
      searchFound: null,
    });
    const order: string[] = [];
    const before = vi.fn(async () => {
      order.push('before');
    });
    routes.open.mockImplementation(async () => {
      order.push('open');
      return { opened: 'SERVER', path: PATH, line: 1, column: 1, searchFound: null };
    });
    const { cmp, button } = addLink({ path: PATH, beforeOpenAsync: before });
    button.click();
    await flushAsync();
    expect(order).toEqual(['before', 'open']);

    routes.open.mockClear();
    const failing = addLink({
      path: PATH,
      beforeOpenAsync: () => Promise.reject(new DevFilesError('INVALID_JSON', 'broken')),
    });
    failing.button.click();
    await flushAsync();
    expect(routes.open).not.toHaveBeenCalled();
    expect(toasts.added).toMatchObject([{ type: 'alert', title: `Not opened: ${PATH}` }]);
    cmp.remove();
    failing.cmp.remove();
  });

  it('is disabled with the reason where the page can’t open files', async () => {
    routes.settings.mockRejectedValue(new DevFilesError('NOT_LOCAL', 'not local'));
    await _refreshEditorStateAsync();
    const { cmp, button } = addLink({ path: PATH });
    await flushAsync();
    expect(button.getAttribute('aria-disabled')).toBe('true');
    button.click();
    await flushAsync();
    expect(routes.open).not.toHaveBeenCalled();
    cmp.remove();
  });
});
