import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// The dialogs' contents are captured from openDialog, by id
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
const scenes = vi.hoisted(() => ({
  forest: { name: 'Forest', __sourcePath: 'src/app/scenes/forest/forest.scene.json' } as Record<
    string,
    unknown
  >,
}));
vi.mock(import('../../kernel/scene/Scene'), async (importOriginal) => ({
  ...(await importOriginal()),
  getCurrentSceneId: () => 'forest',
  getGeneratedAppData: () =>
    ({
      scenes,
      __index: [
        { type: 'camera', id: 'mainCam', sourcePath: 'src/app/cameras/mainCam.camera.json' },
        { type: 'texture', id: 'sky', sourcePath: 'src/app/textures/sky.texture.json' },
      ],
    }) as unknown as ReturnType<typeof import('../../kernel/scene/Scene').getGeneratedAppData>,
}));
const toasts = vi.hoisted(() => [] as { type?: unknown; title?: unknown; message?: unknown }[]);
// p846 D4: the debug camera's target a scene entry is placed at
const viewTarget = vi.hoisted(() => ({
  value: null as { x: number; y: number; z: number } | null,
}));
vi.mock(import('../../kernel/camera/debug/CameraDebugStorage'), async (importOriginal) => ({
  ...(await importOriginal()),
  readDebugCameraTarget: () => viewTarget.value,
}));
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
  write: null as unknown,
  status: { available: true } as unknown,
  opened: [] as string[],
  sceneJson: null as { sha256: string; json: unknown } | null,
  gatherListeners: [] as ((event: { files: string[] }) => unknown)[],
}));
vi.mock(import('../DevFiles'), async (importOriginal) => {
  const actual = await importOriginal();
  const answer = (value: unknown) => (value instanceof Error ? Promise.reject(value) : value);
  return {
    ...actual,
    getDevFilesStatus: () => Promise.resolve(files.status as never),
    dryRunDevFiles: (writes: unknown) => {
      files.log.push(`dryRun ${JSON.stringify(writes)}`);
      return Promise.resolve(answer(files.dryRun) as never);
    },
    writeDevFiles: (writes: unknown) => {
      files.log.push(`write ${JSON.stringify(writes)}`);
      return Promise.resolve(answer(files.write) as never);
    },
    readDevFile: (path: string) => {
      files.log.push(`read ${path}`);
      return Promise.resolve(
        files.sceneJson && { path, bytes: new Uint8Array(), ...files.sceneJson }
      );
    },
    openInEditorAsync: (path: string) => {
      files.log.push(`open ${path}`);
      files.opened.push(path);
      return Promise.resolve(true);
    },
    onDevDataGathered: (fn: Parameters<typeof actual.onDevDataGathered>[0]) => {
      files.gatherListeners.push(fn as (event: { files: string[] }) => unknown);
      return () => {
        files.gatherListeners = files.gatherListeners.filter((one) => one !== fn);
      };
    },
  };
});
vi.mock(import('../_dbg__DevFilesGather'), async (importOriginal) => ({
  ...(await importOriginal()),
  _keepSceneForReload: (_now?: number, sceneId?: string | null) => {
    files.log.push(`keep ${sceneId}`);
  },
}));
const editor = vi.hoisted(() => ({ mode: 'SERVER' as string, urlTemplate: null as string | null }));
vi.mock(import('../_dbg__OpenInEditor'), () => ({
  _getEditorStateAsync: () =>
    Promise.resolve({
      settings: { editor: { mode: editor.mode, urlTemplate: editor.urlTemplate } },
    } as never),
}));
vi.mock(import('../_dbg__DevFiles'), () => ({
  _listDevFolder: (dir: string) =>
    Promise.resolve({
      dir,
      dirs: dir === 'src/app/' ? ['cameras', 'scenes'] : [],
      files: [],
      isTruncated: false,
    }),
}));

import type { CMPHandle } from '../../ui/core/CMPTypes';
import { createHudRoot, getHUDRootCMP } from '../../ui/core/HUD';
import { registerBuiltInIcons } from '../../ui/core/icons/SvgIcon';
import { dispatchKey, stubKitDomAsync } from '../../ui/testing/KitDom';
import type { CreateDialogOpts, CreateFormDef, CreateSceneEntryFormDef } from '../CreateForms';
import { DevFilesError } from '../DevFiles';
import { CREATE_DIALOG_ID, _openCreateDialog } from './_dbg__CreateDialog';

