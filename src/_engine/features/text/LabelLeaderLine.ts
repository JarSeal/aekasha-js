// The label leaders' line, in a module of its own that LabelLeaders.ts `import()`s with the first
// leader. A namespace `import()` of lines/Lines.ts would keep every export of Lines.ts in an app's
// first download (1.5 kB minified): Vite wraps a dynamic import in its preload helper, and Rollup
// can't see a destructuring through that wrapper, so it keeps the whole namespace. Here the two
// names are static imports, tree-shaken as usual; the namespace kept is this module's.
import { createLines, isLinesInstalledFor } from '../lines/Lines';
import type { LineObject } from '../lines/LineObject';
import type { LineProps } from '../lines/LineTypes';

/**
 * Makes the leaders' line, or returns null without `lines()` (logged once, naming the leaders).
 * @internal
 */
export const createLabelLeaderLine = (props: LineProps): LineObject | null =>
  isLinesInstalledFor('label leaders') ? createLines(props) : null;
