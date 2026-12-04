// p392 D2, D7: the text edit window, one per text (a window kind keyed by the text's id). Every
// option of the text, its place, and what it is (its glyphs, batch, attachment, entity). An edit
// applies on every write; at its gesture's end it's recorded for undo and, for a scene's JSON text,
// kept in `AEK_debugTexts` until the Æ menu saves it into the scene's save entry
// (`_dbg__TextEdits.ts`, `_dbg__TextSave.ts`). A text made in code is edited live only.
import { CMP } from '../../../ui/core/CMP';
import type { PropertyGridItem } from '../../../ui/forms/PropertyGridItems';
import type { FieldChange } from '../../../ui/forms/Field';
import {
  closeDraggableWindow,
  getDraggableWindowsOfKind,
  getKindWindowId,
  toggleDraggableWindow,
} from '../../../ui/overlays/windows/DraggableWindow';
import { updateDebuggerTab } from '../../../debug/DebuggerGUI';
import {
  createDebugWindowGrid,
  getEntityInfoItems,
  getInfoRowItem,
  getReasonedButtonItem,
  getValueSourceItems,
} from '../../../debug/_dbg__DebugWindowGrid';
import { findSceneEntrySource } from '../../../debug/_dbg__SaveEntries';
import { ComponentType } from '../../../kernel/ecs/ECSCoreComponents';
import { getCurrentSceneId } from '../../../kernel/scene/Scene';
import { getLoadedFonts } from '../Fonts';
import type { TextObject } from '../TextObject';
import { getRegisteredText } from '../TextRegistry';
import { describeTextVariant, getTextObjectVariant } from '../TextVariants';
import {
  TEXT_ALIGNS,
  TEXT_ANCHORS,
  TEXT_BLENDS,
  TEXT_ORIENTATIONS,
  TEXT_SIZINGS,
} from '../TextTypes';
import { readTextDebugEdits, type TextEditKey } from './TextDebugStorage';
import {
  applyTextValue,
  clearTextEdits,
  finishTextEdit,
  isCurrentSceneJsonText,
  readTextValue,
  TEXT_EDIT_WINDOW_KIND,
  TEXT_TAB_ID,
} from './_dbg__TextEdits';

/** The read rate of the window's live rows (a moving text's place, a counter's glyphs) */
const LIVE_MS = 250;

const options = (values: readonly string[]) => values.map((value) => ({ text: value, value }));

/** A field bound to one of the text's options (in its JSON form), recorded at its gesture's end */
const field = (
  text: TextObject,
  key: TextEditKey,
  label: string,
  extra: Partial<PropertyGridItem> = {}
): PropertyGridItem =>
  ({
    label,
    get: () => readTextValue(text, key),
    set: (value: unknown) => applyTextValue(text, key, value),
    onChange: (value: unknown, e: FieldChange<unknown>) => {
      if (!e.last) return;
      finishTextEdit(text, key, e.prev, value);
      updateDebuggerTab(TEXT_TAB_ID);
    },
    ...extra,
  }) as PropertyGridItem;

/**
 * An option that can be "none" (`maxWidth` no wrapping, `lineHeight` the font's): a checkbox
 * turning it on at `getOnValue()` or off (null), and its number, disabled while off.
 */
const optionalNumber = (
  text: TextObject,
  key: 'maxWidth' | 'lineHeight',
  labels: { toggle: string; value: string },
  read: () => number,
  getOnValue: () => number
): PropertyGridItem[] => [
  {
    label: labels.toggle,
    get: () => readTextValue(text, key) !== null,
    set: (isOn: unknown) => {
      const prev = readTextValue(text, key);
      const next = isOn ? getOnValue() : null;
      applyTextValue(text, key, next);
      finishTextEdit(text, key, prev, next);
      updateDebuggerTab(TEXT_TAB_ID);
    },
  },
  field(text, key, labels.value, {
    get: read,
    min: 0.01,
    step: 0.01,
    disabled: () => readTextValue(text, key) === null,
  } as Partial<PropertyGridItem>),
];

/** The text's options: its string, font, size, look and layout */
const getOptionItems = (text: TextObject): PropertyGridItem[] => [
  field(text, 'text', 'Text', { multiline: true, rows: 3 } as Partial<PropertyGridItem>),
  field(text, 'font', 'Font', {
    options: () => [...getLoadedFonts().keys()].map((id) => ({ text: id, value: id })),
  } as Partial<PropertyGridItem>),
  field(text, 'size', 'Size', {
    min: 0.001,
    step: 0.01,
    hint: 'Metres (WORLD) or CSS pixels (SCREEN).',
  } as Partial<PropertyGridItem>),
  field(text, 'sizing', 'Sizing', { options: options(TEXT_SIZINGS) } as Partial<PropertyGridItem>),
  field(text, 'orientation', 'Orientation', {
    options: options(TEXT_ORIENTATIONS),
  } as Partial<PropertyGridItem>),
  field(text, 'color', 'Color'),
  field(text, 'opacity', 'Opacity', { min: 0, max: 1, step: 0.01 } as Partial<PropertyGridItem>),
  field(text, 'align', 'Align', { options: options(TEXT_ALIGNS) } as Partial<PropertyGridItem>),
  field(text, 'anchor', 'Anchor', { options: options(TEXT_ANCHORS) } as Partial<PropertyGridItem>),
  ...optionalNumber(
    text,
    'maxWidth',
    { toggle: 'Wrap lines', value: 'Max width' },
    () => (Number.isFinite(text.maxWidth) ? text.maxWidth : 0),
    // The box's width now: turning wrapping on changes nothing until it's narrowed
    () => Math.max(0.01, Math.round((text.bounds.max.x - text.bounds.min.x) * 100) / 100)
  ),
  ...optionalNumber(
    text,
    'lineHeight',
    { toggle: 'Own line height', value: 'Line height' },
    () => text.lineHeight,
    () => text.lineHeight
  ),
  field(text, 'letterSpacing', 'Letter spacing', { step: 0.01 } as Partial<PropertyGridItem>),
  field(text, 'depthTest', 'Depth test'),
  field(text, 'renderOrder', 'Render order', { step: 1 } as Partial<PropertyGridItem>),
  field(text, 'blend', 'Blend', { options: options(TEXT_BLENDS) } as Partial<PropertyGridItem>),
  field(text, 'visible', 'Visible'),
  field(text, 'position', 'Position', {
    interval: LIVE_MS,
    hint: "Relative to its entity's parent (a text entity) or its attachment.",
  } as Partial<PropertyGridItem>),
  field(text, 'rotation', 'Rotation', {
    kind: 'rotation',
    interval: LIVE_MS,
  } as Partial<PropertyGridItem>),
];