const CAMERA: CreateFormDef = {
  type: 'camera',
  label: 'Camera',
  group: 'SCENE',
  idSpace: 'camera',
  suffix: '.camera.json',
  schema: 'camera',
  fields: [
    {
      key: 'type',
      jsonPath: 'camProps.type',
      kind: 'variant',
      label: 'Type',
      options: [
        { value: 'PERSPECTIVE', label: 'Perspective' },
        { value: 'ORTHOGRAPHIC', label: 'Orthographic' },
      ],
      variants: {
        PERSPECTIVE: [
          { key: 'fov', jsonPath: 'camProps.fov', kind: 'number', label: 'FOV', default: 50 },
        ],
        ORTHOGRAPHIC: [
          { key: 'frustumSize', jsonPath: 'camProps.frustumSize', kind: 'number', label: 'Size' },
        ],
      },
    },
  ],
  defaultFolder: (ctx) => ctx.sceneFolder ?? 'src/app/cameras/',
  suggestedFolders: () => ['src/app/cameras/'],
  toFiles: (values, ctx) => [
    {
      path: `${ctx.folder}${ctx.id}.camera.json`,
      json: { camProps: { type: values.type, fov: values.fov }, entityOpts: { appId: ctx.id } },
    },
  ],
};
const FOG: CreateFormDef = { ...CAMERA, type: 'fog', label: 'Fog', suffix: '.fog.json' };
const SCENE_CAMERA: CreateFormDef = { ...CAMERA, type: 'sceneCamera', sceneList: 'cameras' };
const SCENE_PATH = 'src/app/scenes/forest/forest.scene.json';
/** A form whose folder its id names, its code opened, the reload starting its id (p844) */
const FIXED: CreateFormDef = {
  ...CAMERA,
  type: 'stage',
  label: 'Stage',
  isFolderFixed: true,
  defaultFolder: (ctx) => (ctx.id ? `src/app/scenes/${ctx.id}/` : 'src/app/scenes/'),
  toFiles: (values, ctx) => [
    ...CAMERA.toFiles(values, ctx),
    { path: `${ctx.folder}${ctx.id}.ts`, template: 'sceneFile', vars: { TemplateId: ctx.id } },
  ],
  openInEditor: 'CODE',
  reloadSceneId: (_values, ctx) => ctx.id,
};

let root: CMPHandle | null = null;

const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

/** Opens a form's dialog and adds the content `openDialog` was given */
const open = async (
  def: CreateFormDef = CAMERA,
  preset?: Record<string, unknown>,
  onCreated?: CreateDialogOpts['onCreated']
) => {
  _openCreateDialog(def, { ...(preset ? { preset } : {}), ...(onCreated ? { onCreated } : {}) });
  return mountLatest();
};
const mountLatest = async () => {
  root?.remove();
  root = (dialogs.props.get(CREATE_DIALOG_ID)!.content as () => CMPHandle)();
  getHUDRootCMP().add(root);
  await flush();
  return root.elem;
};

const getField = (elem: HTMLElement, label: string) =>
  [...elem.querySelectorAll<HTMLElement>('.aekField')].find(
    (field) => field.querySelector('.aekField__label')?.textContent?.replace('*', '') === label
  )!;
const getInput = (elem: HTMLElement, label: string) =>
  getField(elem, label).querySelector<HTMLInputElement>('input')!;
const getError = (elem: HTMLElement, label: string) => {
  const message = getField(elem, label).querySelector('.aekField__message');
  return message?.getAttribute('data-type') === 'error' ? message.textContent : null;
};
const typeId = (elem: HTMLElement, text: string) => {
  const input = getInput(elem, 'Id');
  input.value = text;
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
};
const getButton = (elem: HTMLElement, label: string) =>
  [...elem.querySelectorAll<HTMLButtonElement>('button.aekButton')].find(
    (button) => button.textContent === label
  )!;
const willCreate = (elem: HTMLElement) =>
  [...elem.querySelectorAll('ul li')].map((item) => item.textContent);
const submit = async (elem: HTMLElement) => {
  elem
    .querySelector('form')!
    .dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  await flush();
};
const summary = (elem: HTMLElement) => elem.querySelector('.aekForm__summary')?.textContent;

beforeAll(async () => {
  await stubKitDomAsync();
  createHudRoot({ slot: document.getElementById('hudSlot')! });
  registerBuiltInIcons();
});

beforeEach(() => {
  files.log = [];
  files.dryRun = { results: [] };
  files.write = { results: [] };
  files.status = { available: true };
  files.opened = [];
  files.sceneJson = { sha256: 'h1', json: { id: 'forest', cameras: ['mainCam'], __saveData: {} } };
  files.gatherListeners = [];
  scenes.forest.__sourcePath = SCENE_PATH;
  editor.mode = 'SERVER';
  editor.urlTemplate = null;
  dialogs.closed = [];
  toasts.length = 0;
});

afterEach(() => {
  root?.remove();
  root = null;
  dialogs.open.clear();
});

