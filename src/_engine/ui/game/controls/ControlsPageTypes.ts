// The controls page's public types (ControlsPage.ts), apart from it for its size.
import type { CMPAttr, CMPHandle } from '../../core/CMPTypes';
import type { InputGlyphFamily } from '../../components/GamepadGlyphs';
import type { InputPromptBinding } from '../InputPrompt';
import type { ControlsActionType, ControlsColumn } from './ControlsBindings';

export type { ControlsActionType, ControlsColumn } from './ControlsBindings';

/** One binding of an action, in the action map's shapes (`map.getBindings(id)` as it is). */
export type ControlsBinding = InputPromptBinding;

/**
 * One action of a {@link ControlsPage}: a row, from the action map's definition and bindings.
 * @template B the bindings' type (the action map's `ActionBinding`), which `onRebind` gives back
 */
export type ControlsAction<B extends ControlsBinding = ControlsBinding> = {
  /** Its id in the map: `ControlsRebind.action`. */
  id: string;
  /** Its name in the row ('Jump'; the map's `actions[id].name`). */
  name: string;
  /** A line under the name. */
  description?: string;
  /** An icon before the name, as HTML (`getSvgIcon(name)`), decorative. */
  icon?: string;
  /** Its type (`actions[id].type`, default 'BUTTON'): a column with no binding gets an empty
   * slot only for a button. */
  type?: ControlsActionType;
  /** Its bindings now (`map.getBindings(id)`). */
  bindings: readonly B[];
  /** What "Reset to defaults" puts back (default: `bindings` at creation). */
  defaults?: readonly B[];
  /** The actions whose inputs may collide (default: one group for all): a menu map's actions
   * apart from gameplay's, so Enter in both is no conflict. */
  group?: string;
  /** The id of the section ({@link ControlsPageProps.sections}) it's listed in. None, or one the
   * page doesn't have: listed before the sections, under no heading. */
  section?: string;
  /** Shown but not rebindable (Pause on Escape). Default true. */
  rebindable?: boolean;
};

/** A section of a {@link ControlsPage}: a heading row over its actions (`ControlsAction.section`). */
export type ControlsSection = {
  /** What its actions' `section` names. */
  id: string;
  /** Its heading ('Movement'). */
  title: string;
  /** A line under the heading. */
  description?: string;
};

/** A rebinding {@link ControlsPageProps.onRebind} reports: an action's whole new bindings. */
export type ControlsRebind<B extends ControlsBinding = ControlsBinding> = {
  /** The action's id. */
  action: string;
  /** Its new bindings, a new list: `map.setBindings(action, bindings)`. */
  bindings: readonly B[];
  /** The column rebound (null for a reset). */
  column: ControlsColumn | null;
  /** A capture, the other side of a swap, or "Reset to defaults". */
  reason: 'rebind' | 'swap' | 'reset';
};

/** The controls page's texts (each has a default: an app's language replaces them). */
export type ControlsPageTexts = {
  /** The first column's header ('Action'). */
  actionHeader: string;
  /** The keyboard and mouse column's header ('Keyboard and mouse'). */
  keyboardHeader: string;
  /** The gamepad column's header ('Gamepad'). */
  gamepadHeader: string;
  /** An empty slot's text ('Unbound'). */
  unbound: string;
  /** A keyboard slot's text while capturing ('Press a key'). */
  pressKey: string;
  /** A gamepad slot's text while capturing ('Press a button'). */
  pressButton: string;
  /** What a capture's start announces ('Press a key or mouse button for Jump. Escape cancels.'). */
  capturing: (action: string, column: ControlsColumn) => string;
  /** A slot's part ('Up', 'Down', 'Left', 'Right', 'Negative', 'Positive'). */
  parts: Readonly<Record<'up' | 'down' | 'left' | 'right' | 'negative' | 'positive', string>>;
  /** The conflict's text after the input's glyph ('Also bound to Interact.'). */
  conflict: (other: string) => string;
  /** The conflict's swap ('Swap'). */
  swap: string;
  /** The conflict's keep both ('Keep both'). */
  keepBoth: string;
  /** The conflict's cancel ('Cancel'). */
  cancel: string;
  /** The reset button ('Reset to defaults'). */
  reset: string;
  /** What a rebind announces ('Jump: F'). */
  rebound: (action: string, input: string) => string;
  /** What a capture ended without an input announces ('Jump not changed'). */
  notChanged: (action: string) => string;
  /** What the reset button announces ('Controls reset to defaults'). */
  resetDone: string;
};

/**
 * What {@link createControlsPage} shows.
 * @template B the bindings' type (the action map's `ActionBinding`)
 */
export type ControlsPageProps<B extends ControlsBinding = ControlsBinding> = {
  /** The actions, a row each, in order (by section, when they have one). */
  actions: readonly ControlsAction<B>[];
  /** The sections, in order: each a heading row over the actions that name it (one without
   * actions isn't shown). Default none: the actions under no heading. */
  sections?: readonly ControlsSection[];
  /** An action's bindings changed (a capture, a swap's other side, a reset): the app applies them
   * (`map.setBindings`) and persists them. The page shows them already. */
  onRebind: (change: ControlsRebind<B>) => void;
  /** The columns, in order (default both). */
  columns?: readonly ControlsColumn[];
  /** The table's name (default 'Controls'). */
  label?: string;
  /** The gamepad's family, whose labels the gamepad column shows. Default: the input prompts'
   * (`setPromptDevice`), followed as it changes; `GENERIC` before a gamepad was seen. */
  family?: InputGlyphFamily;
  /** A capture ends after this long without an input (default 8000 ms; 0: never). A gamepad has
   * no Escape that isn't a button to bind. */
  captureTimeoutMs?: number;
  /** Shows "Reset to defaults" under the table (default true; false in a settings menu, whose
   * "Reset page" calls `reset()`). */
  showReset?: boolean;
  /** A capture started or ended: the app turns its menu map off meanwhile (a gamepad's press goes
   * to the action maps too, which nothing on the page can stop). */
  onCaptureChange?: (capturing: boolean) => void;
  /** Its texts, each over the default. */
  texts?: Partial<ControlsPageTexts>;
  /** Extra classes for its element. */
  class?: string | string[];
  /** Extra attributes for its element. */
  attr?: CMPAttr;
  /** Its element id (default: a generated one, not written to the element). */
  id?: string;
};

/**
 * A controls page {@link createControlsPage} made: its CMP and its controls.
 * @template B the bindings' type (the action map's `ActionBinding`)
 */
export type ControlsPage<B extends ControlsBinding = ControlsBinding> = {
  /** Its element (`.aekControlsPage`): add it where it goes (a settings menu page's `content`). */
  cmp: CMPHandle;
  /** Puts every action's defaults back, reporting each one that changes. */
  reset: () => void;
  /** Replaces the actions (another map), and the sections when given. */
  setActions: (
    actions: readonly ControlsAction<B>[],
    sections?: readonly ControlsSection[]
  ) => void;
  /** Shows an action's bindings changed elsewhere (a loaded save); reports nothing. */
  setBindings: (actionId: string, bindings: readonly B[]) => void;
  /** An action's bindings as the page shows them (null: no such action) */
  getBindings: (actionId: string) => readonly B[] | null;
  /** Whether it's waiting for an input */
  isCapturing: () => boolean;
  /** Ends a capture or a conflict's question without a change. */
  cancelCapture: () => void;
  /** Shows the gamepad column with a family's labels (null: follow the input prompts'). */
  setFamily: (family: InputGlyphFamily | null) => void;
};
