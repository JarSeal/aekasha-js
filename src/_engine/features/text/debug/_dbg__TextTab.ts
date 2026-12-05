// p392 D7: the Text tab (`textControls`): the texts at a glance (their count, batches and glyphs,
// whether the renderer's chunk is in), a search over the texts, a row per text opening its edit
// window (`_dbg__TextEditWindow.ts`), the batches (font, variant, depth test and order, texts,
// glyphs of their capacity), the loaded fonts (a dynamic one's runtime glyphs and pages, p395; a
// row opens the atlas window, `_dbg__TextAtlasWindow.ts`) and the box overlay
// (`_dbg__TextBoxes.ts`). Everything is read through getters, so the tab is kept across scene
// changes. The module `registerTextDebug` loads
// (TextInstall.ts, the `text()` feature's debug hook): its `_createTextDebugGUI` registers the
// windows' kinds, the edits' undo, the save source and the profiler's entity window opener.
import {
  createDebuggerTab,
  debuggerListCMP,
  type DebuggerListItem,
  type DebuggerPaneItem,
  updateDebuggerTab,
} from '../../../debug/DebuggerGUI';
import { registerCreateForm } from '../../../debug/CreateForms';
import { registerEntityWindowOpener } from '../../../debug/Profiler';
import { getNoteItem } from '../../../debug/_dbg__DebugWindowGrid';
import { ASSETS_TAB_ID } from '../../../kernel/assets/debug/_dbg__AssetsState';
import { ComponentType } from '../../../kernel/ecs/ECSCoreComponents';
import {
  getDraggableWindowsOfKind,
  registerDraggableWindowKind,
} from '../../../ui/overlays/windows/DraggableWindow';
import { getLoadedFonts } from '../Fonts';
import type { TextObject } from '../TextObject';
import { getLoadedTextRenderer } from '../TextRendererLoad';
import { getRegisteredText, getRegisteredTexts } from '../TextRegistry';
import { describeTextVariant } from '../TextVariants';
import {
  createTextAtlasContent,
  getOpenAtlasWindowIds,
  TEXT_ATLAS_WINDOW_KIND,
  toggleTextAtlasWindow,
} from './_dbg__TextAtlasWindow';
import { getDynamicFontDebugInfo } from './_dbg__DynamicFontInfo';
import { fontCreateForm } from './_dbg__FontCreateForm';
import { isTextBoxOverlayEnabled, setTextBoxOverlayEnabled } from './_dbg__TextBoxes';
import {
  createTextEditContent,
  getOpenTextWindowIds,
  toggleTextEditWindow,
} from './_dbg__TextEditWindow';
import {
  applyTextValue,
  finishTextEdit,
  registerTextUndo,
  TEXT_EDIT_WINDOW_KIND,
  TEXT_TAB_ID,
  refreshTextDebugViews,
} from './_dbg__TextEdits';
import { registerTextSaveSource } from './_dbg__TextSave';

/** Rows the text list shows at most */
const MAX_TEXT_ROWS = 300;

type Item = DebuggerPaneItem<object>;

/** The search's text and the summary's monitors, written on every refresh */
const state = {
  search: '',
  texts: '',
  batches: '',
  renderer: '',
};

const ORIENTATION_BADGES = { PLANE: 'PL', BILLBOARD: 'BB', BILLBOARD_Y: 'BY' } as const;

/** A text's first line, shortened, for its row */
const getPreview = (text: string) => {
  const line = text.split('\n')[0];
  return line.length > 40 ? `${line.slice(0, 39)}…` : line;
};

/** Whether the text matches the search (its id, name or string, case ignored) */
const matches = (text: TextObject, query: string) =>
  !query ||
  text.id.toLowerCase().includes(query) ||
  text.name.toLowerCase().includes(query) ||
  text.text.toLowerCase().includes(query);

/** The summary's texts: the texts, glyphs and batches, and the renderer's state */
export const readTextSummary = () => {
  const renderer = getLoadedTextRenderer();
  let glyphs = 0;
  for (const text of getRegisteredTexts().values()) glyphs += text.glyphCount;
  const batches = renderer?.getTextBatches() ?? [];
  let instances = 0;
  for (const batch of batches) instances += batch.glyphEnd;
  return {
    texts: `${getRegisteredTexts().size} (${glyphs} glyphs)`,
    batches: `${batches.length} (${instances} glyph instances drawn)`,
    renderer: renderer ? 'loaded' : 'not loaded (no text yet)',
  };
};