describe('the Create dialog (p842 D3)', () => {
  it('has the id, the folder, the form’s fields and the files it will create', async () => {
    const elem = await open();
    expect(dialogs.props.get(CREATE_DIALOG_ID)!.title).toBe('Create camera');
    expect(getInput(elem, 'Folder').value).toBe('src/app/scenes/forest/');
    expect(getField(elem, 'FOV').hidden).toBe(false);
    expect(getField(elem, 'Size').hidden).toBe(true);
    expect(willCreate(elem)).toEqual(['An id and a folder first']);

    typeId(elem, 'overview');
    expect(willCreate(elem)).toEqual(['src/app/scenes/forest/overview.camera.json']);
    // The variant's other choice
    getField(elem, 'Type').querySelectorAll<HTMLInputElement>('input')[1].click();
    expect(getField(elem, 'FOV').hidden).toBe(true);
    expect(getField(elem, 'Size').hidden).toBe(false);
  });

  it('makes a multiSelect a combobox of its options taking several (p843 D4)', async () => {
    const def: CreateFormDef = {
      ...CAMERA,
      fields: [
        {
          key: 'presets',
          kind: 'multiSelect',
          label: 'Presets',
          default: ['B'],
          options: [
            { value: 'A', label: 'Alpha' },
            { value: 'B', label: 'Beta' },
          ],
        },
      ],
    };
    const field = getField(await open(def), 'Presets');
    expect(field.querySelector('.aekCombobox')!.hasAttribute('data-multiple')).toBe(true);
    const labels = [...field.querySelectorAll('.aekCombobox__valueLabel')];
    expect(labels.map((label) => label.textContent)).toEqual(['Beta']);
  });

  it('makes a select with allowCustom a combobox, its getter read on every open (p843 D5)', async () => {
    const ids = ['terrainScatter'];
    const def: CreateFormDef = {
      ...CAMERA,
      fields: [
        {
          key: 'generator',
          kind: 'select',
          label: 'Generator',
          allowCustom: true,
          options: () => ids.map((id) => ({ value: id, label: id })),
        },
      ],
    };
    const elem = await open(def);
    const input = getInput(elem, 'Generator');
    expect(getField(elem, 'Generator').querySelector('.aekCombobox')).not.toBeNull();
    expect(input.value).toBe('terrainScatter');
    ids.push('uniformScatter');
    dispatchKey(input, 'keydown', 'ArrowDown');
    const options = [...elem.ownerDocument.querySelectorAll('[role="option"]')];
    expect(options.map((option) => option.textContent)).toContain('uniformScatter');
  });

  it('fills a preset: the id, the folder and the values', async () => {
    const elem = await open(CAMERA, { id: 'top', folder: 'src/app/cameras', type: 'ORTHOGRAPHIC' });
    expect(getInput(elem, 'Id').value).toBe('top');
    expect(getInput(elem, 'Folder').value).toBe('src/app/cameras/');
    expect(getField(elem, 'Size').hidden).toBe(false);
    expect(willCreate(elem)).toEqual(['src/app/cameras/top.camera.json']);
  });

  it('creates: the dry run, the writes with `$schema`, a toast, closed', async () => {
    const elem = await open();
    typeId(elem, 'overview');
    await submit(elem);
    const writes = [
      {
        path: 'src/app/scenes/forest/overview.camera.json',
        json: {
          $schema: '../../../../.schemas/camera.schema.json',
          camProps: { type: 'PERSPECTIVE', fov: 50 },
          entityOpts: { appId: 'overview' },
        },
        expectedHash: null,
      },
    ];
    expect(files.log).toEqual([
      `dryRun ${JSON.stringify(writes)}`,
      `write ${JSON.stringify(writes)}`,
    ]);
    expect(toasts).toEqual([
      { type: 'success', title: 'Created', message: 'src/app/scenes/forest/overview.camera.json' },
    ]);
    expect(dialogs.closed).toEqual([CREATE_DIALOG_ID]);
    expect(files.opened).toEqual([]);
  });

  it('tells its opener the id and the files, before the reload goes on (p843 D8)', async () => {
    const results: unknown[] = [];
    const elem = await open(SCENE_CAMERA, { type: 'PERSPECTIVE' }, (result) => {
      // The gather's reload is still held when the opener hears it
      expect(files.gatherListeners).toHaveLength(1);
      results.push(result);
    });
    typeId(elem, 'overview');
    await submit(elem);
    expect(results).toEqual([
      { id: 'overview', paths: ['src/app/scenes/forest/overview.camera.json', SCENE_PATH] },
    ]);
    expect(files.gatherListeners).toHaveLength(0);
  });

  it('tells its opener nothing when the server refuses, and closes when it throws', async () => {
    const onCreated = vi.fn(() => {
      throw new Error('opener failed');
    });
    const elem = await open(CAMERA, undefined, onCreated);
    typeId(elem, 'overview');
    files.dryRun = new DevFilesError('CONFLICT', 'Conflict', [
      { path: 'src/app/scenes/forest/overview.camera.json', currentHash: 'abc' },
    ]);
    await submit(elem);
    expect(onCreated).not.toHaveBeenCalled();
    expect(dialogs.closed).toEqual([]);

    // The same dialog, its id changed (which clears the server's error)
    files.dryRun = { results: [] };
    typeId(elem, 'overview2');
    await submit(elem);
    expect(onCreated).toHaveBeenCalledOnce();
    expect(dialogs.closed).toContain(CREATE_DIALOG_ID);
  });

  it('“Create and open” opens the file before the reload goes on', async () => {
    let finishOpen = () => {};
    const elem = await open();
    typeId(elem, 'overview');
    files.write = new Promise((resolve) => {
      // The gather comes while the commit's answer is on its way
      finishOpen = () => resolve({ results: [] });
    });
    getButton(elem, 'Create and open').click();
    await flush();
    const path = 'src/app/scenes/forest/overview.camera.json';
    const held = files.gatherListeners.map((fn) => fn({ files: [path] }))[0] as Promise<void>;
    let isReleased = false;
    void held.then(() => {
      isReleased = true;
    });
    await flush();
    expect(isReleased).toBe(false);
    finishOpen();
    await flush();
    expect(files.opened).toEqual([path]);
    expect(isReleased).toBe(true);
    expect(dialogs.closed).toEqual([CREATE_DIALOG_ID]);
  });

  it('sends nothing more once it’s closed during a submit, and lets the reload go', async () => {
    let answerDryRun = () => {};
    const elem = await open();
    typeId(elem, 'overview');
    files.dryRun = new Promise((resolve) => {
      answerDryRun = () => resolve({ results: [] });
    });
    await submit(elem);
    expect(files.gatherListeners).toHaveLength(1);
    root?.remove();
    root = null;
    answerDryRun();
    await flush();
    expect(files.log.map((line) => line.split(' ')[0])).toEqual(['dryRun']);
    expect(files.gatherListeners).toHaveLength(0);
    expect(toasts).toEqual([]);
  });

  it('checks the id before the server: its format and its id space', async () => {
    const elem = await open();
    typeId(elem, 'mainCam');
    await submit(elem);
    expect(files.log).toEqual([]);
    expect(getError(elem, 'Id')).toBe('“mainCam” is taken by src/app/cameras/mainCam.camera.json');
    typeId(elem, '9lives');
    getInput(elem, 'Id').dispatchEvent(new window.Event('focusout', { bubbles: true }));
    expect(getError(elem, 'Id')).toMatch(/starts with a letter/);
  });

  it('puts the dry run’s schema issues on their fields, the others in the form’s error', async () => {
    const elem = await open();
    typeId(elem, 'overview');
    const path = 'src/app/scenes/forest/overview.camera.json';
    files.dryRun = new DevFilesError('INVALID_SCHEMA', 'Invalid', [
      {
        path,
        issues: [
          { path: 'camProps.fov', message: 'Too big' },
          { path: 'entityOpts.appId', message: 'Bad app id' },
        ],
      },
    ]);
    await submit(elem);
    expect(getError(elem, 'FOV')).toBe('Too big');
    expect(summary(elem)).toContain(`${path}: entityOpts.appId: Bad app id`);
    expect(files.log).toHaveLength(1);
    expect(dialogs.closed).toEqual([]);
    expect(getButton(elem, 'Create').disabled).toBe(false);
    // A change takes the server's error off its field
    const fov = getInput(elem, 'FOV');
    fov.value = '40';
    fov.dispatchEvent(new window.Event('input', { bubbles: true }));
    dispatchKey(fov, 'keydown', 'Enter');
    expect(getError(elem, 'FOV')).toBeNull();
  });

  it('puts a taken path on the id and a layout refusal on the folder', async () => {
    const elem = await open();
    typeId(elem, 'overview');
    const path = 'src/app/scenes/forest/overview.camera.json';
    files.dryRun = new DevFilesError('CONFLICT', 'Conflict', [{ path, currentHash: 'abc' }]);
    await submit(elem);
    expect(getError(elem, 'Id')).toBe(`${path} exists`);
    // The server's error counts in the form's checks until the path changes
    await submit(elem);
    expect(files.log).toHaveLength(1);

    files.dryRun = new DevFilesError('LAYOUT', 'Layout', [
      { path: 'src/app/x/overview.camera.json', message: 'no rule' },
    ]);
    const folder = getInput(elem, 'Folder');
    folder.value = 'src/app/x';
    folder.dispatchEvent(new window.Event('input', { bubbles: true }));
    dispatchKey(folder, 'keydown', 'Enter');
    expect(getError(elem, 'Id')).toBeNull();
    expect(folder.value).toBe('src/app/x/');
    await submit(elem);
    const newPath = 'src/app/x/overview.camera.json';
    expect(getError(elem, 'Folder')).toBe(`${newPath}: no rule`);
    // A change of the id clears the folder's too: the path is both
    typeId(elem, 'overview2');
    expect(getError(elem, 'Folder')).toBeNull();

    files.dryRun = { results: [] };
    files.write = new DevFilesError('CANCELLED', 'Cancelled');
    await submit(elem);
    expect(summary(elem)).toContain('Cancelled: nothing was written');
    expect(dialogs.closed).toEqual([]);
  });

  it('turns Create off without the dev files, and “Create and open” without an editor', async () => {
    files.status = { available: false, message: 'The dev file routes are off' };
    let elem = await open();
    expect(getButton(elem, 'Create').getAttribute('aria-disabled')).toBe('true');
    expect(summary(elem)).toContain('Can’t create: The dev file routes are off');
    root?.remove();
    dialogs.open.clear();

    files.status = { available: true };
    editor.mode = 'OFF';
    elem = await open();
    expect(getButton(elem, 'Create').getAttribute('aria-disabled')).toBeNull();
    expect(getButton(elem, 'Create and open').getAttribute('aria-disabled')).toBe('true');
  });

  it('keeps one dialog: the same type brought back, another asked about when typed in', async () => {
    let elem = await open();
    _openCreateDialog(CAMERA);
    // Not opened again: the open one keeps its values
    expect(dialogs.closed).toEqual([]);
    expect(document.activeElement).toBe(getInput(elem, 'Id'));

    typeId(elem, 'overview');
    _openCreateDialog(FOG);
    expect(dialogs.props.has('aekCreateDiscard')).toBe(true);
    expect(dialogs.props.get(CREATE_DIALOG_ID)!.title).toBe('Create camera');
    const question = (dialogs.props.get('aekCreateDiscard')!.content as () => CMPHandle)();
    getHUDRootCMP().add(question);
    getButton(question.elem, 'Discard').click();
    question.remove();
    expect(dialogs.closed).toEqual(['aekCreateDiscard', CREATE_DIALOG_ID]);
    expect(dialogs.props.get(CREATE_DIALOG_ID)!.title).toBe('Create fog');

    // Nothing typed: replaced without a question
    elem = await mountLatest();
    dialogs.props.delete('aekCreateDiscard');
    _openCreateDialog(CAMERA);
    expect(dialogs.props.has('aekCreateDiscard')).toBe(false);
    expect(dialogs.props.get(CREATE_DIALOG_ID)!.title).toBe('Create camera');
    expect(elem).toBeTruthy();
  });
});

