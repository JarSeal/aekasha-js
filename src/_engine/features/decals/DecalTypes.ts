// A placed decal's component data (p396 Phase 3, the kernel's `DECAL` key, which names this type
// with `import type`): what `createDecalEntityAsync` placed, in its target's space.
import type * as THREE from 'three/webgpu';
import type { DecalPool } from './DecalPools';
import type { DecalSource } from './DecalSources';

/** A direction or a point as plain numbers. */
export type DecalVector = { readonly x: number; readonly y: number; readonly z: number };

/**
 * A placed decal (the `DECAL` component, `createDecalEntityAsync`): its pool, its target and its
 * placement in the target's space, its source and look. Read it; change it with
 * `updateDecalEntity` (a write here rebuilds nothing).
 */
export type DecalData = {
  /** The pool drawing it: its entity is one of the pool's places, held. */
  readonly pool: DecalPool;
  /** The entity it's placed on: its patch follows that entity's surface. */
  readonly target: number;
  /** Its centre, in the target's space. */
  readonly position: DecalVector;
  /** The unit normal of its plane, in the target's space. */
  readonly normal: DecalVector;
  /** The direction its v (the source's top) points along, projected onto its plane, in the target's space. */
  readonly up: DecalVector;
  /** Radians around the normal after `up`, counter-clockwise seen from its tip. */
  readonly rotation: number;
  /** Its size in metres along u and v, or its width with the source's aspect; undefined: the source's size. */
  readonly size: number | readonly [number, number] | undefined;
  /** How far a mesh's projection reaches along the normal, metres, half each side of the centre (undefined: the decal's larger side). */
  readonly depth: number | undefined;
  /** What it shows (a list's cell drawn once, at its creation). */
  readonly source: DecalSource;
  /** Multiplied into the material's colour. */
  readonly color: THREE.ColorRepresentation;
  /** Its opacity, 0..1. */
  readonly opacity: number;
  /** Whether its patch is drawn: false while it misses its target's surface. */
  readonly isDrawn: boolean;
};
