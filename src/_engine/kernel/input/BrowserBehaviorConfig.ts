// The app's choice of the browser's own key and mouse behaviours (p770 D2): the config's types and
// its resolver. Its own tiny module without the catalogue (BrowserBehaviors.ts), so the boot reads
// the config and imports the prevention only when something resolves to false (D6).
import type { BrowserBehaviorId } from './BrowserBehaviors';

/**
 * The mode a {@link BrowserBehaviorSetting} is read for: `debug` in the debug env (`?isDebug=true`),
 * `prodTest` in production test mode (`?isProdTest=true`), `prod` otherwise.
 */
export type BrowserBehaviorMode = 'prod' | 'prodTest' | 'debug';

/**
 * Whether a browser behaviour stays: `true` keeps it, `false` makes the engine prevent it. The
 * object form sets each mode on its own, and a mode left out keeps it.
 * @remarks `true` never takes back a default that something else prevents (a debug key, an active
 * action map's bound key, a UI kit control), and a key whose target is a text field is never
 * prevented.
 */
export type BrowserBehaviorSetting =
  | boolean
  | {
      /** Production, and a production build (default true) */
      prod?: boolean;
      /** Production test mode, `?isProdTest=true` (default true) */
      prodTest?: boolean;
      /** The debug env, `?isDebug=true` (default true) */
      debug?: boolean;
    };

/**
 * `AppConfig.defaultBrowserBehavior`: which of the browser's built-in key and mouse behaviours the
 * app keeps, by behaviour id (`F5`, `MOD_R`, `RIGHT_CLICK_CANVAS`, `MOD_WHEEL_ZOOM`, …). An id left
 * out keeps the browser's behaviour, so an empty object (or none) changes nothing.
 * @example
 * ```ts
 * import type { DefaultBrowserBehaviorConfig } from 'aekasha';
 *
 * const defaultBrowserBehavior: DefaultBrowserBehaviorConfig = {
 *   RIGHT_CLICK_CANVAS: false,
 *   MOD_WHEEL_ZOOM: false,
 *   TOUCH_PINCH_ZOOM: false,
 *   F5: { prod: false }, // reload stays in the debug env and prod test mode
 * };
 * ```
 */
export type DefaultBrowserBehaviorConfig = {
  [id in BrowserBehaviorId]?: BrowserBehaviorSetting;
};

/**
 * The browser behaviours a config prevents in a mode: the ids whose setting resolves to `false`,
 * in the config's order. A pure function: the boot's, and a desktop shell's (an Electron main
 * process blocking the keys a page can't, from the same config).
 * @param config the app's `defaultBrowserBehavior`
 * @param mode the mode to read the settings for
 * @returns the ids the engine prevents in that mode (empty when it prevents nothing)
 * @example
 * ```ts
 * import { resolveBrowserBehavior } from 'aekasha';
 *
 * resolveBrowserBehavior({ F5: { prod: false }, MOD_P: false }, 'prod'); // ['F5', 'MOD_P']
 * resolveBrowserBehavior({ F5: { prod: false }, MOD_P: false }, 'debug'); // ['MOD_P']
 * ```
 */
export const resolveBrowserBehavior = (
  config: DefaultBrowserBehaviorConfig | undefined,
  mode: BrowserBehaviorMode
): BrowserBehaviorId[] => {
  const prevented: BrowserBehaviorId[] = [];
  if (!config) return prevented;
  for (const id of Object.keys(config) as BrowserBehaviorId[]) {
    const setting = config[id];
    const keep = typeof setting === 'object' ? setting[mode] ?? true : setting ?? true;
    if (!keep) prevented.push(id);
  }
  return prevented;
};
