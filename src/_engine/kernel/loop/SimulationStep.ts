// The simulation's step index (p382 Phase 4): inside an `APP_PHYSICS_STEP` system, the index of
// the fixed step about to run, for a feature that steps with the simulation without importing
// physics (animation's simulated props). `physics()` sets its source; without one there's no step.
// Set like the presentation clock: the kernel imports nothing of the feature.

let source: (() => number) | null = null;

/**
 * Sets the step index's source (`physics()`' install: `getPhysicsSubStepIndex`), or null for none.
 * @internal
 */
export const setSimulationStepSource = (stepIndex: (() => number) | null) => {
  source = stepIndex;
};

/**
 * Inside an `APP_PHYSICS_STEP` system, the index of the fixed step about to run (the steps run on
 * the current world before it), -1 outside one or without a source. The world's snapshot after
 * that step is stamped `index + 1`.
 * @internal
 */
export const getSimulationStepIndex = () => source?.() ?? -1;
