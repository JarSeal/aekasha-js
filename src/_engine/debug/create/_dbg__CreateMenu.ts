// The create forms' menus (p842 D9): the Plus tool's menu, a group per form group in a fixed order
// with the types by label, and a drawer tab's Create button for the forms that name the tab. Each
// item opens its Create dialog. Read from the registry on every open (the Plus menu) or tab mount
// (the button), so a form registered later shows. Both end with "Add to scene" (p844 D3): the
// Plus menu's every list, a tab's its forms' types' lists.
import { createButton } from '../../ui/components/Button';
import { CMP } from '../../ui/core/CMP';
import type { CMPHandle } from '../../ui/core/CMPTypes';
import { getSvgIcon } from '../../ui/core/icons/SvgIcon';
import {
  createMenu,
  type MenuActionItem,
  type MenuGroup,
  type MenuItem,
} from '../../ui/overlays/Menu';
import {
  _getCreateForms,
  openAddToSceneDialog,
  openCreateDialog,
  type CreateFormDef,
  type CreateFormGroup,
} from '../CreateForms';
import { getFormSceneLists } from './_dbg__AddToScene';

/** The Plus menu's groups, in this order, with their headings */
const CREATE_FORM_GROUPS: readonly { group: CreateFormGroup; label: string }[] = [
  { group: 'SCENE', label: 'Scene' },
  { group: 'RENDERING', label: 'Rendering' },
  { group: 'TEXTURES_AND_MATERIALS', label: 'Textures and materials' },
  { group: 'GEOMETRY_AND_MESHES', label: 'Geometry and meshes' },
  { group: 'TEXT', label: 'Text' },
  { group: 'WORLD', label: 'World' },
  { group: 'PHYSICS', label: 'Physics' },
  { group: 'ANIMATION', label: 'Animation' },
  { group: 'APP', label: 'App' },
];

/** The tooltip of a Create tool or button while no form is registered */
export const NO_CREATE_FORMS_TEXT = 'No create forms are registered';

const byLabel = (a: CreateFormDef, b: CreateFormDef) => a.label.localeCompare(b.label);

/** A form's item: its label with an ellipsis (it opens a dialog), its icon */
const toMenuItem = (def: CreateFormDef): MenuActionItem => ({
  label: `${def.label}…`,
  ...(def.icon ? { icon: getSvgIcon(def.icon) } : {}),
  onSelect: () => openCreateDialog(def.type),
});

/**
 * The create forms' menu items: a group per {@link CreateFormGroup} that has forms, in the groups'
 * order, its forms by label. The Plus tool's.
 * @param forms the forms to list (default: every registered one)
 */
export const getCreateMenuItems = (forms = _getCreateForms()): MenuGroup[] =>
  CREATE_FORM_GROUPS.flatMap(({ group, label }) => {
    const items = forms
      .filter((def) => def.group === group)
      .sort(byLabel)
      .map(toMenuItem);
    return items.length ? [{ type: 'group' as const, label, items }] : [];
  });

// p844 D3
/**
 * The Plus tool's menu: the create forms' groups (`getCreateMenuItems`), then "Add to scene…",
 * which opens the "Add to scene" dialog on the current scene's every list.
 */
export const getPlusMenuItems = (): MenuItem[] => [
  ...getCreateMenuItems(),
  { type: 'separator' },
  {
    label: 'Add to scene…',
    icon: getSvgIcon('easel'),
    onSelect: () => openAddToSceneDialog(),
  },
];

/** The forms whose `tabIds` name a tab, by label */
const getTabCreateForms = (tabId: string) =>
  _getCreateForms()
    .filter((def) => def.tabIds?.includes(tabId))
    .sort(byLabel);

/**
 * A drawer tab's Create button, for its heading row after the tab's own header buttons: a kit ghost
 * `sm` button with the `plus` icon and the text "Create". With one form naming the tab and no scene
 * list for its type it opens that form's dialog; else it's a menu button (the menu removed with
 * it) of the forms by label, then "Add existing to scene…" (the "Add to scene" dialog on the lists
 * of the forms' types). The tab host's, at each mount.
 * @param tabId the tab's id, which the forms' `tabIds` name
 * @returns the button (in a wrapper that removes its menu), or null when no form names the tab
 */
export const createTabCreateButton = (tabId: string): CMPHandle | null => {
  const forms = getTabCreateForms(tabId);
  if (!forms.length) return null;
  const lists = getFormSceneLists(forms);
  const single = forms.length === 1 && !lists.length ? forms[0] : null;
  const items = (): MenuItem[] => [
    ...forms.map(toMenuItem),
    ...(lists.length
      ? [
          { type: 'separator' as const },
          {
            label: 'Add existing to scene…',
            onSelect: () => openAddToSceneDialog({ lists }),
          },
        ]
      : []),
  ];
  const button = createButton({
    label: 'Create',
    icon: getSvgIcon('plus'),
    variant: 'ghost',
    size: 'sm',
    class: 'debuggerTabCreateButton',
    // A menu button's menu names its types
    ...(single
      ? { tooltip: `New ${single.label}…`, onClick: () => openCreateDialog(single.type) }
      : {}),
  });
  const menu = single ? null : createMenu({ anchor: button.cmp.elem, label: 'Create', items });
  const wrapper = CMP({ tag: 'span', onRemoveCmp: () => menu?.cmp.remove() });
  wrapper.add(button.cmp);
  return wrapper;
};
