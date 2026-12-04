// The key shortcuts dialog (p806 D10): a tab per view with a debug key list, built from the
// list alone, and the app's keys for the current scene (p770 D11; `createTabs`). Each tab's
// sections are its groups, an accordion (`createAccordion`), each a kit list of rows with their
// keys as key hints (`createKbd`) and their states as badges.
import { CMP } from '../ui/core/CMP';
import type { CMPHandle } from '../ui/core/CMPTypes';
import { createBadge, type BadgeTone } from '../ui/components/Badge';
import { createButton } from '../ui/components/Button';
import { createKbd } from '../ui/components/Kbd';
import { createAccordion } from '../ui/components/Accordion';
import { createTabs, type Tabs } from '../ui/components/Tabs';
import { getSvgIcon } from '../ui/core/icons/SvgIcon';
import { createList } from '../ui/data/List';
import { getActiveViewId, RUNTIME_VIEW_ID } from '../kernel/render/Views';
import { openDialog } from '../ui/overlays/windows/DialogWindow';
import { closeDraggableWindow } from '../ui/overlays/windows/DraggableWindow';
import { getDebugKeyListViews } from './DefaultDebugKeyBindings';
import type { DebugKeyShortcutsTab } from './DebugTools';
import styles from './DebugKeyShortcuts.module.scss';

import {
  getAppSections,
  getViewSections,
  type ShortcutRow,
  type ShortcutSection,
  type Tone,
} from './_dbg__DebugKeyShortcutsRows';

const DIALOG_ID = 'debugKeyShortcutsDialog';

/** The App tab's id; a view's tab is its view id. */
const APP_TAB = 'APP';

/** The open dialog's tabs, which `I` cycles (null: closed). */
let openTabs: Tabs | null = null;

// RENDERING

const BADGE_TONES: { [tone in Tone]: BadgeTone } = {
  muted: 'neutral',
  info: 'info',
  warning: 'warning',
};

/** A row's inputs: each chord a key hint of its own (so the column wraps between them), another
 * device's input as text, "or" between. */
const createInputs = (row: ShortcutRow) => {
  const cmp = CMP({ class: styles.inputs });
  if (!row.inputs.length) {
    cmp.add({ tag: 'span', class: styles.unbound, text: 'Unbound' });
    return cmp;
  }
  let isFirst = true;
  const addOr = () => {
    if (!isFirst) cmp.add({ tag: 'span', class: styles.or, text: 'or' });
    isFirst = false;
  };
  for (const input of row.inputs) {
    if (!('keys' in input)) {
      addOr();
      cmp.add({ tag: 'span', class: styles.inputText, text: input.text });
      continue;
    }
    for (const chord of input.keys.split(' / ')) {
      addOr();
      cmp.add(createKbd({ keys: chord }).cmp);
    }
  }
  return cmp;
};

/** A shortcut's row: its inputs, then its name and id, description, notes and badges, set as text
 * (the names and descriptions are the app's). An inactive one says why in its badges. */
const renderRow = (row: ShortcutRow) => {
  const cmp = CMP({ class: styles.row, attr: row.isInactive ? { 'data-inactive': '' } : {} });
  cmp.add(createInputs(row));
  const info = cmp.add({ class: styles.info });
  const name = info.add({ tag: 'p', class: styles.name, text: row.name });
  if (row.id) name.add({ tag: 'span', class: styles.id, text: row.id });
  if (row.description) info.add({ tag: 'p', class: styles.description, text: row.description });
  for (const note of row.notes) {
    info.add({ tag: 'p', class: styles.note, attr: { 'data-tone': note.tone }, text: note.text });
  }
  const badges = info.add({ class: styles.badges });
  for (const badge of row.badges) {
    badges.add(createBadge({ label: badge.text, tone: BADGE_TONES[badge.tone] }).cmp);
  }
  return cmp;
};

/** A section's panel: its description over its rows' list. */
const createSectionPanel = (section: ShortcutSection) => {
  const cmp = CMP({ class: styles.section });
  if (section.description) {
    cmp.add({ tag: 'p', class: styles.sectionDescription, text: section.description });
  }
  cmp.add(
    createList<ShortcutRow>({
      items: section.rows,
      getKey: (row) => row.key,
      title: (row) => row.name,
      render: renderRow,
      label: section.title,
      empty: 'No key bindings.',
      class: styles.list,
    }).cmp
  );
  return cmp;
};

