// The create forms' menu items (p842 D9): the Plus tool's menu, a group per form group in a fixed
// order with the types by label, each opening its Create dialog. Read from the registry on every
// open, so a form registered later shows.
import { getSvgIcon } from '../../ui/core/icons/SvgIcon';
import type { MenuActionItem, MenuGroup } from '../../ui/overlays/Menu';
import {
  _getCreateForms,
  openCreateDialog,
  type CreateFormDef,
  type CreateFormGroup,
} from '../CreateForms';

/** The Plus menu's groups, in this order, with their headings */
const CREATE_FORM_GROUPS: readonly { group: CreateFormGroup; label: string }[] = [
  { group: 'SCENE', label: 'Scene' },
  { group: 'RENDERING', label: 'Rendering' },
  { group: 'TEXTURES_AND_MATERIALS', label: 'Textures and materials' },
  { group: 'GEOMETRY_AND_MESHES', label: 'Geometry and meshes' },
  { group: 'TEXT', label: 'Text' },
  { group: 'WORLD', label: 'World' },
  { group: 'PHYSICS', label: 'Physics' },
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
