// No Node imports: the Hub's dev client (`hub/_assets/ts/_devClient.ts`) imports this, and
// `hub/tsconfig.json` checks it without Node's types. The dev files' protocol is import-free too.

/**
 * What the dev plugin (`devTools/hubPlugin.ts`) and the Hub's dev client share.
 * The plugin sends `HubDevEvent`s as the custom HMR event `aek:hub` after a rebuild that changed
 * something; the client listens on the dev server's HMR WebSocket for that event only.
 */

// The dev client's editor links post to the dev files' `open` route (p841 D8): a Hub script
// imports the engine only through its entries, where the protocol's names are internal
export {
  DEV_FILES_ROUTE_BASE,
  DEV_FILES_TOKEN_HEADER,
  DEV_FILES_TOKEN_META,
  type DevFilesErrorBody,
  type DevFilesOpenBody,
  type DevFilesOpenRequest,
} from '../../src/_engine/debug/DevFilesProtocol';

export const HUB_DEV_EVENT = 'aek:hub';

/** The `<meta name>` carrying the HMR WebSocket's path and token (`/?token=…`) */
export const HUB_DEV_META = 'aek-hub-dev';

/**
 * What a dev build writes in that meta's `content`: the plugin puts the path and token in when it
 * serves the page, so the token (new on every server start) is never on disk
 */
export const HUB_DEV_SOCKET_PLACEHOLDER = '%AEK_HUB_DEV_SOCKET%';

/**
 * What a dev build writes in the dev files' token meta (`DEV_FILES_TOKEN_META`, as the app page
 * has it): the plugin puts the dev file server's token in when it serves the page (empty with
 * `AEK_DEV_FILES=false`), so it's never on disk either
 */
export const HUB_DEV_FILES_TOKEN_PLACEHOLDER = '%AEK_DEV_FILES_TOKEN%';

/** The path Vite's own editor route answers at, which a dev page's editor link points to */
export const HUB_OPEN_IN_EDITOR_ROUTE = '/__open-in-editor';

/**
 * An editor link's file and line, from its href (`/__open-in-editor?file=<repo path>:<line>`): what
 * the dev client posts to the `open` route. Null for any other href.
 */
export const readOpenInEditorHref = (href: string): { path: string; line?: number } | null => {
  let url: URL;
  try {
    url = new URL(href, 'http://localhost');
  } catch {
    return null;
  }
  const file = url.pathname === HUB_OPEN_IN_EDITOR_ROUTE ? url.searchParams.get('file') : null;
  if (!file) return null;
  const match = /:(\d+)$/.exec(file);
  return match ? { path: file.slice(0, match.index), line: Number(match[1]) } : { path: file };
};

/**
 * The page path (`data-hub-page`) of the page served for an API page while the API docs rebuild:
 * it reloads on the `api` event, or when its own URL no longer answers with
 * `HUB_API_REBUILDING_STATUS` (the rebuild ended before its socket opened)
 */
export const HUB_API_REBUILDING_PAGE = 'api-rebuilding';
/** The rebuilding page's status: 503, so the dev client knows when its URL serves the page again */
export const HUB_API_REBUILDING_STATUS = 503;

/** The `aek:hub` event's data: what the open pages reload or swap */
export type HubDevEvent =
  /** Only the stylesheet changed: the client swaps it to `?v=<version>` without a reload */
  | { kind: 'css'; version: string }
  /** These pages' HTML changed (site paths, '' the homepage, '404'): open ones reload */
  | { kind: 'pages'; paths: string[] }
  /** The scripts or the static assets changed: every open page reloads */
  | { kind: 'all' }
  /** The API docs rebuilt, whether or not a page changed: rebuilding pages reload */
  | { kind: 'api' };
