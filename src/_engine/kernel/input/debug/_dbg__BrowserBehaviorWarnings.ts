// The debug env's warnings for the browser behaviours an app prevents but a page can't (p770 D4):
// a `NO` entry, a `KEYBOARD_LOCK` one without `browserKeyboardLock`, and the keyboard lock outside
// Chromium. Each once per page load (the check scene's toggles start the prevention again).
import { llog, lwarn } from '../../../utils/Logger';
import {
  BROWSER_BEHAVIORS,
  getBrowserBehaviorBlockable,
  isBrowserBehaviorOnPlatform,
  type BrowserBehaviorId,
  type BrowserFamily,
  type BrowserPlatform,
} from '../BrowserBehaviors';
import { BROWSER_BEHAVIOR_NOTES } from './_dbg__BrowserBehaviorNotes';

const warned = new Set<string>();

const warnOnce = (key: string, log: typeof lwarn, ...data: unknown[]) => {
  if (warned.has(key)) return;
  warned.add(key);
  log(...data);
};

const describe = (id: BrowserBehaviorId) => {
  const { platforms } = BROWSER_BEHAVIORS[id];
  const on = platforms === 'ALL' ? 'every platform' : platforms.join(', ');
  return `"${id}" (${BROWSER_BEHAVIOR_NOTES[id].behavior}; ${on})`;
};

/**
 * Warns about the prevented behaviours this browser keeps whatever the page does.
 * @internal
 */
export const warnBrowserBehaviors = ({
  prevented,
  platform,
  family,
  keyboardLock,
}: {
  prevented: readonly BrowserBehaviorId[];
  platform: BrowserPlatform;
  family: BrowserFamily;
  keyboardLock: boolean;
}): void => {
  let hasLockEntry = false;
  for (const id of prevented) {
    if (!isBrowserBehaviorOnPlatform(id, platform)) continue;
    // Chromium's value: Firefox's and Safari's entries say what they do without the lock
    if (getBrowserBehaviorBlockable(id, 'CHROMIUM', platform) === 'KEYBOARD_LOCK') {
      hasLockEntry = true;
    }
    const blockable = getBrowserBehaviorBlockable(id, family, platform);
    if (blockable === 'NO') {
      const shell =
        BROWSER_BEHAVIORS[id].shell === 'NO'
          ? 'The OS keeps it: a desktop shell (Electron) cannot block it either.'
          : "A desktop shell (Electron) can block it: see the Hub's Input page, Desktop shells.";
      warnOnce(
        `NO:${id}`,
        lwarn,
        `defaultBrowserBehavior: ${describe(id)} is set to false, but a page cannot prevent it in this browser (${family}, ${platform}). ${shell}`
      );
    } else if (blockable === 'KEYBOARD_LOCK') {
      if (!keyboardLock) {
        warnOnce(
          `LOCK:${id}`,
          lwarn,
          `defaultBrowserBehavior: ${describe(id)} is set to false, but the browser keeps it unless the page is fullscreen with the keyboard lock: set AppConfig.browserKeyboardLock to true (Chromium only).`
        );
      }
    }
  }
  if (keyboardLock && hasLockEntry && family !== 'CHROMIUM') {
    warnOnce(
      'LOCK_API',
      llog,
      `browserKeyboardLock: the Keyboard Lock API is Chromium only, so in this browser (${family}) a tab or window key is prevented only where a page can prevent it on its own.`
    );
  }
};
