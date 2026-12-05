// A create form's fields as the UI kit's (p842 D2): each descriptor's kit field on the dialog's
// values, a variant's choice's fields after it (hidden while another is chosen), and the handles
// by descriptor, for the dry run's issues.
import { createCheckbox } from '../../ui/forms/Checkbox';
import { createColorField } from '../../ui/forms/color/ColorField';
import { createComboboxField } from '../../ui/forms/combobox/ComboboxField';
import type { Field, FormChild } from '../../ui/forms/Field';
import { createNumberField } from '../../ui/forms/NumberField';
import { createSegmentedControl } from '../../ui/forms/RadioGroup';
import { createSelectField } from '../../ui/forms/SelectField';
import { createTextField } from '../../ui/forms/TextField';
import { createVectorField } from '../../ui/forms/VectorField';
import type { CreateField, CreateValues } from '../CreateForms';
import { getFieldOptions, isCreateFieldShown } from './_dbg__CreateFiles';
import { getCreateFileOptions } from './_dbg__CreateFolders';
import { createIdPicker } from './_dbg__IdPicker';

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

/** The kit field of one descriptor (a variant's choice control) */
const buildField = (
  field: CreateField,
  parents: Parents,
  opts: CreateFieldsOpts
): CreateFieldHandle => {
  const shell = getShellProps(field, parents, opts);
  const options = getFieldOptions(field);
  switch (field.kind) {
    case 'number':
      return createNumberField({
        ...shell,
        ...(field.min !== undefined ? { min: field.min } : {}),
        ...(field.max !== undefined ? { max: field.max } : {}),
        ...(field.step !== undefined ? { step: field.step } : {}),
      });
    case 'select':
      return createSelectField<string>({ ...shell, options });
    case 'multiSelect':
      return createComboboxField({ ...shell, options, multiple: true });
    case 'variant':
      return options.length > MAX_SEGMENTS
        ? createSelectField<string>({ ...shell, options })
        : createSegmentedControl<string>({ ...shell, options });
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
      return createTextField(shell);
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
