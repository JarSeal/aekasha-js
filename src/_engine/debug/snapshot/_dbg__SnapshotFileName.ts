// The snapshot window's file names (p105 D3): a template's tokens filled in, then the characters a
// file system refuses replaced. Pure: no DOM, no engine state.

/** The template a new settings object starts from. */
export const DEFAULT_SNAPSHOT_FILE_NAME = '{scene}_{date}-{time}_{w}x{h}';

/** What a template's tokens are filled in from. */
export type SnapshotFileNameValues = {
  /** `{scene}`: the scene's id */
  scene: string;
  /** `{view}`: the active view's id */
  view: string;
  /** `{date}` (YYYY-MM-DD) and `{time}` (HH-MM-SS), in local time */
  date: Date;
  /** `{w}` */
  width: number;
  /** `{h}` */
  height: number;
  /** `{n}`: the snapshot's number in this session, from 1 */
  n: number;
};

const pad = (value: number) => String(value).padStart(2, '0');

// Windows refuses these anywhere in a name, and control characters
const REFUSED_CHARS = '<>:"/\\|?*';

/**
 * A file name without the characters a file system refuses (each one an underscore), without a
 * trailing dot or space (Windows drops them), and never empty (`snapshot`).
 */
export const sanitizeSnapshotFileName = (name: string) => {
  let result = '';
  for (const char of name) {
    result += char.charCodeAt(0) < 32 || REFUSED_CHARS.includes(char) ? '_' : char;
  }
  result = result.trim().replace(/[. ]+$/, '');
  return result || 'snapshot';
};

/**
 * Fills in a template's tokens (`{scene}`, `{view}`, `{date}`, `{time}`, `{w}`, `{h}`, `{n}`; an
 * unknown one is left as it is) and sanitizes the result. Without the extension. An empty
 * template is the default one.
 */
export const resolveSnapshotFileName = (template: string, values: SnapshotFileNameValues) => {
  const { date } = values;
  const tokens: { [token: string]: string } = {
    scene: values.scene,
    view: values.view,
    date: `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`,
    time: `${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}`,
    w: String(values.width),
    h: String(values.height),
    n: String(values.n),
  };
  const filled = (template.trim() || DEFAULT_SNAPSHOT_FILE_NAME).replace(
    /\{(\w+)\}/g,
    // Own keys only: `{constructor}` is no token
    (match, token: string) =>
      Object.prototype.hasOwnProperty.call(tokens, token) ? tokens[token] : match
  );
  return sanitizeSnapshotFileName(filled);
};
