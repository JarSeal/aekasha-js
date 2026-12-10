// The animation graph's public calls (p384 Phase 2). Small, on the entry: the compile and the
// evaluator are the graph runtime's lazy chunk.
import type { AnimGraphDef, AnimLayerDef, AnimStateDef, AnimTransitionDef } from './AnimGraphTypes';

/** The AnimState names of a layer's definition */
type StateName<L> = L extends { readonly states: readonly (infer S)[] }
  ? S extends { readonly name: infer N extends string }
    ? N
    : never
  : never;

/** A layer whose `entry`, rows and `onEnter` name only its AnimStates, the graph's Vars and masks */
type CheckedLayer<L, V extends string, M extends string> = Omit<
  AnimLayerDef,
  'entry' | 'mask' | 'states' | 'transitions'
> & {
  readonly entry: StateName<L>;
  readonly mask?: M;
  readonly states: readonly (Omit<AnimStateDef, 'onEnter'> & {
    readonly onEnter?: Readonly<Partial<Record<V, number | boolean>>>;
  })[];
  readonly transitions?: readonly (Omit<AnimTransitionDef, 'from' | 'to'> & {
    readonly from: StateName<L> | '*';
    readonly to: StateName<L>;
  })[];
};

/** Each layer checked (a mapped type over a type parameter keeps a tuple a tuple) */
type CheckedLayers<Ls, V extends string, M extends string> = {
  readonly [K in keyof Ls]: CheckedLayer<Ls[K], V, M>;
};

/**
 * An animation graph's definition, typed: a layer's `entry` and its rows' `from` and `to` must
 * name its AnimStates, `mask` one of the graph's Bone masks and `onEnter` its Vars, checked by the
 * compiler. Returns the definition as given; it's checked whole when an instance takes it.
 * @template T the definition
 * @example
 * ```ts
 * import { defineAnimGraph } from 'aekasha/animation';
 *
 * const graph = defineAnimGraph({
 *   facts: { speed: { type: 'NUMBER' }, isGrounded: { type: 'BOOL', default: true } },
 *   layers: [
 *     {
 *       name: 'base',
 *       entry: 'idle',
 *       states: [
 *         { name: 'idle', motion: { slot: 'idle' } },
 *         {
 *           name: 'move',
 *           motion: {
 *             blend1D: {
 *               x: 'speed',
 *               points: [
 *                 { slot: 'walk', at: 1.4 },
 *                 { slot: 'run', at: 4 },
 *               ],
 *             },
 *           },
 *         },
 *       ],
 *       transitions: [
 *         { from: 'idle', to: 'move', when: 'speed > 0.2', duration: 0.2 },
 *         { from: 'move', to: 'idle', when: 'speed < 0.1', duration: 0.25 },
 *       ],
 *     },
 *   ],
 * });
 * ```
 */
export const defineAnimGraph = <const T extends AnimGraphDef>(
  graph: T & {
    readonly layers: CheckedLayers<
      T['layers'],
      keyof NonNullable<T['vars']> & string,
      keyof NonNullable<T['masks']> & string
    >;
  }
): T => graph;
