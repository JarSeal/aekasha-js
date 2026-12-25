// The animation LOD's tints (p388 Phase 4 section 3, the animation bench's view mode; p389:
// animationShowcase's crowd too): a colour per verdict of the LOD's gate on an animated instance,
// read from its `AnimationData.lod` (the engine's `@internal` state: a visual check of the
// engine's, as the bench's), so a crowd shows which of its characters are posed every frame, every
// 2nd or every 4th.

/** A tint per gate verdict: every frame, every 2nd, every 4th, another rate, off screen (seen in a
 * shadow or at the frustum's edge) */
export const VIEW_TINTS = {
  full: '#ece6da',
  half: '#4a9eff',
  quarter: '#ffb03a',
  other: '#ff5a5a',
  offScreen: '#c05cff',
} as const;

/** The tints by `getTintIndex` */
export const TINT_LIST = [
  VIEW_TINTS.full,
  VIEW_TINTS.half,
  VIEW_TINTS.quarter,
  VIEW_TINTS.other,
  VIEW_TINTS.offScreen,
];

/** The instance's LOD state as the tints read it (`AnimationData.lod`, the engine's) */
export type LodRead = { lod: unknown; rate: number; isOnScreen: boolean } | null | undefined;

/** Its tint's index in `TINT_LIST`: off screen, else by its rate (no LOD: every frame) */
export const getTintIndex = (state: LodRead) => {
  if (!state?.lod) return 0;
  if (!state.isOnScreen) return 4;
  return state.rate === 1 ? 0 : state.rate === 2 ? 1 : state.rate === 4 ? 2 : 3;
};
