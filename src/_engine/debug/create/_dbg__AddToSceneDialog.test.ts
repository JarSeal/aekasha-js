import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// p844 D3: the "Add to scene" dialog. Its logic is `_dbg__AddToScene.test.ts`'.

const dialogs = vi.hoisted(() => ({
  props: new Map<string, { title: string; content: () => unknown }>(),
  open: new Set<string>(),
  closed: [] as string[],
}));
vi.mock(import('../../ui/overlays/windows/DialogWindow'), () => ({
  openDialog: (props: unknown) => {
    const dialog = props as { id: string; title: string; content: () => unknown };
    dialogs.props.set(dialog.id, dialog);
    dialogs.open.add(dialog.id);
  },
}));
vi.mock(import('../../ui/overlays/windows/DraggableWindow'), async (importOriginal) => ({
  ...(await importOriginal()),
  closeDraggableWindow: (id: string) => {
    dialogs.closed.push(id);
    dialogs.open.delete(id);
  },
  getDraggableWindow: (id: string) =>
    (dialogs.open.has(id) ? {} : undefined) as ReturnType<
      typeof import('../../ui/overlays/windows/DraggableWindow').getDraggableWindow
    >,
}));
const SCENE_PATH = 'src/app/scenes/forest/forest.scene.json';
const scenes = vi.hoisted(() => ({
  forest: { name: 'Forest', __sourcePath: 'src/app/scenes/forest/forest.scene.json' } as Record<
    string,
    unknown
  >,
  coded: { name: 'Coded' } as Record<string, unknown>,
}));
vi.mock(import('../../kernel/scene/Scene'), async (importOriginal) => ({
  ...(await importOriginal()),
  getCurrentSceneId: () => 'forest',
  getGeneratedAppData: () =>
    ({
      scenes,
      __index: [
        { type: 'camera', id: 'mainCam', sourcePath: 'src/app/cameras/mainCam.camera.json' },
        { type: 'camera', id: 'overview', sourcePath: 'src/app/cameras/overview.camera.json' },
        { type: 'texture', id: 'bark', sourcePath: 'src/app/textures/bark.texture.json' },
        { type: 'texture', id: 'moss', sourcePath: 'src/app/textures/moss.texture.json' },
      ],
    }) as unknown as ReturnType<typeof import('../../kernel/scene/Scene').getGeneratedAppData>,
}));
const toasts = vi.hoisted(() => [] as { type?: unknown; title?: unknown; message?: unknown }[]);
vi.mock(import('../DebuggerGUI'), async (importOriginal) => ({
  ...(await importOriginal()),
  addDebugToast: (props: { title?: unknown; message?: unknown }) => {
    toasts.push(props);
    return null;
  },
}));
const files = vi.hoisted(() => ({
  log: [] as string[],
  dryRun: null as unknown,
  sceneJson: null as { sha256: string; json: unknown } | null,
}));
vi.mock(import('../DevFiles'), async (importOriginal) => {
  const actual = await importOriginal();
  const answer = (value: unknown) => (value instanceof Error ? Promise.reject(value) : value);
  return {
    ...actual,
    dryRunDevFiles: (writes: unknown) => {
      files.log.push(`dryRun ${JSON.stringify(writes)}`);
      return Promise.resolve(answer(files.dryRun) as never);
    },
    writeDevFiles: (writes: unknown) => {
      files.log.push(`write ${JSON.stringify(writes)}`);
      return Promise.resolve({ results: [] } as never);
    },
    readDevFile: (path: string) => {
      files.log.push(`read ${path}`);
      return Promise.resolve(
        files.sceneJson && { path, bytes: new Uint8Array(), ...files.sceneJson }
      );
    },
  };
});

import type { CMPHandle } from '../../ui/core/CMPTypes';
import { createHudRoot, getHUDRootCMP } from '../../ui/core/HUD';
import { registerBuiltInIcons } from '../../ui/core/icons/SvgIcon';
import { dispatchKey, stubKitDomAsync } from '../../ui/testing/KitDom';
import { DevFilesError } from '../DevFiles';
import { ADD_TO_SCENE_DIALOG_ID, _openAddToSceneDialog } from './_dbg__AddToSceneDialog';

let root: CMPHandle | null = null;

const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

/** Opens the dialog and adds the content `openDialog` was given (null: none opened) */
const open = async (opts: Parameters<typeof _openAddToSceneDialog>[0] = {}) => {
  dialogs.props.delete(ADD_TO_SCENE_DIALOG_ID);
  await _openAddToSceneDialog(opts);
  const dialog = dialogs.props.get(ADD_TO_SCENE_DIALOG_ID);
  if (!dialog) return null;
  root?.remove();
  root = (dialog.content as () => CMPHandle)();
  getHUDRootCMP().add(root);
  await flush();
  return root.elem;
};

const getField = (elem: HTMLElement, label: string) =>
  [...elem.querySelectorAll<HTMLElement>('.aekField')].find(
    (field) => field.querySelector('.aekField__label')?.textContent?.replace('*', '') === label
  )!;
const getValues = (elem: HTMLElement, label: string) =>
  [...getField(elem, label).querySelectorAll('.aekCombobox__valueLabel')].map(
    (value) => value.textContent
  );
