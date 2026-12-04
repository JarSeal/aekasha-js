// The snapshot window's framing guide (p105 D8): while the window is open and the snapshot's
// aspect isn't the canvas's, a layer over the canvas shows its frame. A narrower snapshot dims the
// canvas outside its frame; a wider one marks the canvas's sides, which it shows more beyond. The
// camera keeps its vertical extent, so the frame is always the canvas's height. The layer isn't
// kept in editor views (Views.ts hides it there), and it's off while another camera than the one
// the canvas shows is picked: the canvas shows nothing of that frame.
import { getHUDRootCMP } from '../../ui/core/HUD';
import { getDebuggerRootProps } from '../../ui/overlays/DebuggerRoot';
import { getSnapshotFraming } from './_dbg__SnapshotSettings';
import {
  getCanvasSize,
  getPickedCamera,
  getUsedSettings,
  getUsedSize,
} from './_dbg__SnapshotState';
import styles from './SnapshotWindow.module.scss';

/** Why the guide shows nothing though it's on, or '' (the window's note under its toggle). */
export const getFramingGuideNote = () =>
  getUsedSettings().framingGuide && getPickedCamera()
    ? 'The canvas doesn’t show the picked camera: no guide.'
    : '';

/** The framing guide's layer, made with the window's content and removed with it. */
export type SnapshotFramingGuide = {
  /** Reads the settings and the canvas again (the window's refresh), writing only a change */
  sync: () => void;
  remove: () => void;
};

/** Makes the guide's layer (hidden until its first `sync`). */
export const createSnapshotFramingGuide = (): SnapshotFramingGuide => {
  // A debugger root, so its label follows the debugger's theme
  const rootProps = getDebuggerRootProps();
  const layer = getHUDRootCMP().add({
    ...rootProps,
    class: styles.framingGuide,
    attr: { ...rootProps.attr, hidden: '', 'aria-hidden': 'true' },
    // First in the HUD root, under the windows and the debug tools
    prepend: true,
  });
  const frame = layer.add({ class: styles.framingFrame });
  const sides = layer.add({ class: styles.framingSides });
  const label = layer.add({ class: styles.framingLabel });

  // The text written last: what the layer shows, as one key
  let shown = '';
  const sync = () => {
    const size = getUsedSize();
    const framing = getSnapshotFraming(size, getCanvasSize());
    const isShown = getUsedSettings().framingGuide && !getPickedCamera() && framing.kind !== 'SAME';
    const sizeText = `${size.width} × ${size.height}`;
    const text = !isShown
      ? ''
      : framing.kind === 'NARROWER'
        ? `Snapshot ${sizeText}`
        : `Snapshot ${sizeText}, wider than the canvas: about ${Math.round(framing.sideShare * 100)}% of its width more at each side`;
    // The width share changes the frame without changing the text
    const key = framing.kind === 'NARROWER' ? `${text}|${framing.widthShare}` : text;
    if (key === shown) return;
    shown = key;
    if (!isShown) {
      layer.elem.setAttribute('hidden', '');
      return;
    }
    layer.elem.removeAttribute('hidden');
    frame.elem.hidden = framing.kind !== 'NARROWER';
    sides.elem.hidden = framing.kind !== 'WIDER';
    if (framing.kind === 'NARROWER') frame.elem.style.width = `${framing.widthShare * 100}%`;
    label.elem.textContent = text;
  };

  return { sync, remove: () => void layer.remove() };
};