/** A row per text matching the search (the first MAX_TEXT_ROWS) */
export const getTextListData = (query: string): DebuggerListItem[] => {
  const items: DebuggerListItem[] = [];
  let more = 0;
  const folded = query.trim().toLowerCase();
  for (const text of getRegisteredTexts().values()) {
    if (!matches(text, folded)) continue;
    if (items.length >= MAX_TEXT_ROWS) {
      more++;
      continue;
    }
    const entity = text.entityBinding ? ` [${text.entityBinding.entityId}]` : '';
    // A text named only by its id is titled by its string (the id is the row's subtitle)
    const isNamed = text.name !== text.id;
    items.push({
      itemId: text.id,
      title: isNamed ? text.name : `“${getPreview(text.text)}”`,
      titlePlaceholder: !isNamed,
      subTitle: `[${text.id}]${entity}`,
      badge: ORIENTATION_BADGES[text.orientation],
      suffix: `${text.glyphCount} glyphs`,
      description: `${text.font.id} · ${text.size} ${text.sizing === 'SCREEN' ? 'px' : 'm'}`,
      toggleValues: [text.visible],
      disabled: !text.visible,
    });
  }
  if (more) {
    items.push({
      itemId: 'more',
      title: `…and ${more} more`,
      disabled: true,
      titlePlaceholder: true,
    });
  }
  return items;
};

/** A row per batch: its font, cell (or dynamic), variant, depth test and order, texts and glyphs;
 * its table's rows and batches in the tooltip */
export const getBatchListData = (): DebuggerListItem[] =>
  (getLoadedTextRenderer()?.getTextBatches() ?? []).map((batch) => {
    const { cell, shared } = batch;
    return {
      itemId: batch.key,
      title: batch.font.id,
      badge: cell ? `cell ${cell.x}, ${cell.z}` : 'dynamic',
      description: `${describeTextVariant(batch.variant)} · depth test ${batch.depthTest ? 'on' : 'off'} · order ${batch.renderOrder}`,
      suffix: `${batch.textCount} texts, ${batch.glyphEnd} of ${batch.glyphCapacity} glyphs`,
      tooltip: `${batch.holes} glyphs freed, ${batch.compactions} compactions; its table: ${shared.table.usedRows} texts in ${shared.batches.size} batch${shared.batches.size === 1 ? '' : 'es'}`,
    };
  });

/** A row per loaded font: its type, glyphs and atlas; a dynamic font's runtime glyphs and
 * pages too */
export const getFontListData = (): DebuggerListItem[] =>
  [...getLoadedFonts().values()].map((font) => {
    const dynamic = getDynamicFontDebugInfo(font);
    const atlas = `${font.atlasWidth} × ${font.atlasHeight} atlas, ${font.size} px, range ${font.pxRange}`;
    if (!dynamic) {
      return {
        itemId: font.id,
        title: font.id,
        badge: font.type,
        suffix: `${font.glyphCount} glyphs`,
        description: atlas,
      };
    }
    return {
      itemId: font.id,
      title: font.id,
      badge: `${font.type} · dynamic`,
      suffix: `${font.staticGlyphCount} + ${dynamic.runtimeGlyphs} glyphs`,
      description: `${atlas}; ${dynamic.pageCount} of ${dynamic.maxPages} pages`,
    };
  });

/** A row's visibility toggle: the edit window's Visible field's path (an edit, undo, kept) */
const toggleTextVisible = (textId: string, isOn: boolean) => {
  const text = getRegisteredText(textId);
  if (!text) return;
  const prev = text.visible;
  applyTextValue(text, 'visible', isOn);
  finishTextEdit(text, 'visible', prev, isOn);
  refreshTextDebugViews();
};

const monitor = (key: 'texts' | 'batches' | 'renderer', label: string): Item => ({
  key,
  target: state,
  label,
  readonly: true,
  interval: 'refresh',
});

