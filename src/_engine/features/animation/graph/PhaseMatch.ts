// Phase matching (p385 L30): an AnimState whose `match` is a phase plays its one clip (`ONCE`) at
// the phase its value gives, 0-1, each frame: a transition clip following a blend the game owns (a
// crouch's enter at the character's `crouchBlend`), forward or back.
// - The entry: a fresh one starts at the value (a seek, so the notifies it skips aren't told); one
//   fading back in goes on from where it is, as every AnimState does.
// - The frame: in the layer's advance, after the phases advance and before their clips' events are
//   queued, each active phase-matched AnimState's phase is set from its value. Moving back, its
//   phase before is set too, so nothing is told (no notify and no end) for a phase going back.
// Its value slot is a Fact's, a Var's or an expression's, worked out before the rows run. No double
// crosses a call (V8 boxes one a call doesn't inline).
import type { AnimGraphInstance, AnimLayerInstance } from './AnimGraphSeam';

/**
 * Places a freshly entered phase-matched AnimState (the layer's top) at its value's phase.
 * @internal
 */
export const startPhaseMatch = (instance: AnimGraphInstance, layer: AnimLayerInstance) => {
  const top = layer.activeCount - 1;
  const slot = layer.layer.states[layer.activeStates[top]].phaseSlot;
  if (slot < 0) return;
  const value = instance.values[slot];
  // NaN reads 0
  layer.activePhases[top] = value > 0 ? (value < 1 ? value : 1) : 0;
};

/**
 * Sets each active phase-matched AnimState's phase from its value (after the layer's phases
 * advance), its phase before with it when it goes back: only a forward move tells its notifies.
 * @internal
 */
export const advancePhaseMatches = (
  instance: AnimGraphInstance,
  layer: AnimLayerInstance,
  phasesBefore: Float64Array
) => {
  const { activeStates, activePhases } = layer;
  const { states } = layer.layer;
  const { values } = instance;
  for (let k = 0; k < layer.activeCount; k++) {
    const slot = states[activeStates[k]].phaseSlot;
    if (slot < 0) continue;
    const value = values[slot];
    const phase = value > 0 ? (value < 1 ? value : 1) : 0;
    activePhases[k] = phase;
    if (phase < phasesBefore[k]) phasesBefore[k] = phase;
  }
};
