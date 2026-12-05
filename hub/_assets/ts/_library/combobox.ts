/**
 * The component library's combobox field (the Hub's `features/ui-kit/forms/` fields guide; out of
 * `fields.ts` for its size): ids in groups with previews, a custom id the list doesn't know, a
 * multiple field's reorderable rows, an error and a disabled field.
 */
import { createComboboxField } from 'aekasha/ui';
import type { ComboboxOption } from 'aekasha/ui';
import { ID_PREFIX, addGroup, addKitRoot } from './page';
import type { Demo } from './page';

const COMBOBOX_ID = (name: string) => `${ID_PREFIX}Combobox${name}`;

/** A texture's id, name, folder and swatch colours: what a dev index row would give */
const TEXTURES: [id: string, name: string, folder: string, colors: [string, string]][] = [
  ['galleryGround', 'Gallery ground', 'src/app/scenes/terrainGallery/', ['#8a7a5c', '#6d5f45']],
  ['galleryWall', 'Gallery wall', 'src/app/scenes/terrainGallery/', ['#9aa0a6', '#7b8187']],
  ['crateWood', 'Crate wood', 'src/app/textures/', ['#a0703c', '#7d552b']],
  ['metalPlate', 'Metal plate', 'src/app/textures/', ['#8f979e', '#6b7379']],
  ['skyGradient', 'Sky gradient', 'src/app/textures/', ['#7fb3e0', '#c9e2f5']],
  ['sand01', 'Sand', 'src/toolkit/textures/sand01/', ['#d8c08a', '#bfa56f']],
  ['grass02', 'Grass', 'src/toolkit/textures/grass02/', ['#5f8f3a', '#46702a']],
  ['gravel01', 'Gravel', 'src/toolkit/textures/gravel01/', ['#8c8580', '#6a645f']],
  ['rock03', 'Rock', 'src/toolkit/textures/rock03/', ['#77736d', '#5a5652']],
  ['mud02', 'Mud', 'src/toolkit/textures/mud02/', ['#6b5440', '#503e2f']],
  ['moss01', 'Moss', 'src/toolkit/textures/moss01/', ['#4f6b2c', '#3a5120']],
  ['snow01', 'Snow', 'src/toolkit/textures/snow01/', ['#eef2f6', '#d3dbe3']],
];

const GROUP_BY_ROOT: [prefix: string, group: string][] = [
  ['src/app/scenes/', 'This scene'],
  ['src/app/', 'App'],
  ['src/toolkit/', 'Toolkit'],
];

/** A checkered swatch as the preview: an SVG, drawn at once (no image to load) */
const makeSwatch = (colors: [string, string]) => {
  const span = document.createElement('span');
  span.innerHTML = `<svg viewBox="0 0 4 4" width="32" height="32" aria-hidden="true"><rect width="4" height="4" fill="${colors[0]}"/><path d="M0 0h2v2H0zM2 2h2v2H2z" fill="${colors[1]}"/></svg>`;
  return span.firstElementChild as HTMLElement;
};

/** The options as the debugger's id picker makes them: the name, `id · path`, the folders as
 * keywords */
const TEXTURE_OPTIONS: ComboboxOption[] = TEXTURES.map(([id, name, folder, colors]) => ({
  value: id,
  label: name,
  description: `${id} · ${folder}`,
  group: GROUP_BY_ROOT.find(([prefix]) => folder.startsWith(prefix))?.[1],
  keywords: [id, ...folder.split('/').filter(Boolean)],
  preview: () => Promise.resolve(makeSwatch(colors)),
}));

const LAYER_OPTIONS: ComboboxOption[] = TEXTURES.filter(([, , folder]) =>
  folder.startsWith('src/toolkit/')
).map(([id, name]) => ({ value: id, label: name }));

/** In the page: combobox fields bound to one object, each write in the box's status line */
const initComboboxDemo: Demo = (box) => {
  const root = addKitRoot(box);
  const status = document.createElement('p');
  status.id = COMBOBOX_ID('Status');
  status.className = 'hubDemoLine';
  status.setAttribute('role', 'status');
  const material = {
    texture: 'grass02',
    normalMap: 'rockDetail',
    layers: ['sand01', 'grass02', 'rock03'],
    fallback: '',
  };
  const report = (label: string) => (value: string | string[]) => {
    status.textContent = `${label}: ${Array.isArray(value) ? value.join(', ') : value || '(none)'}`;
  };
  const row = (label: string, ...elems: HTMLElement[]) => {
    const group = addGroup(root, label);
    group.classList.add('hubDemoFields');
    group.append(...elems);
  };

  row(
    'Ids in groups, with previews: type a name, an id or a folder',
    createComboboxField({
      id: COMBOBOX_ID('Texture'),
      label: 'Texture',
      target: material,
      key: 'texture',
      options: TEXTURE_OPTIONS,
      placeholder: 'Type to find a texture',
      onChange: report('Texture'),
    }).cmp.elem
  );
  row(
    'allowCustom: an id the list doesn’t know yet is kept, marked',
    createComboboxField({
      id: COMBOBOX_ID('NormalMap'),
      label: 'Normal map',
      target: material,
      key: 'normalMap',
      options: TEXTURE_OPTIONS,
      allowCustom: true,
      hint: 'A texture id, or one you’ll create',
      onChange: report('Normal map'),
    }).cmp.elem
  );
  row(
    'multiple: picked rows to move and remove',
    createComboboxField({
      id: COMBOBOX_ID('Layers'),
      label: 'Layers',
      target: material,
      key: 'layers',
      multiple: true,
      options: LAYER_OPTIONS,
      placeholder: 'Add a layer',
      onChange: report('Layers'),
    }).cmp.elem
  );
  const invalid = createComboboxField({
    id: COMBOBOX_ID('Fallback'),
    label: 'Fallback',
    target: material,
    key: 'fallback',
    options: TEXTURE_OPTIONS,
    required: true,
  });
  invalid.setError('Fallback is required');
  row(
    'An error, and disabled',
    invalid.cmp.elem,
    createComboboxField({
      id: COMBOBOX_ID('Locked'),
      label: 'Locked',
      value: 'snow01',
      options: TEXTURE_OPTIONS,
      disabled: true,
    }).cmp.elem
  );
  root.append(status);
};

/** The combobox's demos by box key */
export const COMBOBOX_DEMOS: Record<string, Demo> = {
  combobox: initComboboxDemo,
};