/** What the text is now: its layout's figures, its batch, attachment and lifetime */
const getStateItems = (text: TextObject): PropertyGridItem[] => [
  { type: 'separator' },
  {
    label: 'Glyphs',
    get: () => `${text.glyphCount} on ${text.lineCount} line(s)`,
    readonly: true,
    interval: LIVE_MS,
  },
  {
    label: 'Box',
    get: () => {
      const { min, max } = text.bounds;
      return `${(max.x - min.x).toFixed(2)} × ${(max.y - min.y).toFixed(2)}`;
    },
    readonly: true,
    interval: LIVE_MS,
    hint: "In the size's unit, before the transform's scale.",
  },
  {
    label: 'Batch',
    get: () => `${text.font.id} · ${describeTextVariant(getTextObjectVariant(text))}`,
    readonly: true,
    interval: 'refresh',
  },
  getInfoRowItem('Attached to', text.attachment.to),
  getInfoRowItem('Persistent', text.persistent ? 'Yes' : 'No'),
];

/** The edits' clear button and the entity's rows, for a text entity */
const getSourceItems = (text: TextObject, refresh: () => void): PropertyGridItem[] => {
  const sceneId = getCurrentSceneId();
  const isJson = isCurrentSceneJsonText(text);
  const binding = text.entityBinding;
  const debugData = binding?.world.getComponent(binding.entityId, ComponentType.DEBUG_DATA);
  const getEdits = () => (sceneId ? readTextDebugEdits(sceneId, text.id) : undefined);
  return [
    ...(binding
      ? getEntityInfoItems({
          entityId: binding.entityId,
          appId: binding.world.getComponent(binding.entityId, ComponentType.APP_ID)?.id,
          type: binding.ownsEntity ? 'Text entity' : 'Bound to a text',
          name: debugData?.name,
          description: debugData?.description,
        })
      : [{ type: 'separator' } as PropertyGridItem]),
    ...getValueSourceItems({
      source: isJson ? 'SCENE_JSON' : 'CODE',
      persistable: isJson,
      getOverriddenKeys: () => Object.keys(getEdits() ?? {}),
      file: isJson && sceneId ? findSceneEntrySource(sceneId, text.id) : null,
    }),
    getReasonedButtonItem({
      title: 'Clear local storage',
      getDisabledReason: () => (getEdits() ? null : 'No kept edits for this text'),
      onClick: () => {
        if (sceneId) clearTextEdits(sceneId, text.id);
        refresh();
      },
    }),
  ];
};

/** A text window's content (the kind's), or a line saying the text is gone. */
export const createTextEditContent = (data?: { [key: string]: unknown }) => {
  const text = getRegisteredText(String(data?.id));
  if (!text) return CMP({ text: 'The text no longer exists.' });
  let refreshGrid = () => {};
  const { cmp, grid } = createDebugWindowGrid({
    items: [
      ...getOptionItems(text),
      ...getStateItems(text),
      ...getSourceItems(text, () => refreshGrid()),
    ],
  });
  refreshGrid = grid.refresh;
  // The content is built before the window is open: the list's selection after it
  queueMicrotask(() => updateDebuggerTab(TEXT_TAB_ID));
  return cmp;
};

/** The open text windows' text ids (the Text tab's selected rows). */
export const getOpenTextWindowIds = () =>
  getDraggableWindowsOfKind(TEXT_EDIT_WINDOW_KIND).map((win) => String(win.data?.id));

/** Opens a text's window, brings it to the front, or closes it when it's on top. */
export const toggleTextEditWindow = (textId: string) => {
  const text = getRegisteredText(textId);
  if (!text) return;
  toggleDraggableWindow({
    id: getKindWindowId(TEXT_EDIT_WINDOW_KIND, textId),
    kind: TEXT_EDIT_WINDOW_KIND,
    title: `Edit text: ${text.name}`,
    icon: 'text',
    isDebugWindow: true,
    data: { id: textId },
    closeOnSceneChange: true,
    saveToLS: true,
  });
};

/** Closes a disposed text's window (the tab's refresh finds it gone). */
export const closeTextEditWindow = (textId: string) =>
  closeDraggableWindow(getKindWindowId(TEXT_EDIT_WINDOW_KIND, textId));
