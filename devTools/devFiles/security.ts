import { randomBytes, timingSafeEqual } from 'crypto';
import type { IncomingMessage } from 'http';
import { getHostAndOriginError, isLoopbackAddress, type RequestCheckOpts } from '../hostCheck';
import { DevFilesError } from './http';
import { DEV_FILES_TOKEN_HEADER } from '../../src/_engine/debug/DevFilesProtocol';

/**
 * The checks a request passes before a route runs (p342 §2.2). Two threats: another device on
 * the LAN (every `dev*` script serves with `--host`), and any website open in the developer's
 * browser. A simple cross-origin POST is sent without a preflight, and a DNS-rebinding page is
 * even same-origin, so:
 * - the token (per server start, in `index.html`) keeps out a cross-origin page: it can't read
 *   the HTML, and the custom header forces a preflight that gets no CORS answer;
 * - the Host check keeps out a rebound page, which can read the token;
 * - the remote address check keeps out the LAN unless it's allowed. A request that came through
 *   a proxy (a localhost tunnel: ngrok, VS Code's port forwarding) arrives on a loopback socket
 *   too, so one carrying a proxy header isn't local (p619 §1.4 F4).
 * Vite's own host check runs after these routes (configureServer's middlewares come first), and
 * not at all under HTTPS, so it doesn't cover them. Vite's `/__open-in-editor` gets a guard of
 * its own here (`checkOpenInEditorRequest`).
 */

export const createDevFilesToken = () => randomBytes(32).toString('hex');

/** BAD_HOST and BAD_ORIGIN, for every route (`hostCheck.ts`) */
export const checkHostAndOrigin = (req: IncomingMessage, opts: RequestCheckOpts) => {
  const error = getHostAndOriginError(req, opts);
  if (error) throw new DevFilesError(error.code, error.message);
};

/** The headers a proxy or tunnel adds: their request came from somewhere else */
const PROXY_HEADERS = ['forwarded', 'x-forwarded-for', 'x-forwarded-host', 'x-real-ip', 'via'];

/**
 * A request from this machine: on a loopback socket, and without a proxy header (a tunnel to
 * localhost forwards other machines' requests on a loopback socket)
 */
export const isLocalRequest = (req: IncomingMessage) =>
  isLoopbackAddress(req.socket.remoteAddress) &&
  !PROXY_HEADERS.some((header) => req.headers[header] !== undefined);

/**
 * Vite's own `/__open-in-editor` (launch-editor's middleware, registered after the plugins'): it
 * launches a process on this machine for any `file`, with no token (Vite's error overlay calls it)
 * and no local check (p841 D4)
 */
const VITE_OPEN_IN_EDITOR_PATH = /\/__open-in-editor(?:[/.]|$)/;

/**
 * Whether a request URL reaches Vite's `/__open-in-editor`. connect matches a route without case
 * on `parseurl`'s pathname, bordered by "/", "." or its end, and that pathname is found in an
 * absolute-form target (`http://host/__open-in-editor`) and starts "/" for a leading "\". So this
 * finds the route anywhere in the path: it matches more than Vite's does, which only guards more.
 */
export const isViteOpenInEditorUrl = (url: string | undefined) =>
  VITE_OPEN_IN_EDITOR_PATH.test(
    (url ?? '').split(/[?#]/, 1)[0].replaceAll('\\', '/').toLowerCase()
  );

/** The `Sec-Fetch-Site` values of a request the page itself or the user sent */
const OWN_FETCH_SITES = ['same-origin', 'none'];

/**
 * BAD_HOST, BAD_ORIGIN and NOT_LOCAL for Vite's `/__open-in-editor` (p841 D4). It takes no token
 * (Vite's overlay can't send one), so on top of the Host and Origin check it refuses:
 * - any request that isn't local, even with `AEK_DEV_FILES_LAN=true`;
 * - a request the browser marks as another site's (`Sec-Fetch-Site`): an `<img>` or a no-cors
 *   `fetch` on any website sends a GET without an `Origin`, which the Origin check can't see.
 *   Only a request without the header (not a browser's, or a browser too old to send it) passes
 *   on the other checks alone.
 */
export const checkOpenInEditorRequest = (req: IncomingMessage, opts: RequestCheckOpts) => {
  checkHostAndOrigin(req, opts);
  if (!isLocalRequest(req)) {
    throw new DevFilesError(
      'NOT_LOCAL',
      'Opening files in the editor takes requests from this machine only, not through a proxy or tunnel'
    );
  }
  const site = req.headers['sec-fetch-site'];
  if (typeof site === 'string' && !OWN_FETCH_SITES.includes(site.toLowerCase())) {
    throw new DevFilesError(
      'BAD_ORIGIN',
      `A ${site} request can't open files in the editor (Sec-Fetch-Site)`
    );
  }
};

/** NOT_LOCAL and BAD_TOKEN, for every route but `status` */
export const checkDeviceAndToken = (
  req: IncomingMessage,
  opts: { token: string; isLANAllowed: boolean }
) => {
  if (!opts.isLANAllowed && !isLocalRequest(req)) {
    throw new DevFilesError(
      'NOT_LOCAL',
      'Dev files take requests from this machine only, not through a proxy or tunnel (AEK_DEV_FILES_LAN=true allows the LAN)'
    );
  }
  const header = req.headers[DEV_FILES_TOKEN_HEADER];
  const given = Buffer.from(typeof header === 'string' ? header : '');
  const expected = Buffer.from(opts.token);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    throw new DevFilesError(
      'BAD_TOKEN',
      `The ${DEV_FILES_TOKEN_HEADER} header is missing or wrong`
    );
  }
};
