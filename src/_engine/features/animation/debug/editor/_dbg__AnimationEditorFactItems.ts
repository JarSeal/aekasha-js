// p383 Phase 5 (section 3)
/**
 * The animation editor's Graph tab, its Game's Facts folder: a field for each Fact of the graph that
 * its character doesn't fill, by its type (a yaw and a pitch of one name as a pad, an angle in
 * degrees). A `TRIGGER` is a button, but the ones an AnimState plays as its action: those are
 * requested in the state's Actions folder.
 */
import { getNoteItem } from '../../../../debug/_dbg__DebugWindowGrid';
import type {
  PropertyGridFolderItem,
  PropertyGridItem,
} from '../../../../ui/forms/PropertyGridItems';
import type { AnimGraphDef } from '../../graph/AnimGraphTypes';
import {
  type FactValue,
  type FactValues,
  type GameFact,
  getFactAngle,
  getFactDefault,
  getFactValue,
  listGameFacts,
  toDegrees,
  toRadians,
} from './_dbg__SandboxFacts';

export type AnimationEditorFactsCtx = {
  /** The Facts set of the model's graph */
  getValues: () => FactValues | undefined;
  /** Sets Facts of the model's graph, the running one's at once; saved with `last`. */
  setValues: (changes: FactValues, last: boolean) => void;
  /** Sets a `TRIGGER` Fact for the running graph's next evaluation. */
  setTrigger: (name: string) => void;
  /** Every Fact at its default again. */
  reset: () => void;
  isRunning: () => boolean;
};

const PITCH_LIMIT = 90;
const YAW_LIMIT = 180;

/** A yaw and a pitch of one name ("aim") as a pad: right and up, as seen from behind the body */
const getAimItem = (
  ctx: AnimationEditorFactsCtx,
  name: string,
  yaw: GameFact,
  pitch: GameFact
): PropertyGridItem => {
  const read = (fact: GameFact, values: FactValues | undefined) =>
    toDegrees(getFactValue(fact, values) as number);
  const toPoint = (values: FactValues | undefined) => ({
    x: -read(yaw, values) || 0,
    y: read(pitch, values),
  });
  return {
    label: name,
    hint: `${yaw.name} and ${pitch.name}: against the body, to the character’s own right and up. The Facts hold radians, the yaw positive left.`,
    kind: 'pad2d',
    unit: '°',
    step: 1,
    axes: {
      x: { label: 'Right', min: -YAW_LIMIT, max: YAW_LIMIT },
      y: { label: 'Up', min: -PITCH_LIMIT, max: PITCH_LIMIT },
    },
    default: toPoint(undefined),
    get: () => toPoint(ctx.getValues()),
    set: () => {},
    onChange: (value, { last }) => {
      const { x, y } = value as { x: number; y: number };
      ctx.setValues({ [yaw.name]: toRadians(-x) || 0, [pitch.name]: toRadians(y) }, last);
    },
  };
};

const getNumberItem = (ctx: AnimationEditorFactsCtx, fact: GameFact): PropertyGridItem => {
  const angle = getFactAngle(fact);
  const toField = (value: FactValue) => (angle ? toDegrees(value as number) : value);
  const limit = angle === 'pitch' ? PITCH_LIMIT : YAW_LIMIT;
  return {
    label: fact.name,
    ...(angle
      ? {
          kind: 'slider',
          min: -limit,
          max: limit,
          step: 1,
          unit: '°',
          hint: `Radians in the graph, positive ${angle === 'yaw' ? 'left' : 'up'}`,
        }
      : { kind: 'number', step: 0.05 }),
    default: toField(getFactDefault(fact.def)),
    get: () => toField(getFactValue(fact, ctx.getValues())),
    set: () => {},
    onChange: (value, { last }) =>
      ctx.setValues({ [fact.name]: angle ? toRadians(Number(value)) : Number(value) }, last),
  };
};

const getFactItem = (ctx: AnimationEditorFactsCtx, fact: GameFact): PropertyGridItem => {
  const { name, def } = fact;
  if (def.type === 'NUMBER') return getNumberItem(ctx, fact);
  if (def.type === 'TRIGGER')
    return {
      type: 'button',
      title: `Set ${name}`,
      disabled: () => !ctx.isRunning(),
      onClick: () => ctx.setTrigger(name),
    };
  return {
    label: name,
    ...(def.type === 'ENUM'
      ? { kind: 'select', options: def.names.map((one) => ({ label: one, value: one })) }
      : { kind: 'switch' }),
    default: getFactDefault(def),
    get: () => getFactValue(fact, ctx.getValues()),
    set: () => {},
    onChange: (value) => ctx.setValues({ [name]: value as FactValue }, true),
  };
};

/** The folder of a graph's Facts that the game sets. */
export const getFactsFolder = (
  ctx: AnimationEditorFactsCtx,
  graph: Pick<AnimGraphDef, 'facts' | 'layers'> | null
): PropertyGridFolderItem => {
  const facts = graph ? listGameFacts(graph) : [];
  const byName = new Map(facts.map((fact) => [fact.name, fact]));
  const items: PropertyGridItem[] = [];
  const paired = new Set<GameFact>();
  for (const fact of facts) {
    if (fact.isAction || paired.has(fact)) continue;
    const [, name, half] = /^(.+)(Yaw|Pitch)$/.exec(fact.name) ?? [];
    const other = byName.get(`${name}${half === 'Yaw' ? 'Pitch' : 'Yaw'}`);
    if (half && other && getFactAngle(fact) && getFactAngle(other)) {
      paired.add(other);
      const [yaw, pitch] = half === 'Yaw' ? [fact, other] : [other, fact];
      items.push(getAimItem(ctx, name, yaw, pitch));
    } else items.push(getFactItem(ctx, fact));
  }
  if (items.length) {
    items.push({
      type: 'button',
      title: 'Back to the defaults',
      disabled: () => !ctx.getValues(),
      onClick: ctx.reset,
    });
  }
  const isAnyAction = facts.some(({ isAction }) => isAction);
  if (!items.length || isAnyAction) {
    items.push(
      getNoteItem(
        `${items.length ? '' : 'The character fills every Fact of the graph. '}${isAnyAction ? 'Its actions are requested under State, Actions.' : ''}`
      )
    );
  }
  return { type: 'folder', id: 'gameFacts', title: 'Game’s Facts', items };
};
