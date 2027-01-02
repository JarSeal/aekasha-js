// p406 Phase 3 section 5
// The Animation section's Ragdoll folder, for an instance with a ragdoll (`createRagdollAsync`):
// its mode, whether it's active and its weight, its bodies and how many sleep, as the window's last
// update read them (`getRagdollState`), and a Draw toggle drawing its live bodies
// (`_dbg__RagdollOverlay.ts`).
import type { EntityWindowSectionContext } from '../../../debug/EntityWindowSections';
import type { PropertyGridItem } from '../../../ui/forms/PropertyGridItems';
import type { RagdollState } from '../ragdoll/RagdollTypes';
import { canDrawRagdolls, isRagdollDrawn, setRagdollDrawn } from './_dbg__RagdollOverlay';

/**
 * A ragdoll's state in a line: `VISUAL · active · weight 0.62` (`blending back` after a stop,
 * `pooled` at rest, `frozen` a dead one frozen), then `dead` and `tumble` when it is.
 * @internal
 */
export const formatRagdollState = (state: RagdollState | undefined) => {
  if (!state) return 'none';
  const phase = state.isFrozen
    ? 'frozen'
    : state.isActive
      ? 'active'
      : state.weight > 0
        ? 'blending back'
        : 'pooled';
  const dead = state.isDead ? ' · dead' : '';
  const tumble = state.isTumble ? ' · tumble' : '';
  return `${state.mode} · ${phase} · weight ${state.weight.toFixed(2)}${dead}${tumble}`;
};

/**
 * A ragdoll's bodies in a line: `14 bodies, 3 asleep` (`being made` before they exist; on a worker
 * thread their sleep isn't read).
 * @internal
 */
export const formatRagdollBodies = (state: RagdollState | undefined) => {
  if (!state) return '';
  if (!state.bodyCount) return 'being made';
  if (state.sleeping === undefined)
    return `${state.bodyCount} bodies (asleep: on MAIN_THREAD only)`;
  return `${state.bodyCount} bodies, ${state.sleeping} asleep`;
};

/**
 * The Ragdoll folder: its state and bodies (`getState`: the last update's), and the Draw toggle.
 * @internal
 */
export const getRagdollFolder = (
  ctx: EntityWindowSectionContext,
  sectionId: string,
  getState: () => RagdollState | undefined
): PropertyGridItem => {
  const canDraw = canDrawRagdolls();
  return {
    type: 'folder',
    id: `${sectionId}.ragdoll`,
    title: 'Ragdoll',
    items: [
      {
        label: 'State',
        get: () => formatRagdollState(getState()),
        kind: 'monitor',
        readonly: true,
        interval: 'refresh',
        hint: "Its mode, whether it shows (startRagdollAsync, until a stop) or lies frozen, the weight of its pose over the animation, and whether it's dead (startRagdollDeathAsync) or a tumble's (setRagdollOnTumble)",
      },
      {
        label: 'Bodies',
        get: () => formatRagdollBodies(getState()),
        kind: 'monitor',
        readonly: true,
        interval: 'refresh',
        hint: 'Its bodies, and how many the physics world has put to sleep while it shows (read on MAIN_THREAD only)',
      },
      {
        label: 'Draw',
        get: () => isRagdollDrawn(ctx.entityId),
        set: (value: unknown) => setRagdollDrawn(ctx.entityId, value === true),
        disabled: !canDraw,
        hint: canDraw
          ? 'Its live bodies while it shows: each capsule and each joint frame'
          : 'Drawing the ragdoll needs lines()',
      },
    ],
  };
};