/** The windows' kinds, the undo, the save source and the profiler's opener */
const registerTextDebugParts = () => {
  registerDraggableWindowKind(TEXT_EDIT_WINDOW_KIND, {
    content: createTextEditContent,
    onClose: () => updateDebuggerTab(TEXT_TAB_ID),
    // Kept on a scene change when the next scene has a text with the same id
    sceneTargetResolver: (data) => Boolean(getRegisteredText(String(data?.id))),
  });
  registerDraggableWindowKind(TEXT_ATLAS_WINDOW_KIND, {
    content: createTextAtlasContent,
    onClose: () => updateDebuggerTab(TEXT_TAB_ID),
    sceneTargetResolver: (data) => getLoadedFonts().has(String(data?.id)),
  });
  registerTextUndo();
  registerTextSaveSource();
  registerEntityWindowOpener({
    id: 'text',
    label: 'Edit text',
    canOpen: (world, entityId) => world.hasComponent(entityId, ComponentType.TEXT),
    toggle: (world, entityId) => {
      const textId = world.getComponent(entityId, ComponentType.TEXT)?.textId;
      if (textId !== undefined) toggleTextEditWindow(textId);
    },
  });
};

/** Creates the Text drawer tab and what its windows need: `registerTextDebug`'s entry. */
export const _createTextDebugGUI = () => {
  registerTextDebugParts();
  // The Plus menu's, the Text tab's and the Assets tab's Create (p843 D4)
  registerCreateForm({ ...fontCreateForm, tabIds: [TEXT_TAB_ID, ASSETS_TAB_ID] });
  createDebuggerTab({
    id: TEXT_TAB_ID,
    title: 'Text',
    icon: 'text',
    // The edits are kept per scene by the edit windows and saved from the Æ menu
    clearLSButton: true,
    refreshIntervalMs: 500,
    keepOnSceneChange: true,
    onRefresh: () => Object.assign(state, readTextSummary()),
    content: () => [
      {
        pane: true,
        content: [
          monitor('texts', 'Texts'),
          monitor('batches', 'Batches'),
          monitor('renderer', 'Renderer'),
          {
            label: 'Show text boxes',
            get: isTextBoxOverlayEnabled,
            set: (isOn) => setTextBoxOverlayEnabled(Boolean(isOn)),
            hint: "Each shown text's layout box where its batch draws it (needs lines()).",
          },
          {
            label: 'Search',
            kind: 'search',
            get: () => state.search,
            set: (query) => {
              state.search = String(query);
            },
            onSearch: (query: string) => {
              state.search = query;
              updateDebuggerTab(TEXT_TAB_ID);
            },
            placeholder: 'Id, name or text',
          } as Item,
        ],
      },
      debuggerListCMP({
        id: 'texts',
        heading: 'Texts',
        emptyText: 'No texts.',
        data: () => getTextListData(state.search),
        selectedItemId: getOpenTextWindowIds,
        perItemConfig: {
          toggles: [{ icon: 'text', title: 'Visible', fn: toggleTextVisible }],
          onClick: (itemId) => {
            if (itemId === 'more') return;
            toggleTextEditWindow(itemId);
            queueMicrotask(() => updateDebuggerTab(TEXT_TAB_ID));
          },
        },
      }),
      {
        pane: true,
        id: 'batches',
        title: 'Batches',
        expanded: false,
        content: [
          getNoteItem(
            'A batch draws every text of one font, orientation, sizing, blend, depth test and render order: one instanced draw.'
          ),
          {
            type: 'custom',
            build: (container) => {
              container.add(
                debuggerListCMP({
                  id: 'textBatches',
                  label: 'Batches',
                  emptyText: 'No batches: no text is drawn yet.',
                  data: getBatchListData,
                })
              );
            },
          },
        ],
      },
      debuggerListCMP({
        id: 'textFonts',
        heading: 'Fonts',
        emptyText: 'No font is loaded.',
        data: getFontListData,
        selectedItemId: getOpenAtlasWindowIds,
        perItemConfig: {
          onClick: (fontId) => {
            toggleTextAtlasWindow(fontId);
            queueMicrotask(() => updateDebuggerTab(TEXT_TAB_ID));
          },
        },
      }),
    ],
  });
};

/** The open text windows (the tests'). */
export const getOpenTextWindowCount = () => getDraggableWindowsOfKind(TEXT_EDIT_WINDOW_KIND).length;
