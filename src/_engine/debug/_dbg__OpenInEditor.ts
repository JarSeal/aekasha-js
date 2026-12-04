// p841 D5: opening a repo file in the developer's editor from the debugger. The open (every failure
// a toast), the editor setting the links read (asked once, kept until the Editor folder changes
// it), and the debugger's file link. The public entry is `openInEditorAsync` in DevFiles.ts.
import { CMP } from '../ui/core/CMP';
import type { CMPHandle } from '../ui/core/CMPTypes';
import { getSvgIcon } from '../ui/core/icons/SvgIcon';
import { createButton } from '../ui/components/Button';
import { createTooltip } from '../ui/overlays/Tooltip';
import { addDebugToast } from './DebuggerGUI';
import { DevFilesError, type OpenInEditorOpts } from './DevFiles';
import type { DevFilesOpenBody, DevFilesSettingsBody } from './DevFilesProtocol';
import { _postOpenInEditor, _readDevFilesSettings } from './_dbg__DevFiles';
import styles from './DevFiles.module.scss';

/** The editor setting as the dev server resolves it, or why this page can't open files */
export type EditorState = { settings: DevFilesSettingsBody } | { unavailableReason: string };

/** Why the page can't open files, for a disabled link's tooltip */
const describeUnavailable = (err: unknown) => {
  if (!(err instanceof DevFilesError)) return `Can't open files: ${(err as Error).message}`;
  if (err.code === 'NOT_LOCAL') return 'Files open from the dev server’s machine only';
  if (err.code === 'NOT_ENABLED') return 'The dev file routes are off (AEK_DEV_FILES=false)';
  return err.message;
};

let editorState: Promise<EditorState> | null = null;
/** The links shown, each applying a new state */
const linkUpdaters = new Set<(state: EditorState) => void>();

/** The editor setting, asked once and kept: the Editor folder asks again on its mount
 * (`_refreshEditorStateAsync`) and passes on what its writes answer (`_setEditorSettings`). */
export const _getEditorStateAsync = () => {
  editorState ??= _readDevFilesSettings().then(
    (settings): EditorState => ({ settings }),
    (err: unknown): EditorState => ({ unavailableReason: describeUnavailable(err) })
  );
  return editorState;
};

const applyToLinks = (state: EditorState) => {
  for (const update of linkUpdaters) update(state);
};

/** Asks the dev server for the setting again (a hand edit of the file), and updates the links */
export const _refreshEditorStateAsync = async () => {
  editorState = null;
  const state = await _getEditorStateAsync();
  applyToLinks(state);
  return state;
};

/** The settings a `PUT settings` answered: kept, and the links updated (`OFF` hides them) */
export const _setEditorSettings = (settings: DevFilesSettingsBody) => {
  const state: EditorState = { settings };
  editorState = Promise.resolve(state);
  applyToLinks(state);
};

/** Hands an editor URL to the browser through a link's click, so the page stays */
const openEditorUrl = (url: string) => {
  const link = document.createElement('a');
  link.href = url;
  link.rel = 'noopener noreferrer';
  document.body.append(link);
  link.click();
  link.remove();
};

const describeOpenError = (err: unknown) => {
  if (!(err instanceof DevFilesError)) return (err as Error).message;
  if (err.code === 'NO_EDITOR') return `${err.message} (Debug tools → Editor)`;
  if (err.code === 'NOT_LOCAL') return 'Files open from the dev server’s machine only';
  return err.message;
};

/** `openInEditorAsync` (its JSDoc): every failure a toast, never a rejection
 * @returns the server's answer (launched, or the URL handed to the browser), null on a failure */
export const _openInEditorAsync = async (
  path: string,
  opts: OpenInEditorOpts = {}
): Promise<DevFilesOpenBody | null> => {
  try {
    const result = await _postOpenInEditor({
      path,
      line: opts.line,
      column: opts.column,
      search: opts.search,
    });
    if ('url' in result) openEditorUrl(result.url);
    if (result.searchFound === false) {
      addDebugToast({
        type: 'warning',
        title: 'Opened at line 1',
        message: `“${opts.search}” isn't in ${result.path}`,
      });
    }
    return result;
  } catch (err) {
    addDebugToast({ type: 'alert', title: `Not opened: ${path}`, message: describeOpenError(err) });
    return null;
  }
};

/** What {@link createOpenInEditorLink} makes a link from. */
export type OpenInEditorLinkProps = {
  /** The file, repo-relative */
  path: string;
  /** Opens it at the first line holding this text (an inline entry's id in its scene JSON) */
  search?: string;
  /** Opens it at this line (`search` wins) */
  line?: number;
  /** The text shown in place of the path (the path is then the tooltip) */
  label?: string;
  /** Runs before the open, which waits for it; a rejection is a toast and nothing opens (the
   * Editor folder creates a missing settings file) */
  beforeOpenAsync?: () => Promise<void>;
};

/**
 * The debugger's file link: the path (or `label`) in `code`, its tooltip the path (only while it's
 * cut, without a `label`), and an edit icon button that opens it in the editor. The button is
 * hidden while the setting is `OFF`, and disabled with the reason where the page can't open files
 * (no dev server, another device). `cmp.remove()` disposes of it.
 */
export const createOpenInEditorLink = (props: OpenInEditorLinkProps): CMPHandle => {
  let isRemoved = false;
  const shown = props.label ?? props.path;
  const root = CMP({
    tag: 'span',
    class: styles.editorLink,
    onRemoveCmp: () => {
      isRemoved = true;
      linkUpdaters.delete(update);
      tooltip.cmp.remove();
    },
  });
  const code = root.add({ tag: 'code', class: styles.editorLinkPath, text: shown });
  const tooltip = createTooltip({
    anchor: code.elem,
    text: props.path,
    onlyWhenTruncated: shown === props.path,
  });
  const button = createButton({
    label: 'Open in the editor',
    variant: 'ghost',
    size: 'sm',
    icon: getSvgIcon('edit'),
    iconOnly: true,
    focusableWhenDisabled: true,
    onClick: () => {
      button.setLoading(true);
      const before = props.beforeOpenAsync?.() ?? Promise.resolve();
      before
        .then(
          () => _openInEditorAsync(props.path, { search: props.search, line: props.line }),
          (err: unknown) => {
            addDebugToast({
              type: 'alert',
              title: `Not opened: ${props.path}`,
              message: describeOpenError(err),
            });
          }
        )
        .finally(() => {
          if (!isRemoved) button.setLoading(false);
        });
    },
  });
  root.add(button.cmp);

  const update = (state: EditorState) => {
    if (isRemoved) return;
    const isOff = 'settings' in state && state.settings.editor.mode === 'OFF';
    if (isOff) button.cmp.updateAttr({ hidden: '' });
    else button.cmp.removeAttr('hidden');
    const reason = 'unavailableReason' in state ? state.unavailableReason : null;
    button.setDisabled(reason !== null, reason ?? undefined);
  };
  linkUpdaters.add(update);
  _getEditorStateAsync().then(update, () => undefined);
  return root;
};
