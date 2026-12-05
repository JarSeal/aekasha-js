// A create form's fields as the UI kit's (p842 D2): each descriptor's kit field on the dialog's
// values, a variant's choice's fields after it (hidden while another is chosen), a `records`
// field's items (p843 D5) each a fieldset of its own fields, and the handles by descriptor, for
// the dry run's issues.
import type { CMPHandle } from '../../ui/core/CMPTypes';
import { createButton, type Button } from '../../ui/components/Button';
import { getSvgIcon } from '../../ui/core/icons/SvgIcon';
import {
  addScheduledRefresh,
  type BindingScheduler,
} from '../../ui/forms/binding/BindingScheduler';
import { createCheckbox } from '../../ui/forms/Checkbox';
import { createColorField } from '../../ui/forms/color/ColorField';
import { createComboboxField } from '../../ui/forms/combobox/ComboboxField';
import {
  adoptFormScheduler,
  setSchedulerAdopter,
  type Field,
  type FormChild,
} from '../../ui/forms/Field';
import { createFieldset } from '../../ui/forms/Fieldset';
import { createNumberField } from '../../ui/forms/NumberField';
import { createSegmentedControl } from '../../ui/forms/RadioGroup';
import { createSelectField } from '../../ui/forms/SelectField';
import { createTextField } from '../../ui/forms/TextField';
import { createVectorField } from '../../ui/forms/VectorField';
import type { CreateField, CreateValues } from '../CreateForms';
import { getFieldOptions, getRecordInitialValues, isCreateFieldShown } from './_dbg__CreateFiles';
import { getCreateFileOptions } from './_dbg__CreateFolders';
import { createIdPicker } from './_dbg__IdPicker';
import styles from './CreateDialog.module.scss';

/** A variant with more choices than this is a select, else a segmented control */
const MAX_SEGMENTS = 4;

/** What {@link buildCreateFields} builds the fields from. */
export type CreateFieldsOpts = {
  /** The dialog's values: each field is bound to its key */
  values: CreateValues;
  /** The dialog's folder now (a `file` field lists it) */
  getFolder: () => string;
  /** After every write of a field: the dialog refreshes what depends on the values */
  onChange: (field: CreateField) => void;
};

/** What the dialog uses of a field's handle, whatever its value: its errors and focus */
export type CreateFieldHandle = Pick<Field<unknown>, 'cmp' | 'setError' | 'focus'>;

/** The variants a field is under, outermost first */
type Parents = readonly { field: CreateField; choice: string }[];

/** A field's shell props: the binding, its label, help, checks and when it shows */
const getShellProps = (field: CreateField, parents: Parents, opts: CreateFieldsOpts) => {
  const { values } = opts;
  const { validate } = field;
  return {
    label: field.label,
    target: values,
    key: field.key,
    ...(field.hint ? { hint: field.hint } : {}),
    ...(field.required ? { required: true } : {}),
    ...(validate ? { validate: (value: unknown) => validate(value, values) } : {}),
    hidden: () => !isCreateFieldShown(field, values, parents),
    onChange: () => opts.onChange(field),
  };
};

/** An id picker's own props: its types, and whether it offers the source-only textures */
const getPickerProps = (field: CreateField) => ({
  type: field.ref ?? [],
  ...(field.includeSourceOnly ? { includeSourceOnly: true } : {}),
});

// p843 D5
/**
 * A `records` field: a fieldset of its items, each a fieldset of its `itemFields` bound to the
 * item with a Remove button (off at `min`), then an Add button (off at `max`). An add or a removal
 * builds the items again (their values are the items'), and the fields made after the form joins
 * the dialog's scheduler, whose refreshes also hide the list with its variant. Its schema issues
 * are the form's summary's (`getRecordIssueText`), not the list's.
 */
