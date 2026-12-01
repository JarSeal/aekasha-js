// p398 D1: placing a material decal with the pointer, on the editor's stage (a raycast's UV) and on
// the Decals tab's UV panel (the panel's own UV): a press places the active decal's centre, Shift +
// drag scales it, Alt + drag turns it. On the stage a plain drag stays the orbit camera's: the
// centre is placed by a click (a press released within a few pixels); Shift and Alt presses are
// taken before the camera's controls see them.
import type { MaterialDecalJSON } from './_dbg__MaterialDecalEdits';

/** The fields a gesture writes. */
export type DecalGestureField = 'center' | 'size' | 'rotation';

/** How the gestures place a decal. */
export type DecalGestureOpts = {
  /** The element the pointer presses: the stage's canvas, or the UV panel's. */
  elem: HTMLElement;
  /** The UV under a pointer event in the active decal's set, null off the surface. */
  getUvAt: (e: PointerEvent) => [number, number] | null;
  /** The active decal, null for none (no gesture: every press goes on). */
  getDecal: () => MaterialDecalJSON | null;
  /** Writes a field of the active decal (`last` at a gesture's end). */
  edit: (field: DecalGestureField, value: unknown, last: boolean) => void;
  /** A plain press places at once and a drag moves it (the UV panel), not a click alone. */
  placeOnPress: boolean;
};

/** A press released within this many px is a click */
const CLICK_SLOP_PX = 4;
/** Size × e^(px × this) while Shift-dragging right */
const SCALE_PER_PX = 0.01;
/** Radians per px while Alt-dragging (right: clockwise, as a knob) */
const TURN_PER_PX = 0.01;

const round = (n: number) => Math.round(n * 10000) / 10000;

type Gesture = {
  pointerId: number;
  mode: 'CLICK' | 'MOVE' | 'SCALE' | 'TURN';
  x: number;
  y: number;
  size: [number, number];
  rotation: number;
  moved: boolean;
  /** The last value written, written again with `last` at the end */
  value: unknown;
};

/**
 * Adds the placing gestures to an element.
 * @returns the remover
 */
export const addDecalPlaceGestures = ({
  elem,
  getUvAt,
  getDecal,
  edit,
  placeOnPress,
}: DecalGestureOpts) => {
  let gesture: Gesture | null = null;

  const write = (field: DecalGestureField, value: unknown) => {
    if (!gesture) return;
    gesture.value = value;
    edit(field, value, false);
  };

  const take = (e: PointerEvent) => {
    // Before the orbit controls' own listener on the element
    e.stopImmediatePropagation();
    e.preventDefault();
    elem.setPointerCapture(e.pointerId);
  };

  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0 || gesture) return;
    const decal = getDecal();
    if (!decal) return;
    const mode = e.shiftKey ? 'SCALE' : e.altKey ? 'TURN' : placeOnPress ? 'MOVE' : 'CLICK';
    gesture = {
      pointerId: e.pointerId,
      mode,
      x: e.clientX,
      y: e.clientY,
      size: [decal.uv.size[0], decal.uv.size[1]],
      rotation: decal.uv.rotation ?? 0,
      moved: false,
      value: undefined,
    };
    if (mode === 'CLICK') return;
    take(e);
    if (mode === 'MOVE') {
      const uv = getUvAt(e);
      if (uv) write('center', [round(uv[0]), round(uv[1])]);
    }
  };

  const onPointerMove = (e: PointerEvent) => {
    if (!gesture || e.pointerId !== gesture.pointerId) return;
    const dx = e.clientX - gesture.x;
    const dy = e.clientY - gesture.y;
    if (Math.hypot(dx, dy) > CLICK_SLOP_PX) gesture.moved = true;
    switch (gesture.mode) {
      case 'SCALE': {
        const f = Math.exp(dx * SCALE_PER_PX);
        write('size', [
          Math.max(0.001, round(gesture.size[0] * f)),
          Math.max(0.001, round(gesture.size[1] * f)),
        ]);
        break;
      }
      case 'TURN':
        write('rotation', round(gesture.rotation - dx * TURN_PER_PX));
        break;
      case 'MOVE': {
        const uv = getUvAt(e);
        if (uv) write('center', [round(uv[0]), round(uv[1])]);
        break;
      }
    }
  };

  const end = (e: PointerEvent, isCancel: boolean) => {
    if (!gesture || e.pointerId !== gesture.pointerId) return;
    const { mode, moved, value } = gesture;
    gesture = null;
    if (elem.hasPointerCapture(e.pointerId)) elem.releasePointerCapture(e.pointerId);
    if (mode === 'CLICK') {
      if (moved || isCancel) return;
      const uv = getUvAt(e);
      if (uv) edit('center', [round(uv[0]), round(uv[1])], true);
      return;
    }
    if (value === undefined) return;
    edit(mode === 'SCALE' ? 'size' : mode === 'TURN' ? 'rotation' : 'center', value, true);
  };
  const onPointerUp = (e: PointerEvent) => end(e, false);
  const onPointerCancel = (e: PointerEvent) => end(e, true);

  const options = { capture: true };
  elem.addEventListener('pointerdown', onPointerDown, options);
  elem.addEventListener('pointermove', onPointerMove, options);
  elem.addEventListener('pointerup', onPointerUp, options);
  elem.addEventListener('pointercancel', onPointerCancel, options);
  elem.addEventListener('lostpointercapture', onPointerCancel, options);
  return () => {
    elem.removeEventListener('pointerdown', onPointerDown, options);
    elem.removeEventListener('pointermove', onPointerMove, options);
    elem.removeEventListener('pointerup', onPointerUp, options);
    elem.removeEventListener('pointercancel', onPointerCancel, options);
    elem.removeEventListener('lostpointercapture', onPointerCancel, options);
  };
};
