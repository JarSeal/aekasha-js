import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { countListeners, stubKitDomAsync } from '../../ui/testing/KitDom';

// The Create dialog is `_dbg__CreateDialog.test.ts`'
const create = vi.hoisted(() => ({ open: vi.fn(), addToScene: vi.fn() }));
vi.mock(import('../CreateForms'), async (importOriginal) => ({
  ...(await importOriginal()),
  openCreateDialog: create.open,
  openAddToSceneDialog: create.addToScene,
}));

import { createHudRoot, getHUDRootCMP } from '../../ui/core/HUD';
import type { CMPHandle } from '../../ui/core/CMPTypes';
import { registerBuiltInIcons } from '../../ui/core/icons/SvgIcon';
import { registerCreateForm, type CreateFormDef, type CreateFormGroup } from '../CreateForms';
import { createTabCreateButton, getCreateMenuItems, getPlusMenuItems } from './_dbg__CreateMenu';

const createForm = (
  type: string,
  label: string,
  group: CreateFormGroup,
  tabIds?: string[]
): CreateFormDef => ({
  type,
  label,
  group,
  ...(tabIds ? { tabIds } : {}),
  idSpace: type,
  suffix: `.${type}.json`,
  fields: [],
  defaultFolder: () => 'src/app/',
  toFiles: () => [],
});

const getMenu = () => getHUDRootCMP().elem.querySelector<HTMLElement>('.aekMenu');
const getItemLabels = () =>
  [...(getMenu()?.querySelectorAll('.aekMenu__label') ?? [])].map((label) => label.textContent);
const click = (elem: HTMLElement) =>
  elem.dispatchEvent(new window.Event('click', { bubbles: true }));

beforeAll(async () => {
  await stubKitDomAsync();
  document.body.innerHTML = '<div id="hudSlot"></div>';
  createHudRoot({ slot: document.getElementById('hudSlot') as HTMLElement });
  registerBuiltInIcons();
});

const removers: (() => void)[] = [];
const buttons: CMPHandle[] = [];
afterEach(() => {
  for (const remove of removers.splice(0)) remove();
  for (const button of buttons.splice(0)) button.remove();
  create.open.mockClear();
  create.addToScene.mockClear();
});

/** A tab's Create button, in the HUD root */
const mountButton = (tabId: string) => {
  const button = createTabCreateButton(tabId);
  if (button) {
    getHUDRootCMP().add(button);
    buttons.push(button);
  }
  return button;
};

describe('the Plus menu’s items (p842 D9)', () => {
  it('are a group per form group in a fixed order, the forms by label, none for an empty group', () => {
    const groups = getCreateMenuItems([
      createForm('light', 'Light', 'RENDERING'),
      createForm('door', 'Door', 'APP'),
      createForm('camera', 'Camera', 'RENDERING'),
      createForm('font', 'Font', 'TEXT'),
      createForm('rig', 'Rig', 'ANIMATION'),
      createForm('character', 'Character', 'PHYSICS'),
    ]);
    expect(groups.map((g) => [g.label, g.items.map((item) => item.label)])).toEqual([
      ['Rendering', ['Camera…', 'Light…']],
      ['Text', ['Font…']],
      ['Physics', ['Character…']],
      ['Animation', ['Rig…']],
      ['App', ['Door…']],
    ]);
  });

  it('end with “Add to scene…”, every list of the current scene (p844 D3)', () => {
    removers.push(registerCreateForm(createForm('camera', 'Camera', 'SCENE')));
    const items = getPlusMenuItems();
    expect(items.map((item) => ('label' in item ? item.label : item.type))).toEqual([
      'Scene',
      'separator',
      'Add to scene…',
    ]);
    (items[2] as { onSelect: () => void }).onSelect();
    expect(create.addToScene).toHaveBeenCalledWith();
  });
});

describe('a tab’s Create button (p842 D9)', () => {
  it('is none for a tab no form names', () => {
    removers.push(registerCreateForm(createForm('camera', 'Camera', 'RENDERING', ['cameras'])));
    expect(createTabCreateButton('lights')).toBeNull();
  });

  it('opens the dialog of the one form naming the tab, its type in no scene list', () => {
    removers.push(
      registerCreateForm(createForm('door', 'Door', 'APP', ['doors'])),
      registerCreateForm(createForm('light', 'Light', 'RENDERING', ['lights']))
    );
    const wrapper = mountButton('doors') as CMPHandle;
    const button = wrapper.elem.querySelector('button') as HTMLElement;
    expect(button.textContent?.trim()).toBe('Create');
    expect(button.getAttribute('data-variant')).toBe('ghost');
    expect(button.getAttribute('data-size')).toBe('sm');
    expect(button.hasAttribute('aria-haspopup')).toBe(false);
    click(button);
    expect(create.open).toHaveBeenCalledWith('door');
  });

  it('ends its menu with “Add existing to scene…”, the lists of its forms’ types (p844 D3)', () => {
    removers.push(
      registerCreateForm(createForm('camera', 'Camera', 'SCENE', ['cameras'])),
      registerCreateForm({ ...createForm('texture', 'Texture', 'APP', ['cameras']) })
    );
    const wrapper = mountButton('cameras') as CMPHandle;
    const button = wrapper.elem.querySelector('button') as HTMLElement;
    expect(button.getAttribute('aria-haspopup')).toBe('menu');
    click(button);
    expect(getItemLabels()).toEqual(['Camera…', 'Texture…', 'Add existing to scene…']);
    const items = [...(getMenu()?.querySelectorAll<HTMLElement>('.aekMenu__item') ?? [])];
    click(items[2]);
    expect(create.addToScene).toHaveBeenCalledWith({ lists: ['cameras', 'textures'] });
  });

  it('is a menu of the forms naming the tab, by label, removed with it', () => {
    removers.push(
      registerCreateForm(createForm('skyBox', 'Sky box', 'WORLD', ['skyBox'])),
      registerCreateForm(createForm('fog', 'Fog', 'WORLD', ['fog', 'skyBox'])),
      registerCreateForm(createForm('camera', 'Camera', 'RENDERING'))
    );
    const wrapper = mountButton('skyBox') as CMPHandle;
    const button = wrapper.elem.querySelector('button') as HTMLElement;
    expect(button.getAttribute('aria-haspopup')).toBe('menu');
    click(button);
    expect(getMenu()?.getAttribute('aria-label')).toBe('Create');
    expect(getItemLabels()).toEqual(['Fog…', 'Sky box…', 'Add existing to scene…']);
    const fog = getMenu()?.querySelector<HTMLElement>('.aekMenu__item') as HTMLElement;
    click(fog);
    expect(getMenu()).toBeNull();
    expect(create.open).toHaveBeenCalledWith('fog');

    // The menu's listeners on the button go with it
    expect(countListeners(button, 'click')).toBeGreaterThan(0);
    buttons.splice(buttons.indexOf(wrapper), 1);
    wrapper.remove();
    expect(countListeners(button, 'click')).toBe(0);
  });
});