const buildRecords = (
  field: CreateField,
  parents: Parents,
  opts: CreateFieldsOpts
): CreateFieldHandle => {
  const itemLabel = field.itemLabel ?? field.label;
  const min = field.min ?? 0;
  const max = field.max ?? Infinity;
  const getItems = () => {
    const items = opts.values[field.key];
    if (Array.isArray(items)) return items as CreateValues[];
    const fresh: CreateValues[] = [];
    opts.values[field.key] = fresh;
    return fresh;
  };
  const group = createFieldset({
    legend: field.label,
    class: styles.records,
    ...(field.hint ? { hint: field.hint } : {}),
  });
  const list = group.content.add({ class: styles.recordsList });
  let scheduler: BindingScheduler | null = null;
  let itemCmps: CMPHandle[] = [];
  let firstControls: (CreateFieldHandle | null)[] = [];
  let removeButtons: Button[] = [];

  const addButton = createButton({
    label: `Add ${itemLabel.toLowerCase()}`,
    icon: getSvgIcon('plus'),
    size: 'sm',
    focusableWhenDisabled: true,
    onClick: () => {
      getItems().push(getRecordInitialValues(field));
      drawItems();
      opts.onChange(field);
      firstControls[firstControls.length - 1]?.focus();
    },
  });

  const removeItem = (index: number) => {
    getItems().splice(index, 1);
    drawItems();
    opts.onChange(field);
    (removeButtons[Math.min(index, removeButtons.length - 1)] ?? addButton).cmp.elem.focus();
  };

  const buildItem = (item: CreateValues, index: number) => {
    const handles = (field.itemFields ?? []).map((itemField) =>
      buildField(itemField, [], { ...opts, values: item, onChange: () => opts.onChange(field) })
    );
    const remove = createButton({
      label: `Remove ${itemLabel.toLowerCase()} ${index + 1}`,
      icon: getSvgIcon('x'),
      iconOnly: true,
      size: 'sm',
      variant: 'ghost',
      focusableWhenDisabled: true,
      class: styles.recordRemove,
      onClick: () => removeItem(index),
    });
    remove.setDisabled(getItems().length <= min);
    removeButtons.push(remove);
    firstControls.push(handles[0] ?? null);
    const fieldset = createFieldset({
      legend: `${itemLabel} ${index + 1}`,
      class: styles.recordItem,
      children: [...handles, remove],
    });
    return fieldset.cmp;
  };

  const drawItems = () => {
    for (const cmp of itemCmps) cmp.remove();
    removeButtons = [];
    firstControls = [];
    itemCmps = getItems().map((item, index) => {
      const cmp = list.add(buildItem(item, index));
      // A field made after the form joined it: the dialog's scheduler, as the first ones did
      if (scheduler) adoptFormScheduler(cmp.elem, scheduler);
      return cmp;
    });
    addButton.setDisabled(getItems().length >= max);
  };

  drawItems();
  group.content.add(addButton.cmp);
  const syncHidden = () => {
    group.cmp.elem.toggleAttribute('hidden', !isCreateFieldShown(field, opts.values, parents));
  };
  syncHidden();
  setSchedulerAdopter(group.cmp.elem, (adopted) => {
    scheduler = adopted;
    addScheduledRefresh(adopted, syncHidden, { isShown: () => true });
  });
  return {
    cmp: group.cmp,
    // Its issues are the form's summary's: an item's field can't be told apart by its descriptor
    setError: () => {},
    focus: () => {
      const first = firstControls[0];
      if (first) first.focus();
      else addButton.cmp.elem.focus();
    },
  };
};

/** The kit field of one descriptor (a variant's choice control) */
const buildField = (
  field: CreateField,
  parents: Parents,
  opts: CreateFieldsOpts
): CreateFieldHandle => {
  if (field.kind === 'records') return buildRecords(field, parents, opts);
  const shell = getShellProps(field, parents, opts);
  // A getter's options are read again on every open of the list
  const options =
    typeof field.options === 'function' ? () => getFieldOptions(field) : getFieldOptions(field);
  switch (field.kind) {
    case 'number':
      return createNumberField({
        ...shell,
        ...(field.min !== undefined ? { min: field.min } : {}),
        ...(field.max !== undefined ? { max: field.max } : {}),
        ...(field.step !== undefined ? { step: field.step } : {}),
      });
    case 'select':
      return field.allowCustom
        ? createComboboxField({ ...shell, options, allowCustom: true })
        : createSelectField<string>({ ...shell, options });
    case 'multiSelect':
      return createComboboxField({ ...shell, options, multiple: true });
    case 'variant': {
      const choices = getFieldOptions(field);
      return choices.length > MAX_SEGMENTS
        ? createSelectField<string>({ ...shell, options: choices })
        : createSegmentedControl<string>({ ...shell, options: choices });
    }
    case 'toggle':
      return createCheckbox(shell);
    case 'vector3':
      return createVectorField({ ...shell });
    case 'color':
      return createColorField({ ...shell });
    case 'ref':
      return createIdPicker({ ...shell, ...getPickerProps(field) });
    case 'refList':
      return createIdPicker({ ...shell, ...getPickerProps(field), multiple: true });
    case 'file':
      return createComboboxField({
        ...shell,
        options: () => getCreateFileOptions(opts.getFolder(), field.extensions),
        allowCustom: true,
        placeholder: field.extensions?.join(', '),
      });
    default:
      return createTextField({
        ...shell,
        ...(field.multiline ? { multiline: true, rows: 4 } : {}),
      });
  }
};

/**
 * Builds a form's fields on the dialog's values, in order: each descriptor's kit field, a
 * variant's choices' fields right after it (each shown while its choice is), with the handles by
 * descriptor.
 */
export const buildCreateFields = (
  fields: readonly CreateField[],
  opts: CreateFieldsOpts
): { children: FormChild[]; handles: Map<CreateField, CreateFieldHandle> } => {
  const children: FormChild[] = [];
  const handles = new Map<CreateField, CreateFieldHandle>();
  const add = (list: readonly CreateField[], parents: Parents) => {
    for (const field of list) {
      const handle = buildField(field, parents, opts);
      children.push(handle);
      handles.set(field, handle);
      for (const [choice, choiceFields] of Object.entries(field.variants ?? {})) {
        add(choiceFields, [...parents, { field, choice }]);
      }
    }
  };
  add(fields, []);
  return { children, handles };
};
