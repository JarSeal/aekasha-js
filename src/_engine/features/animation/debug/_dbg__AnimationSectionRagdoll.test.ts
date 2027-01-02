import { expect, test } from 'vitest';
import { formatRagdollBodies, formatRagdollState } from './_dbg__AnimationSectionRagdoll';

// p406 Phase 3 section 5: the Ragdoll folder's lines

const state = {
  mode: 'VISUAL' as const,
  bodyCount: 14,
  sleeping: 3,
  isDead: false,
  isFrozen: false,
  isTumble: false,
};

test("a ragdoll's state: active, blending back after a stop, pooled", () => {
  expect(formatRagdollState(undefined)).toBe('none');
  expect(formatRagdollState({ ...state, isActive: true, weight: 0.625 })).toBe(
    'VISUAL · active · weight 0.63'
  );
  expect(formatRagdollState({ ...state, isActive: false, weight: 0.4 })).toBe(
    'VISUAL · blending back · weight 0.40'
  );
  expect(formatRagdollState({ ...state, mode: 'SIMULATED', isActive: false, weight: 0 })).toBe(
    'SIMULATED · pooled · weight 0.00'
  );
});

test("a ragdoll's state: dead, frozen, a tumble's (p406 Phase 5)", () => {
  expect(formatRagdollState({ ...state, isActive: true, weight: 1, isDead: true })).toBe(
    'VISUAL · active · weight 1.00 · dead'
  );
  expect(
    formatRagdollState({ ...state, isActive: false, weight: 1, isDead: true, isFrozen: true })
  ).toBe('VISUAL · frozen · weight 1.00 · dead');
  expect(formatRagdollState({ ...state, isActive: true, weight: 1, isTumble: true })).toBe(
    'VISUAL · active · weight 1.00 · tumble'
  );
});

test("a ragdoll's bodies: made, or being made", () => {
  expect(formatRagdollBodies({ ...state, isActive: false, weight: 0 })).toBe('14 bodies, 3 asleep');
  expect(formatRagdollBodies({ ...state, bodyCount: 0, isActive: true, weight: 0 })).toBe(
    'being made'
  );
  expect(formatRagdollBodies({ ...state, sleeping: undefined, isActive: true, weight: 1 })).toBe(
    '14 bodies (asleep: on MAIN_THREAD only)'
  );
});