/** The tab ids in their order: each view with a debug key list (by the view tools' order), then
 * the App tab. */
const getTabs = () => [
  ...getDebugKeyListViews().map((view) => ({ id: view.id, title: view.title, icon: view.icon })),
  { id: APP_TAB, title: 'App (current scene)', icon: undefined },
];

/** A tab's sections, read when the tab is selected (the bindings change with the scene), as an
 * accordion: several open, a `collapsed` group shut. */
const createTabContent = (tab: DebugKeyShortcutsTab) => {
  const cmp = CMP({ class: styles.tabContent });
  const sections = tab === APP_TAB ? getAppSections() : getViewSections(tab);
  cmp.add(
    createAccordion({
      level: 4,
      multiple: true,
      items: sections.map((section) => ({
        key: section.key,
        title: section.title,
        icon: section.icon ? getSvgIcon(section.icon) : undefined,
        content: createSectionPanel(section),
      })),
      expanded: sections.filter((section) => !section.collapsed).map((section) => section.key),
    }).cmp
  );
  return cmp;
};

const createDialogContent = (initialTab: DebugKeyShortcutsTab): CMPHandle => {
  const root = CMP({
    class: styles.dialogContent,
    // A reopen may build the content again before the old one goes
    onRemoveCmp: () => {
      if (openTabs === tabs) openTabs = null;
    },
  });
  const tabs = createTabs({
    label: 'Key shortcuts',
    selected: initialTab,
    // Built again on every selection: the scene's bindings can change between them
    keepMounted: false,
    tabs: getTabs().map((tab) => ({
      key: tab.id,
      label: tab.title,
      icon: tab.icon ? getSvgIcon(tab.icon) : undefined,
      content: () => createTabContent(tab.id),
    })),
    class: styles.tabs,
  });
  openTabs = tabs;
  root.add(tabs.cmp);
  const footer = root.add({ class: styles.footer });
  footer.add(createButton({ label: 'Close', onClick: () => closeDraggableWindow(DIALOG_ID) }).cmp);
  return root;
};

// p770 D11
/**
 * The `I` key: opens the key shortcuts dialog on the active view's tab, or selects the open
 * dialog's next tab, wrapping from App to the first (a tab chosen with the pointer or the arrows
 * is where it goes on from). The focus in the dialog goes to the selected tab, since the panel it
 * was in is built again.
 */
export const cycleDebugKeyShortcutsDialog = () => {
  const tabs = openTabs;
  if (!tabs?.cmp.elem.isConnected) {
    openDebugKeyShortcutsDialog();
    return;
  }
  const ids = getTabs().map((tab) => tab.id);
  const next = ids[(ids.indexOf(tabs.getSelected() ?? '') + 1) % ids.length];
  const dialogElem = tabs.cmp.elem.parentElement;
  const hadFocus = !!dialogElem?.contains(document.activeElement);
  tabs.select(next);
  const active = document.activeElement;
  if (hadFocus || !active || active === document.body) {
    tabs.cmp.elem.querySelector<HTMLElement>(`[role="tab"][data-tab-key="${next}"]`)?.focus();
  }
};

/**
 * Opens the key shortcuts dialog on a tab (switching to it if the dialog is open): a view's
 * debug keys (the Runtime view's with the production test mode keys), each with what CONFIG.ts
 * and app code changed about it, or the app's key bindings and action maps for the current scene.
 * @param tab a view's id or 'APP', default the active view's (the Runtime view's when the active
 * view has no debug keys)
 */
export const openDebugKeyShortcutsDialog = (tab: DebugKeyShortcutsTab = getActiveViewId()) => {
  const tabId = getTabs().some((t) => t.id === tab) ? tab : RUNTIME_VIEW_ID;
  openDialog({
    id: DIALOG_ID,
    title: 'Key shortcuts',
    size: { w: 640, h: 640 },
    isDebugWindow: true,
    backDropClickClosesWindow: true,
    closeOnEscape: true,
    // Built fresh on every open (the bindings change with the scene), and switched to the passed
    // tab when already open (a data change re-runs the content)
    removeOnClose: true,
    removeOnSceneChange: true,
    data: { tab: tabId },
    content: (data) => createDialogContent((data?.tab as DebugKeyShortcutsTab) || tabId),
  });
};