// p843 D5
describe('a fixed folder, the code file opened and the reload’s scene (p844 D1, D2)', () => {
  it('shows the folder read only, named by the id typed; a preset’s folder doesn’t count', async () => {
    const elem = await open(FIXED, { folder: 'src/app/cameras/' });
    const folder = getField(elem, 'Folder');
    expect(folder.querySelector('input')).toBeNull();
    expect(folder.textContent).toContain('src/app/scenes/');
    typeId(elem, 'harbour');
    expect(folder.textContent).toContain('src/app/scenes/harbour/');
    expect(willCreate(elem)).toEqual([
      'src/app/scenes/harbour/harbour.camera.json',
      'src/app/scenes/harbour/harbour.ts',
    ]);
  });

  it('opens the code file, and leaves the new id for the reload after the gather’s own', async () => {
    const elem = await open(FIXED);
    typeId(elem, 'harbour');
    getButton(elem, 'Create and open').click();
    await flush();
    const event = {
      files: ['src/app/scenes/harbour/harbour.camera.json'],
      status: 'done',
      willReload: true,
    };
    // Closed by then: the gather comes after the commit's answer
    expect(dialogs.closed).toEqual([CREATE_DIALOG_ID]);
    for (const fn of files.gatherListeners) await fn(event);
    expect(files.opened).toEqual(['src/app/scenes/harbour/harbour.ts']);
    expect(files.log.filter((line) => line.startsWith('keep'))).toEqual(['keep harbour']);
    expect(files.gatherListeners).toHaveLength(0);
  });

  it('stops listening for its gather when the create fails', async () => {
    const elem = await open(FIXED);
    typeId(elem, 'harbour');
    files.dryRun = new DevFilesError('LAYOUT', 'Layout', []);
    await submit(elem);
    expect(dialogs.closed).toEqual([]);
    expect(files.gatherListeners).toHaveLength(0);
  });

  it('leaves no scene for a gather that won’t reload, or without the form’s reload scene', async () => {
    const elem = await open(FIXED);
    typeId(elem, 'harbour');
    await submit(elem);
    const path = 'src/app/scenes/harbour/harbour.camera.json';
    for (const fn of files.gatherListeners) await fn({ files: [path], status: 'done' } as never);
    const other = await open(CAMERA);
    typeId(other, 'overview');
    await submit(other);
    const otherPath = 'src/app/scenes/forest/overview.camera.json';
    const event = { files: [otherPath], status: 'done', willReload: true };
    for (const fn of files.gatherListeners) await fn(event);
    expect(files.log.filter((line) => line.startsWith('keep'))).toEqual([]);
  });
});

