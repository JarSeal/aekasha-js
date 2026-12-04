import {
  DEV_FILES_ROUTE_BASE,
  DEV_FILES_TOKEN_HEADER,
  DEV_FILES_TOKEN_META,
  HUB_API_REBUILDING_PAGE,
  HUB_API_REBUILDING_STATUS,
  HUB_DEV_EVENT,
  HUB_DEV_META,
  readOpenInEditorHref,
  type DevFilesErrorBody,
  type DevFilesOpenBody,
  type DevFilesOpenRequest,
  type HubDevEvent,
} from '../../../devTools/hub/devProtocol';

/**
 * The Hub's dev client: in dev builds only, as `_assets/hub-dev.js`. It refreshes
 * the page when the dev plugin (`devTools/hubPlugin.ts`) rebuilt something it shows, and opens a
 * source link's file in the editor.
 *
 * It opens its own socket to the dev server's HMR WebSocket and reads only `aek:hub`, instead of
 * importing `/@vite/client`: that one obeys every `full-reload` (the scene gatherer sends one per
 * gather) and shows the app's error overlay, so the Hub would reload on every scene save.
 */

const POLL_MS = 1000;

const socketPath = document.querySelector<HTMLMetaElement>(`meta[name="${HUB_DEV_META}"]`)?.content;
const socketUrl = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${socketPath}`;
const pagePath = document.body.dataset.hubPage ?? '';
/** Served for an API page while the API docs rebuild, at that page's URL */
const isApiRebuildingPage = pagePath === HUB_API_REBUILDING_PAGE;

/** The stylesheet at its new version, the old one removed once the new one has loaded */
const swapStyles = (version: string) => {
  for (const link of document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')) {
    const url = new URL(link.href);
    if (!url.pathname.endsWith('/_assets/hub.css')) continue;
    url.searchParams.set('v', version);
    const next = link.cloneNode() as HTMLLinkElement;
    next.href = url.href;
    next.addEventListener('load', () => link.remove(), { once: true });
    next.addEventListener('error', () => next.remove(), { once: true });
    link.after(next);
  }
};

const handleEvent = (event: HubDevEvent) => {
  if (event.kind === 'api') {
    if (isApiRebuildingPage) location.reload();
  } else if (event.kind === 'css') swapStyles(event.version);
  // The 404 page reloads on any page change: the page it stands in for may exist now
  else if (event.kind === 'all' || pagePath === '404' || event.paths.includes(pagePath)) {
    location.reload();
  }
};

/** Vite's own wait for a restarted server: a `vite-ping` socket opens once it's back */
const reloadWhenServerIsBack = () => {
  const ping = () => {
    const socket = new WebSocket(socketUrl, 'vite-ping');
    socket.addEventListener('open', () => location.reload(), { once: true });
    socket.addEventListener('error', () => setTimeout(ping, POLL_MS), { once: true });
  };
  ping();
};

const connect = () => {
  const socket = new WebSocket(socketUrl, 'vite-hmr');
  let isOpen = false;
  socket.addEventListener('open', () => {
    isOpen = true;
    // The rebuild may have ended before the socket opened: its `api` event is gone then
    if (isApiRebuildingPage) {
      void fetch(location.href, { method: 'HEAD', cache: 'no-store' }).then(
        (res) => res.status !== HUB_API_REBUILDING_STATUS && location.reload(),
        () => {} // The server is gone: the close handler waits for it
      );
    }
  });
  socket.addEventListener('message', ({ data }) => {
    try {
      const message = JSON.parse(String(data)) as { type?: string; event?: string; data?: unknown };
      if (message.type === 'custom' && message.event === HUB_DEV_EVENT) {
        handleEvent(message.data as HubDevEvent);
      }
    } catch {
      // Not a message of ours
    }
  });
  // A restart (a devTools/ or hub.config.ts change) makes a new token: reload for it
  socket.addEventListener('close', () => isOpen && reloadWhenServerIsBack());
};

// The plugin leaves the path empty when the dev server has no WebSocket (`server.ws: false`)
if (socketPath) connect();

// --- Source links (p841 D8) ---

/** Why a file didn't open, for its toast */
const describeOpenError = ({ error }: DevFilesErrorBody) => {
  if (error.code === 'NO_EDITOR') return `${error.message} (the app’s Debug tools → Editor)`;
  if (error.code === 'NOT_LOCAL') return 'Files open from the dev server’s machine only';
  return error.message;
};

const showOpenError = (path: string, message: string) => {
  import('./_devToasts')
    .then(({ addDevToast }) =>
      addDevToast({ type: 'alert', title: `Not opened: ${path}`, message })
    )
    // eslint-disable-next-line no-console -- the toasts' chunk didn't load: the page has nowhere else to show it
    .catch(() => console.warn(`[Hub] Not opened: ${path}: ${message}`));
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

/** The file opened as the app's debugger opens one: the dev files' `open` route, which launches the
 * editor on the server or answers the URL the browser opens (the developer's setting) */
const openInEditorAsync = async (request: DevFilesOpenRequest) => {
  const token = document.querySelector<HTMLMetaElement>(
    `meta[name="${DEV_FILES_TOKEN_META}"]`
  )?.content;
  let res: Response;
  try {
    res = await fetch(`${DEV_FILES_ROUTE_BASE}open`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { [DEV_FILES_TOKEN_HEADER]: token } : {}),
      },
      body: JSON.stringify(request),
    });
  } catch {
    showOpenError(request.path, 'The dev server didn’t answer');
    return;
  }
  const body = (await res.json().catch(() => null)) as DevFilesOpenBody | DevFilesErrorBody | null;
  if (!res.ok || !body || 'error' in body) {
    showOpenError(
      request.path,
      body && 'error' in body ? describeOpenError(body) : `The dev server answered ${res.status}`
    );
    return;
  }
  if ('url' in body) openEditorUrl(body.url);
};

// A plain click posts the link's file and line; a modified one (a new tab) follows the href to
// Vite's `/__open-in-editor`, which the dev files plugin answers on the server
document.addEventListener('click', (e) => {
  const link = (e.target as Element | null)?.closest<HTMLAnchorElement>(
    'a[data-hub-open-in-editor]'
  );
  if (!link || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const target = readOpenInEditorHref(link.getAttribute('href') ?? '');
  if (!target) return;
  e.preventDefault();
  void openInEditorAsync(target);
});