const getError = (elem: HTMLElement, label: string) => {
  const message = getField(elem, label).querySelector('.aekField__message');
  return message?.getAttribute('data-type') === 'error' ? message.textContent : null;
};
const pick = (elem: HTMLElement, label: string, id: string) => {
  const input = getField(elem, label).querySelector<HTMLInputElement>('input')!;
  dispatchKey(input, 'keydown', 'ArrowDown');
  const option = [...elem.ownerDocument.querySelectorAll<HTMLElement>('[role="option"]')].find(
    (one) => one.textContent?.includes(id)
  )!;
  option.click();
};
const remove = (elem: HTMLElement, label: string, index: number) =>
  getField(elem, label).querySelectorAll<HTMLElement>('.aekCombobox__remove')[index].click();
const submit = async (elem: HTMLElement) => {
  elem
    .querySelector('form')!
    .dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  await flush();
};
const summary = (elem: HTMLElement) => elem.querySelector('.aekForm__summary')?.textContent;
const writes = () => files.log.filter((line) => line.startsWith('write'));

beforeAll(async () => {
  await stubKitDomAsync();
  createHudRoot({ slot: document.getElementById('hudSlot')! });
  registerBuiltInIcons();
});

beforeEach(() => {
  files.log = [];
  files.dryRun = { results: [] };
  files.sceneJson = {
    sha256: 'h1',
    json: {
      $schema: '../../../../.schemas/scene.schema.json',
      id: 'forest',
      sceneFile: './scenes/forest/forest.ts',
      cameras: ['mainCam', { camProps: { type: 'PERSPECTIVE', appId: 'inlineCam' } }],
      textures: ['bark'],
      __saveData: {},
    },
  };
  dialogs.closed = [];
  toasts.length = 0;
});

afterEach(() => {
  root?.remove();
  root = null;
  dialogs.open.clear();
});

describe('the Add to scene dialog (p844 D3)', () => {
  it('shows the scene’s lists by group, its ids picked, its inline items in the hint', async () => {
    const elem = (await open())!;
    expect(dialogs.props.get(ADD_TO_SCENE_DIALOG_ID)!.title).toBe('Add to scene Forest');
    const legends = [...elem.querySelectorAll('legend')].map((legend) => legend.textContent);
    expect(legends).toEqual(['Scene', 'Assets']);
    expect(getValues(elem, 'Cameras')).toEqual(['mainCam']);
    expect(getValues(elem, 'Textures')).toEqual(['bark']);
    expect(getField(elem, 'Cameras').textContent).toContain('Inline, kept as they are: inlineCam');
  });

  it('writes the lists changed against the hash read, closes and toasts', async () => {
    const elem = (await open())!;
    pick(elem, 'Textures', 'moss');
    remove(elem, 'Cameras', 0);
    await submit(elem);
    expect(writes()).toEqual([
      `write ${JSON.stringify([
        {
          path: SCENE_PATH,
          json: {
            $schema: '../../../../.schemas/scene.schema.json',
            id: 'forest',
            sceneFile: './scenes/forest/forest.ts',
            cameras: [{ camProps: { type: 'PERSPECTIVE', appId: 'inlineCam' } }],
            textures: ['bark', 'moss'],
            __saveData: {},
          },
          expectedHash: 'h1',
        },
      ])}`,
    ]);
    expect(files.log.some((line) => line.startsWith('dryRun'))).toBe(true);
    expect(toasts).toEqual([{ type: 'success', title: 'Scene saved', message: SCENE_PATH }]);
    expect(dialogs.closed).toEqual([ADD_TO_SCENE_DIALOG_ID]);
  });

  it('writes nothing when nothing changed', async () => {
    const elem = (await open())!;
    await submit(elem);
    expect(writes()).toEqual([]);
    expect(summary(elem)).toContain('Nothing changed');
  });

  it('refuses an id the scene has inline, on its list', async () => {
    files.sceneJson = {
      sha256: 'h1',
      json: { id: 'forest', cameras: [{ camProps: { type: 'PERSPECTIVE', appId: 'overview' } }] },
    };
    const elem = (await open())!;
    pick(elem, 'Cameras', 'overview');
    await submit(elem);
    expect(getError(elem, 'Cameras')).toBe('“overview” is inline in the scene already');
    expect(writes()).toEqual([]);
  });

  it('puts a changed file in the form’s error, and keeps the dialog open', async () => {
    const elem = (await open())!;
    pick(elem, 'Textures', 'moss');
    files.dryRun = new DevFilesError('CONFLICT', 'Conflict', [{ path: SCENE_PATH }]);
    await submit(elem);
    expect(summary(elem)).toContain('changed since it was read: open the dialog again');
    expect(dialogs.closed).toEqual([]);
  });

  it('shows only the asked lists', async () => {
    const elem = (await open({ lists: ['textures', 'fogs'] }))!;
    expect(getField(elem, 'Cameras')).toBeUndefined();
    expect(getValues(elem, 'Textures')).toEqual(['bark']);
    // No fog in the index or the scene
    expect(getField(elem, 'Fogs')).toBeUndefined();
  });

  it('is a toast for a scene without a JSON file, or without a list to show', async () => {
    expect(await open({ sceneId: 'coded' })).toBeNull();
    expect(await open({ lists: ['fogs'] })).toBeNull();
    expect(toasts.map((toast) => toast.message)).toEqual([
      'Coded: the scene JSON has no file path',
      'No list to add to: fogs',
    ]);
  });
});