// p845 D6
describe('a scene entry form', () => {
  const TRIGGER: CreateSceneEntryFormDef = {
    kind: 'SCENE_ENTRY',
    type: 'trigger',
    label: 'Trigger',
    group: 'PHYSICS',
    fields: [
      { key: 'size', jsonPath: 'colliders.0.hx', kind: 'number', label: 'Half size', default: 1 },
    ],
    entryList: 'physicsBodies',
    toEntry: (values, ctx) => ({ id: ctx.id, colliders: [{ type: 'BOX', hx: values.size }] }),
  };
  const ENTRY = { id: 'gate', colliders: [{ type: 'BOX', hx: 1 }] };

  beforeEach(() => {
    scenes.forest.physicsBodies = [{ id: 'wall' }];
  });
  afterEach(() => {
    delete scenes.forest.physicsBodies;
  });

  it('has the id and its fields, no folder or “Add to scene”, and the scene JSON it changes', async () => {
    const elem = await open(TRIGGER);
    expect(dialogs.props.get(CREATE_DIALOG_ID)!.title).toBe('Create trigger');
    expect(getField(elem, 'Folder')).toBeUndefined();
    expect(elem.querySelector('.aekCheckbox')).toBeNull();
    expect(elem.querySelector('h3')!.textContent).toBe('Will change');
    expect(willCreate(elem)).toEqual(['An id first']);
    typeId(elem, 'wall');
    expect(willCreate(elem)).toEqual(['An id first']);
    // Checked before the server
    await submit(elem);
    expect(files.log).toEqual([]);
    expect(getError(elem, 'Id')).toBe('“wall” is taken by another of the scene’s physicsBodies');
    typeId(elem, 'gate');
    // (The form's summary still lists the submit's error, in a list of its own)
    expect(willCreate(elem)).toContain(`${SCENE_PATH} (an entry in physicsBodies)`);
  });

  it('appends the entry to the scene JSON as read, against its hash; a toast, closed', async () => {
    const results: unknown[] = [];
    const elem = await open(TRIGGER, undefined, (result) => results.push(result));
    typeId(elem, 'gate');
    await submit(elem);
    const writes = [
      {
        path: SCENE_PATH,
        json: { id: 'forest', cameras: ['mainCam'], __saveData: {}, physicsBodies: [ENTRY] },
        expectedHash: 'h1',
      },
    ];
    expect(files.log).toEqual([
      `read ${SCENE_PATH}`,
      `dryRun ${JSON.stringify(writes)}`,
      `write ${JSON.stringify(writes)}`,
    ]);
    expect(toasts).toEqual([
      { type: 'success', title: 'Created', message: 'gate in Forest’s physicsBodies' },
    ]);
    expect(results).toEqual([{ id: 'gate', paths: [SCENE_PATH] }]);
    expect(dialogs.closed).toEqual([CREATE_DIALOG_ID]);
  });

  it('opens the scene JSON for “Create and open”', async () => {
    const elem = await open(TRIGGER);
    typeId(elem, 'gate');
    getButton(elem, 'Create and open').click();
    await flush();
    expect(files.opened).toEqual([SCENE_PATH]);
  });

  it('shows a schema issue in the entry on its field, one elsewhere on the form', async () => {
    const elem = await open(TRIGGER);
    typeId(elem, 'gate');
    files.dryRun = new DevFilesError('INVALID_SCHEMA', 'Invalid', [
      {
        path: SCENE_PATH,
        issues: [
          { path: 'physicsBodies.0.colliders.0.hx', message: 'Too small' },
          { path: 'physicsBodies.0.id', message: 'Taken' },
          { path: 'cameras.0', message: 'Unknown camera' },
        ],
      },
    ]);
    await submit(elem);
    expect(getError(elem, 'Half size')).toBe('Too small');
    expect(getError(elem, 'Id')).toBe('Taken');
    expect(summary(elem)).toContain(`${SCENE_PATH}: cameras.0: Unknown camera`);
    expect(dialogs.closed).toEqual([]);
  });

  it('refuses a scene whose save entry replaces the list, keeping the dialog', async () => {
    files.sceneJson = {
      sha256: 'h1',
      json: { id: 'forest', __saveData: { forest: [{ physicsBodies: [] }] } },
    };
    const elem = await open(TRIGGER);
    typeId(elem, 'gate');
    await submit(elem);
    expect(summary(elem)).toContain('replaces its "physicsBodies"');
    expect(files.log).toEqual([`read ${SCENE_PATH}`]);
  });

  it('turns Create off for a scene without a JSON file', async () => {
    delete scenes.forest.__sourcePath;
    const elem = await open(TRIGGER);
    expect(getButton(elem, 'Create').getAttribute('aria-disabled')).toBe('true');
    expect(summary(elem)).toContain('the scene has no JSON file');
  });
});

