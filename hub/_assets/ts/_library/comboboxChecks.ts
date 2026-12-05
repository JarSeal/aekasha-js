/**
 * The combobox field's checks (`yarn verify:ui`), next to its demo (`combobox.ts`): plain data.
 * Its fields are drawn in the page, so the states open their lists by their toggles; the scripts
 * type, move, pick, keep a custom id, and move and remove a multiple field's rows.
 */
import type { UiDemoChecks } from '../_componentChecks';

const BOX = '[data-hub-demo="combobox"]';
/** A field's input by its name (`combobox.ts`' `COMBOBOX_ID`) */
const INPUT = (name: string) => `#hubDemoCombobox${name}`;
const FIELD = (name: string) => `${BOX} .aekField:has(${INPUT(name)})`;
/** A field's toggle inside the box (`clickInBox`' selectors are the box's) */
const TOGGLE = (name: string) => `.aekField:has(${INPUT(name)}) .aekCombobox__toggle`;
const MISSING = (name: string) => `${FIELD(name)} .aekCombobox__missing`;
/** The open list (a top-layer popover keeps its place in the box), its active option's label and
 * its status line */
const LIST = `${BOX} .aekCombobox__list`;
const ACTIVE = `${LIST} .aekCombobox__option[aria-selected='true'] .aekCombobox__optionLabel`;
const LIST_STATUS = `${BOX} .aekCombobox__status`;
/** The box's status line, and a multiple field's rows */
const STATUS = '#hubDemoComboboxStatus';
const ROWS = `${FIELD('Layers')} .aekCombobox__value`;
const ROW = (n: number) => `${ROWS}:nth-child(${n})`;

/** The combobox's checks by its demo's key (`data-hub-demo`) */
export const COMBOBOX_CHECKS: Record<string, UiDemoChecks> = {
  combobox: {
    states: [
      { name: 'the list open', steps: [{ clickInBox: TOGGLE('Texture') }] },
      { name: 'the multiple field’s list open', steps: [{ clickInBox: TOGGLE('Layers') }] },
    ],
    keyboard: [
      {
        name: 'typing filters the list, the first match is active, Enter picks it',
        steps: [
          { focusInBox: INPUT('Texture') },
          { type: 'grav' },
          { expectAttr: INPUT('Texture'), name: 'aria-expanded', value: 'true' },
          { expectText: ACTIVE, text: 'Gravel' },
          { press: 'Enter' },
          { expectCount: LIST, count: 0 },
          { expectAttr: INPUT('Texture'), name: 'aria-expanded', value: 'false' },
          { expectValue: INPUT('Texture'), value: 'Gravel' },
          { expectText: STATUS, text: 'Texture: gravel01' },
          { expectFocus: INPUT('Texture') },
        ],
      },
      {
        name: 'Down opens on the value and the arrows move; Escape closes, then puts the text back',
        steps: [
          { focusInBox: INPUT('Texture') },
          { press: 'ArrowDown' },
          { expectText: ACTIVE, text: 'Grass' },
          { press: 'ArrowDown' },
          { expectText: ACTIVE, text: 'Gravel' },
          { press: 'ArrowUp' },
          { press: 'ArrowUp' },
          { expectText: ACTIVE, text: 'Sand' },
          { press: 'Escape' },
          { expectCount: LIST, count: 0 },
          { expectValue: INPUT('Texture'), value: 'Grass' },
          { press: 'Control+A' },
          { type: 'zz' },
          { expectText: LIST_STATUS, text: 'No matches' },
          { press: 'Escape' },
          { expectCount: LIST, count: 0 },
          { expectValue: INPUT('Texture'), value: 'zz' },
          { press: 'Escape' },
          { expectValue: INPUT('Texture'), value: 'Grass' },
          { expectFocus: INPUT('Texture') },
        ],
      },
      {
        name: 'allowCustom: typing makes no option active; an id the list doesn’t know is kept, marked',
        steps: [
          { expectAttr: MISSING('NormalMap'), name: 'hidden', value: null },
          { focusInBox: INPUT('NormalMap') },
          { press: 'Control+A' },
          { type: 'moss' },
          { expectAttr: INPUT('NormalMap'), name: 'aria-activedescendant', value: null },
          { press: 'ArrowDown' },
          { expectText: ACTIVE, text: 'Moss' },
          { press: 'Enter' },
          { expectValue: INPUT('NormalMap'), value: 'Moss' },
          { expectAttr: MISSING('NormalMap'), name: 'hidden', value: '' },
          { press: 'Control+A' },
          { type: 'stoneDetail' },
          { press: 'Enter' },
          { expectValue: INPUT('NormalMap'), value: 'stoneDetail' },
          { expectAttr: MISSING('NormalMap'), name: 'hidden', value: null },
          { expectText: STATUS, text: 'Normal map: stoneDetail' },
        ],
      },
      {
        name: 'multiple: Enter adds and the list stays; a row moves up and goes, the focus following',
        steps: [
          { focusInBox: INPUT('Layers') },
          { type: 'moss' },
          { press: 'Enter' },
          { expectCount: ROWS, count: 4 },
          { expectValue: INPUT('Layers'), value: '' },
          { expectCount: LIST, count: 1 },
          { press: 'Escape' },
          { expectCount: LIST, count: 0 },
          { press: 'Shift+Tab' },
          { expectFocus: `${ROW(4)} .aekCombobox__remove` },
          { press: 'Shift+Tab' },
          { press: 'Shift+Tab' },
          { expectFocus: `${ROW(4)} .aekCombobox__up` },
          { press: 'Enter' },
          { expectText: `${ROW(3)} .aekCombobox__valueLabel`, text: 'Moss' },
          { expectFocus: `${ROW(3)} .aekCombobox__up` },
          { expectText: STATUS, text: 'Layers: sand01, grass02, moss01, rock03' },
          { press: 'Tab' },
          { press: 'Tab' },
          { expectFocus: `${ROW(3)} .aekCombobox__remove` },
          { press: 'Enter' },
          { expectCount: ROWS, count: 3 },
          { expectFocus: `${ROW(3)} .aekCombobox__remove` },
          { expectText: STATUS, text: 'Layers: sand01, grass02, rock03' },
        ],
      },
    ],
  },
};
