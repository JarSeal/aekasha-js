// The merge material palette's create form (p843 D2): its member materials in palette order (2 to
// 256, each once), and the map slots it builds an array for, one layer size for all. A slot's
// `missing`, the ORM's `from` and the encoder's settings are edited in the JSON. Pure (types and
// the schema's constants): the forms' test (`devTools/gather/createForms.test.ts`) runs it against
// the merge material schema. `_dbg__Merging.ts` registers it with the Merging and Assets tabs' ids.
import type { CreateField, CreateFormDef } from '../../../debug/CreateForms';
import {
  MAX_MERGE_MATERIAL_ENTRIES,
  MERGE_MATERIAL_SLOTS,
  type MergeMaterialSlot,
} from '../MergeMaterialSchema';

/** The palette form's values: its members, the layer size and a toggle per slot */
type MergeMaterialCreateValues = {
  materials: string[];
  size: number;
} & Record<MergeMaterialSlot, boolean>;

const SLOT_LABELS: Record<MergeMaterialSlot, { label: string; hint: string; isOn: boolean }> = {
  map: { label: 'Albedo array', hint: 'The members’ map (sRGB)', isOn: true },
  normalMap: { label: 'Normal map array', hint: 'The members’ normalMap', isOn: true },
  orm: {
    label: 'ORM array',
    hint: 'The members’ aoMap, roughnessMap and metalnessMap packed (r, g, b)',
    isOn: true,
  },
  emissiveMap: { label: 'Emissive array', hint: 'The members’ emissiveMap (sRGB)', isOn: false },
};

/** Why a palette's member list can't be written, or null */
const validateMembers = (value: unknown) => {
  const ids = Array.isArray(value) ? (value as string[]) : [];
  if (ids.length < 2) return 'A palette has at least two materials';
  if (ids.length > MAX_MERGE_MATERIAL_ENTRIES) {
    return `A palette has at most ${MAX_MERGE_MATERIAL_ENTRIES} materials`;
  }
  const twice = ids.find((id, index) => ids.indexOf(id) !== index);
  return twice ? `“${twice}” is listed twice` : null;
};

const SLOT_FIELDS: CreateField[] = MERGE_MATERIAL_SLOTS.map((slot) => ({
  key: slot,
  jsonPath: `slots.${slot}`,
  kind: 'toggle',
  label: SLOT_LABELS[slot].label,
  hint: SLOT_LABELS[slot].hint,
  default: SLOT_LABELS[slot].isOn,
  // On the first slot, so the error shows once
  ...(slot === MERGE_MATERIAL_SLOTS[0]
    ? {
        validate: (_value, values) =>
          MERGE_MATERIAL_SLOTS.some((one) => values[one]) ? null : 'Choose at least one slot',
      }
    : {}),
}));

/** The Create dialog's form of a `*.mergeMaterial.json`. */
export const mergeMaterialCreateForm: CreateFormDef<MergeMaterialCreateValues> = {
  type: 'mergeMaterial',
  label: 'Merge material',
  group: 'TEXTURES_AND_MATERIALS',
  icon: 'merge',
  // A palette becomes a material: one id space
  idSpace: ['material', 'mergeMaterial'],
  suffix: '.mergeMaterial.json',
  schema: 'mergeMaterial',
  fields: [
    {
      key: 'materials',
      jsonPath: 'materials',
      kind: 'refList',
      ref: 'material',
      label: 'Materials',
      hint: 'STANDARD materials in palette order (2-256): material i is layer i of every array',
      required: true,
      validate: validateMembers,
    },
    {
      key: 'size',
      jsonPath: 'slots',
      kind: 'number',
      label: 'Layer size (px)',
      hint: 'Every array’s layers resized to it (square)',
      min: 4,
      max: 4096,
      step: 4,
      default: 256,
    },
    ...SLOT_FIELDS,
  ],
  defaultFolder: (ctx) => ctx.sceneFolder ?? 'src/app/materials/',
  suggestedFolders: () => ['src/app/materials/'],
  toFiles: (values, ctx) => {
    const slots = MERGE_MATERIAL_SLOTS.filter((slot) => values[slot]).map((slot) => [
      slot,
      { size: [values.size, values.size] },
    ]);
    return [
      {
        path: `${ctx.folder}${ctx.id}.mergeMaterial.json`,
        json: { id: ctx.id, materials: values.materials, slots: Object.fromEntries(slots) },
      },
    ];
  },
  sceneList: 'mergeMaterials',
};