describe('a records field', () => {
  const RECORDS: CreateFormDef = {
    ...CAMERA,
    fields: [
      {
        key: 'mode',
        kind: 'variant',
        label: 'Mode',
        options: [
          { value: 'LIST', label: 'List' },
          { value: 'NONE', label: 'None' },
        ],
        variants: {
          LIST: [
            {
              key: 'items',
              kind: 'records',
              label: 'Items',
              itemLabel: 'Item',
              min: 1,
              max: 2,
              itemFields: [
                { key: 'name', kind: 'text', label: 'Name', required: true },
                { key: 'size', kind: 'number', label: 'Size', default: 1 },
              ],
            },
          ],
        },
      },
    ],
    toFiles: (values, ctx) => [
      { path: `${ctx.folder}${ctx.id}.camera.json`, json: { items: values.items } },
    ],
  };
  const getGroup = (elem: HTMLElement, legend: string) =>
    [...elem.querySelectorAll<HTMLFieldSetElement>('fieldset.aekFieldset')].find(
      (group) => group.querySelector(':scope > legend')?.textContent === legend
    )!;
  const getItems = (elem: HTMLElement) =>
    [...elem.querySelectorAll('fieldset.aekFieldset > legend')]
      .map((legend) => legend.textContent)
      .filter((text) => text?.startsWith('Item '));
  const getRemove = (elem: HTMLElement, n: number) =>
    elem.querySelector<HTMLButtonElement>(`button[aria-label="Remove item ${n}"]`)!;
  const typeName = (elem: HTMLElement, nth: number, text: string) => {
    const input = getGroup(elem, `Item ${nth + 1}`).querySelector('input')!;
    input.value = text;
    input.dispatchEvent(new window.Event('input', { bubbles: true }));
    dispatchKey(input, 'keydown', 'Enter');
  };
  const getAdd = (elem: HTMLElement) =>
    [...elem.querySelectorAll<HTMLButtonElement>('button.aekButton')].find((button) =>
      button.textContent?.includes('Add item')
    )!;
  const isOff = (button: HTMLButtonElement) =>
    button.disabled || button.getAttribute('aria-disabled') === 'true';

  it('adds and removes items between its min and max, each a fieldset of its fields', async () => {
    const elem = await open(RECORDS);
    expect(getItems(elem)).toEqual(['Item 1']);
    expect(isOff(getRemove(elem, 1))).toBe(true);
    typeName(elem, 0, 'first');
    getAdd(elem).click();
    expect(getItems(elem)).toEqual(['Item 1', 'Item 2']);
    expect(isOff(getAdd(elem))).toBe(true);
    typeName(elem, 1, 'second');
    getRemove(elem, 1).click();
    expect(getItems(elem)).toEqual(['Item 1']);
    typeId(elem, 'listed');
    await submit(elem);
    expect(files.log[0]).toContain('"items":[{"name":"second","size":1}]');
  });

  it('hides with its variant, checks its items’ fields, and names the item of an issue', async () => {
    const elem = await open(RECORDS);
    const records = getGroup(elem, 'Items');
    getField(elem, 'Mode').querySelectorAll<HTMLInputElement>('input')[1].click();
    expect(records.hidden).toBe(true);
    getField(elem, 'Mode').querySelectorAll<HTMLInputElement>('input')[0].click();
    expect(records.hidden).toBe(false);

    typeId(elem, 'listed');
    await submit(elem);
    expect(files.log).toEqual([]);
    expect(summary(elem)).toContain('Name is required');

    typeName(elem, 0, 'first');
    files.dryRun = new DevFilesError('INVALID_SCHEMA', 'Invalid', [
      {
        path: 'src/app/scenes/forest/listed.camera.json',
        issues: [{ path: 'items.0.size', message: 'Too big' }],
      },
    ]);
    await submit(elem);
    expect(summary(elem)).toContain('Items: Item 1, size: Too big');
  });
});

