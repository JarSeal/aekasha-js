// The engine in fullscreen (p770 D13): the page's root in the full-page boot, the mount's container
// in an embed (the scope root, InputState.ts), so the HUD goes with the canvas and a host page
// never goes fullscreen whole. Browsers allow fullscreen only from a click or a key press (a
// transient activation), which is why `AppConfig.fullscreenOnFirstInput` waits for the first one.
import { lwarn } from '../../utils/Logger';
import { addInputListenerRemover, getInputScope, getInputScopeRoot } from '../input/InputState';

// The options form: Node's EventTarget (the tests) doesn't remove a listener by the boolean
const CAPTURE = { capture: true };

const getFullscreenElem = (): Element => getInputScopeRoot() ?? document.documentElement;

/**
 * Whether the browser lets the page go fullscreen: false on an iPhone (only a video can), and in
 * an iframe without `allow="fullscreen"`. An app hides its fullscreen button then.
 */
export const isFullscreenAvailable = (): boolean =>
  typeof document !== 'undefined' && !!document.fullscreenEnabled;

/**
 * Whether the engine is fullscreen: the page (the full-page boot) or the mount's container (an
 * embed). Another element in fullscreen (a host page's video) isn't.
 */
export const isFullscreen = (): boolean =>
  typeof document !== 'undefined' &&
  !!document.fullscreenElement &&
  document.fullscreenElement === getFullscreenElem();

/**
 * Puts the engine fullscreen (`true`) or back (`false`): the page in the full-page boot, the
 * mount's container in an embed, so the HUD goes with the canvas.
 * @param fullscreen whether to go fullscreen
 * @returns whether the engine is fullscreen afterwards
 * @remarks Browsers go fullscreen only from a click or a key press: call it in that event's
 * handler (or a promise it starts right away). A request without one is refused and warned
 * about. A press of Escape leaves fullscreen without the app (see {@link onFullscreenChange}).
 * @example
 * ```ts
 * import { isFullscreen, onFullscreenChange, setFullscreenAsync } from 'aekasha';
 *
 * button.addEventListener('click', () => void setFullscreenAsync(!isFullscreen()));
 * const removeListener = onFullscreenChange((on) => (button.textContent = on ? 'Exit' : 'Fullscreen'));
 * ```
 */
export const setFullscreenAsync = async (fullscreen: boolean): Promise<boolean> => {
  if (fullscreen === isFullscreen()) return fullscreen;
  if (!fullscreen) {
    await document
      .exitFullscreen()
      .catch((err: unknown) => lwarn('Leaving fullscreen failed.', err));
    return isFullscreen();
  }
  if (!isFullscreenAvailable()) {
    lwarn('Fullscreen is not available in this browser or frame.');
    return false;
  }
  await getFullscreenElem()
    .requestFullscreen()
    .catch((err: unknown) =>
      lwarn('The browser refused fullscreen: it needs a click or a key press to allow it.', err)
    );
  return isFullscreen();
};

/**
 * Toggles the engine's fullscreen ({@link setFullscreenAsync}), from a click or a key press.
 * @returns whether the engine is fullscreen afterwards
 */
export const toggleFullscreenAsync = (): Promise<boolean> => setFullscreenAsync(!isFullscreen());

/**
 * Calls `fn` on every change of the engine's fullscreen, the browser's own exit (Escape) included.
 * @param fn gets whether the engine is fullscreen now
 * @returns the remover
 */
export const onFullscreenChange = (fn: (isFullscreen: boolean) => void): (() => void) => {
  const listener = () => fn(isFullscreen());
  document.addEventListener('fullscreenchange', listener);
  return () => document.removeEventListener('fullscreenchange', listener);
};

/**
 * Goes fullscreen on the first click or key press (`AppConfig.fullscreenOnFirstInput`, the boot's):
 * a page can't go fullscreen on its own. Listens by the input scope (the window, the mount's
 * container, none) until then; an unmount removes the listeners.
 * @internal
 */
export const requestFullscreenOnFirstInput = (): void => {
  const scope = getInputScope();
  if (scope === 'NONE' || !isFullscreenAvailable()) return;
  const target: EventTarget = (scope === 'CANVAS' && getInputScopeRoot()) || window;
  const onInput = (e: Event) => {
    // Escape grants no activation (and leaves fullscreen)
    if ((e as KeyboardEvent).key === 'Escape') return;
    remove();
    void setFullscreenAsync(true);
  };
  const remove = () => {
    target.removeEventListener('pointerup', onInput, CAPTURE);
    target.removeEventListener('keydown', onInput, CAPTURE);
  };
  target.addEventListener('pointerup', onInput, CAPTURE);
  target.addEventListener('keydown', onInput, CAPTURE);
  addInputListenerRemover(remove);
};
