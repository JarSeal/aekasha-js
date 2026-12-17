// p383 Phase 5 (section 3)
/**
 * The animation editor's graph sandbox, the Facts a game sets (a stance, an aim, a hit's direction),
 * pure: those of a graph its character doesn't fill, what each holds (as set in the Graph tab, saved
 * by graph, else the graph's default), and how the fields show an angle.
 */
import { isPlainObject } from '../../../../debug/editors/_dbg__EditorUIState';
import { ANIM_VALUE_KIND } from '../../graph/AnimGraphSeam';
import type { AnimFactDef, AnimGraphDef } from '../../graph/AnimGraphTypes';
import { CHARACTER_FACTS } from '../../graph/CharacterFacts';

/** A Fact's value as `setAnimationFact` takes it: an `ENUM`'s its name. */
export type FactValue = number | boolean | string;
/** The Facts set, by name. */
export type FactValues = Record<string, FactValue>;

/** A Fact of a graph that its character doesn't fill. */
export type GameFact = {
  name: string;
  def: AnimFactDef;
  /** An AnimState plays it as its action: requested, not set */
  isAction: boolean;
};

/** A graph's Facts that its character doesn't fill, in the graph's order: those of another name, or
 * of a character's name with another type. */
export const listGameFacts = (graph: Pick<AnimGraphDef, 'facts' | 'layers'>): GameFact[] => {
  const actions = new Set(
    graph.layers.flatMap(({ states }) => states.map((state) => state.action ?? ''))
  );
  const filled = CHARACTER_FACTS as Readonly<Record<string, number>>;
  return Object.entries(graph.facts)
    .filter(([name, { type }]) => filled[name] !== ANIM_VALUE_KIND[type])
    .map(([name, def]) => ({ name, def, isAction: actions.has(name) }));
};

/** What a Fact holds before anything sets it. */
export const getFactDefault = (def: AnimFactDef): FactValue => {
  switch (def.type) {
    case 'NUMBER':
      return def.default ?? 0;
    case 'ENUM':
      return def.default ?? def.names[0];
    case 'BOOL':
      return def.default ?? false;
    default:
      return false;
  }
};

/** Whether a Fact takes a value (a saved one, of a graph edited since). */
const isFactValue = (def: AnimFactDef, value: unknown): value is FactValue => {
  if (def.type === 'ENUM') return def.names.includes(value as string);
  if (def.type === 'NUMBER') return Number.isFinite(value);
  return def.type === 'BOOL' && typeof value === 'boolean';
};

/** A Fact's value: the one set when the Fact takes it, else its default. */
export const getFactValue = (
  { name, def }: GameFact,
  values: FactValues | undefined
): FactValue => {
  const value = values?.[name];
  return isFactValue(def, value) ? value : getFactDefault(def);
};

/** Sets Facts of a graph, one at its default not kept.
 * @returns the values to keep, undefined for none */
export const withFactValues = (
  graph: Pick<AnimGraphDef, 'facts'>,
  values: FactValues | undefined,
  changes: FactValues
): FactValues | undefined => {
  const next = { ...values, ...changes };
  for (const [name, value] of Object.entries(next)) {
    const def = graph.facts[name];
    if (!def || !isFactValue(def, value) || value === getFactDefault(def)) delete next[name];
  }
  return Object.keys(next).length ? next : undefined;
};

/** The saved Facts by graph, each value checked when it's read (`getFactValue`). */
export const parseFactValues = (value: unknown): Record<string, FactValues> => {
  const graphs: Record<string, FactValues> = {};
  for (const [graphId, saved] of Object.entries(isPlainObject(value) ? value : {})) {
    const entries = Object.entries(isPlainObject(saved) ? saved : {}).filter(
      (entry): entry is [string, FactValue] =>
        ['number', 'boolean', 'string'].includes(typeof entry[1])
    );
    if (entries.length) graphs[graphId] = Object.fromEntries(entries);
  }
  return graphs;
};

/** Which angle a number Fact is by its name's end: the toolkit's graph, and an app's after it, hold
 * them in radians (`aimYaw`, `hitYaw`: positive left; `aimPitch`: positive up). */
export const getFactAngle = ({ name, def }: GameFact): 'yaw' | 'pitch' | null => {
  if (def.type !== 'NUMBER') return null;
  if (/(Yaw|Angle)$/.test(name)) return 'yaw';
  return name.endsWith('Pitch') ? 'pitch' : null;
};

/** Radians to degrees, to the thousandth: a field's 45 reads back as 45. */
export const toDegrees = (radians: number) => Math.round((radians * 180_000) / Math.PI) / 1000 || 0;
export const toRadians = (degrees: number) => (degrees * Math.PI) / 180;