describe('“Add to scene” (p842 D8)', () => {
  it('appends the new id to the scene JSON’s list, in the same commit against its hash', async () => {
    const elem = await open(SCENE_CAMERA);
    const box = getInput(elem, 'Add to scene Forest');
    expect(box.checked).toBe(true);
    typeId(elem, 'overview');
    expect(willCreate(elem)).toEqual([
      'src/app/scenes/forest/overview.camera.json',
      `${SCENE_PATH} (the id added to cameras)`,
    ]);
    await submit(elem);
    expect(files.log[0]).toBe(`read ${SCENE_PATH}`);
    const sent = JSON.parse(files.log[2].slice('write '.length)) as unknown[];
    expect(sent[1]).toEqual({
      path: SCENE_PATH,
      // The rest as it was read
      json: { id: 'forest', cameras: ['mainCam', 'overview'], __saveData: {} },
      expectedHash: 'h1',
    });
    expect(toasts[0].message).toBe('src/app/scenes/forest/overview.camera.json, added to Forest');
  });

  it('appends the form’s scene refs unless their lists have them (p843 D3)', async () => {
    const withRefs: CreateFormDef = {
      ...SCENE_CAMERA,
      sceneRefs: () => [
        { list: 'cameras', id: 'mainCam' },
        { list: 'geometries', id: 'rock' },
      ],
    };
    const elem = await open(withRefs);
    expect(getField(elem, 'Add to scene Forest')?.textContent).toContain(
      'and the assets it names to their lists'
    );
    typeId(elem, 'overview');
    expect(willCreate(elem)).toEqual([
      'src/app/scenes/forest/overview.camera.json',
      `${SCENE_PATH} (the id added to cameras; mainCam to cameras, rock to geometries unless listed)`,
    ]);
    await submit(elem);
    const sent = JSON.parse(files.log[2].slice('write '.length)) as unknown[];
    expect(sent[1]).toEqual({
      path: SCENE_PATH,
      json: {
        id: 'forest',
        cameras: ['mainCam', 'overview'],
        __saveData: {},
        geometries: ['rock'],
      },
      expectedHash: 'h1',
    });
  });

  it('writes the new file alone when it’s unchecked', async () => {
    const elem = await open(SCENE_CAMERA);
    typeId(elem, 'overview');
    getInput(elem, 'Add to scene Forest').click();
    expect(willCreate(elem)).toEqual(['src/app/scenes/forest/overview.camera.json']);
    await submit(elem);
    expect(files.log.filter((line) => line.startsWith('read'))).toEqual([]);
    expect(JSON.parse(files.log[1].slice('write '.length))).toHaveLength(1);
  });

  it('isn’t offered without the form’s list or the scene’s JSON', async () => {
    let elem = await open(CAMERA);
    expect(getField(elem, 'Add to scene Forest')).toBeUndefined();
    root?.remove();
    dialogs.open.clear();
    delete scenes.forest.__sourcePath;
    elem = await open(SCENE_CAMERA);
    expect(getField(elem, 'Add to scene Forest')).toBeUndefined();
    // The scene has no folder either: the form's own
    expect(getInput(elem, 'Folder').value).toBe('src/app/cameras/');
  });

  // p846 D4
  it('appends a scene entry form’s entry, at the debug camera’s target, its id free in the list', async () => {
    const PLACED: CreateFormDef = {
      ...CAMERA,
      type: 'placed',
      sceneEntry: (_values, ctx) => ({
        list: 'characters',
        entry: { id: ctx.id, character: ctx.id, position: ctx.viewTarget ?? { x: 0, y: 0, z: 0 } },
      }),
    };
    scenes.forest.characters = [{ id: 'runner' }];
    viewTarget.value = { x: 1, y: 2, z: 3 };
    try {
      const elem = await open(PLACED);
      expect(getField(elem, 'Add to scene Forest')?.textContent).toContain(
        `Appends an entry naming it to ${SCENE_PATH}`
      );
      typeId(elem, 'runner');
      expect(willCreate(elem)).toEqual([
        '“runner” is taken in the scene’s characters: another id, or no Add to scene',
      ]);
      typeId(elem, 'walker');
      expect(willCreate(elem)).toEqual([
        'src/app/scenes/forest/walker.camera.json',
        `${SCENE_PATH} (an entry in characters)`,
      ]);
      await submit(elem);
      const sent = JSON.parse(files.log[2].slice('write '.length)) as unknown[];
      expect(sent[1]).toEqual({
        path: SCENE_PATH,
        json: {
          id: 'forest',
          cameras: ['mainCam'],
          __saveData: {},
          characters: [{ id: 'walker', character: 'walker', position: { x: 1, y: 2, z: 3 } }],
        },
        expectedHash: 'h1',
      });
    } finally {
      delete scenes.forest.characters;
      viewTarget.value = null;
    }
  });

  it('keeps the dialog open when the scene JSON changed or went', async () => {
    const elem = await open(SCENE_CAMERA);
    typeId(elem, 'overview');
    files.dryRun = new DevFilesError('CONFLICT', 'Conflict', [
      { path: SCENE_PATH, currentHash: 'h2' },
    ]);
    await submit(elem);
    expect(summary(elem)).toContain(`${SCENE_PATH} changed since it was read: create again`);
    expect(getError(elem, 'Id')).toBeNull();

    files.dryRun = { results: [] };
    files.sceneJson = null;
    getInput(elem, 'FOV').value = '40';
    await submit(elem);
    expect(summary(elem)).toContain(`Not created: the scene JSON ${SCENE_PATH} is gone`);
    expect(dialogs.closed).toEqual([]);
  });
});
