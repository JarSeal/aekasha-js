// p387 Phase 3 (section 2), N8
/**
 * The Graph data tab's motions and matches: a clip motion's fields by its kind (a slot; a 1D or 2D
 * blend space's axes and its points, a list with the selected point's slot and place), a
 * Phrase's (its starts and stops, each a list with the selected part's fields; its loop, a clip
 * motion of a kind; `stopWhen`, `then`, its switch), and a match's (a speed's, a distance's, a
 * phase's). The AnimStates' part (`_dbg__GraphDataStateItems.ts`) builds on them. Each type's keys
 * have a field (`*_LABELS`).
 */
import type { DebuggerPaneItem } from '../../../../debug/DebuggerGUI';
import type {
  AnimBlend1DPoint,
  AnimBlend2DPoint,
  AnimClipMotionDef,
  AnimDistanceMatchDef,
  AnimPhaseMatchDef,
  AnimPhraseDef,
  AnimPhraseStartDef,
  AnimPhraseStopDef,
  AnimSpeedMatchDef,
} from '../../graph/AnimGraphTypes';
import { readJsonPath, type Json, type JsonPath } from './_dbg__AssetDraft';
import {
  getGraphListItem,
  getSelectedIndex,
  getSpecItems,
  type FieldSpec,
  type GraphDataHost,
} from './_dbg__GraphDataFields';
import { getMotionKind, moveItem, type MotionKind } from './_dbg__GraphEdit';
import type { KeysOfUnion } from './_dbg__GraphDataValueItems';

export const CLIP_MOTION_LABELS = {
  slot: 'Slot',
  blend1D: '1D blend space',
  blend2D: '2D blend space',
} satisfies Record<KeysOfUnion<AnimClipMotionDef>, string>;

export const BLEND_LABELS = { x: 'X', y: 'Y', points: 'Points' } satisfies Record<
  'x' | 'y' | 'points',
  string
>;

export const POINT_LABELS = { slot: 'Point slot', at: 'At' } satisfies Record<
  keyof AnimBlend1DPoint | keyof AnimBlend2DPoint,
  string
>;

export const PHRASE_LABELS = {
  start: 'Starts',
  loop: 'Loop',
  stop: 'Stops',
  stopWhen: 'Stop when',
  then: 'Then',
  duration: 'Switch duration',
  kind: 'Switch kind',
} satisfies Record<keyof AnimPhraseDef, string>;

export const PHRASE_PART_LABELS = {
  slot: 'Part slot',
  after: 'After marker',
  when: 'When',
  duration: 'Duration',
  kind: 'Kind',
  exitPhase: 'Exit phase',
  startPhase: 'Start phase',
  yaw: 'Yaw',
  match: 'Match',
} satisfies Record<keyof AnimPhraseStartDef | keyof AnimPhraseStopDef, string>;

export const MATCH_LABELS = {
  speed: 'Match speed',
  distance: 'Distance',
  remaining: 'Remaining',
  clamp: 'Clamp',
  phase: 'Match phase',
} satisfies Record<
  keyof AnimSpeedMatchDef | keyof AnimDistanceMatchDef | keyof AnimPhaseMatchDef,
  string
>;

/** The kinds of switch a row or a Phrase's part makes */
export const TRANSITION_KIND_OPTIONS = ['CROSSFADE', 'INERTIALIZE', 'FROZEN'].map((kind) => ({
  label: kind,
  value: kind,
}));

/** The yaw modes' options (a base layer's AnimStates and Phrase parts) */
export const YAW_OPTIONS = ['BODY', 'HOLD', 'CLIP', 'TRAVEL'].map((mode) => ({
  label: mode,
  value: mode,
}));

/** A match's kinds: a speed's, a distance's, a phase's ('' none) */
export type MatchKind = '' | 'SPEED' | 'DISTANCE' | 'PHASE';

/** What kind a match is */
export const getMatchKind = (match: unknown): MatchKind => {
  if (typeof match !== 'object' || match === null) return '';
  if ('distance' in match) return 'DISTANCE';
  if ('phase' in match) return 'PHASE';
  return 'SPEED';
};

const MATCH_KIND_OPTIONS: { label: string; value: MatchKind }[] = [
  { label: 'None', value: '' },
  { label: 'A speed', value: 'SPEED' },
  { label: 'A distance', value: 'DISTANCE' },
  { label: 'A phase', value: 'PHASE' },
];

/** The first `NUMBER` Fact's name: a new axis's, match's or phase's value */
export const getFirstNumberFact = (host: GraphDataHost) =>
  Object.entries(host.getDoc()?.facts ?? {}).find(([, fact]) => fact.type === 'NUMBER')?.[0] ??
  'speed';

/** A path that may be none, extended */
const under =
  (getPath: () => JsonPath | null, ...keys: (string | number)[]) =>
  () => {
    const path = getPath();
    return path && [...path, ...keys];
  };

/**
 * A match's kind select and its kind's fields (at `<path>.match`), the kinds the place takes
 * (a Phrase's part: a speed or a distance).
 */
export const getMatchItems = (
  host: GraphDataHost,
  getPath: () => JsonPath | null,
  what: () => string,
  kinds: readonly MatchKind[]
): DebuggerPaneItem[] => {
  const doc = host.getDoc();
  const path = getPath();
  const match = doc && path ? readJsonPath(doc, [...path, 'match']) : undefined;
  const kind = getMatchKind(match);
  const kindSpec: FieldSpec = {
    key: 'match',
    label: PHRASE_PART_LABELS.match,
    hint: 'Its clips’ rate to the body’s speed, its clip’s time to a distance, or its clip’s phase to a value',
    kind: 'select',
    options: () => MATCH_KIND_OPTIONS.filter(({ value }) => !value || kinds.includes(value)),
    read: () => {
      const now = getPath();
      const d = host.getDoc();
      return getMatchKind(now && d ? readJsonPath(d, [...now, 'match']) : undefined);
    },
    write: (value) => {
      const now = getPath();
      if (!now) return null;
      const axis = getFirstNumberFact(host);
      const next =
        value === 'SPEED'
          ? { speed: axis }
          : value === 'DISTANCE'
            ? { distance: 'STOP' }
            : value === 'PHASE'
              ? { phase: axis }
              : undefined;
      host.edit([...now, 'match'], next, `${what()} match`);
      return null;
    },
  };
  const getMatchPath = under(getPath, 'match');
  const specs: FieldSpec[] =
    kind === 'SPEED'
      ? [
          {
            key: 'speed',
            label: MATCH_LABELS.speed,
            hint: 'The speed its clips play at: a NUMBER Fact or Var',
            kind: 'value',
            isRequired: true,
          },
          {
            key: 'clamp',
            label: MATCH_LABELS.clamp,
            hint: 'Its playback rate’s range',
            kind: 'pair',
            default: [0.8, 1.25],
          },
        ]
      : kind === 'DISTANCE'
        ? [
            {
              key: 'distance',
              label: MATCH_LABELS.distance,
              hint: 'START from its entry, STOP to its travel’s end, PIVOT to its turn and on',
              kind: 'select',
              isRequired: true,
              options: () => ['START', 'STOP', 'PIVOT'].map((value) => ({ label: value, value })),
            },
            {
              key: 'remaining',
              label: MATCH_LABELS.remaining,
              hint: 'The distance left (a STOP’s or PIVOT’s): a NUMBER Fact or Var',
              kind: 'value',
              default: 'stopDistance',
              hidden: (obj: Json) => obj.distance === 'START',
            },
            {
              key: 'clamp',
              label: MATCH_LABELS.clamp,
              hint: 'Its time’s rate range',
              kind: 'pair',
              default: [0.5, 3],
            },
          ]
        : kind === 'PHASE'
          ? [
              {
                key: 'phase',
                label: MATCH_LABELS.phase,
                hint: 'Its clip’s phase, 0-1: a value',
                kind: 'value',
                isRequired: true,
              },
            ]
          : [];
  return [
    ...getSpecItems(host, getPath, [kindSpec], what),
    ...getSpecItems(host, getMatchPath, specs, what),
  ];
};

/** A blend space's points: a list (moved, added, removed) and the selected point's fields */
const getPointItems = (
  host: GraphDataHost,
  getBlendPath: () => JsonPath | null,
  is2D: boolean,
  what: () => string
): DebuggerPaneItem[] => {
  const getPoints = () => {
    const path = getBlendPath();
    const doc = host.getDoc();
    const points = path && doc ? readJsonPath(doc, [...path, 'points']) : undefined;
    return (Array.isArray(points) ? points : []) as (AnimBlend1DPoint | AnimBlend2DPoint)[];
  };
  const writePoints = (points: unknown[], label: string) => {
    const path = getBlendPath();
    return Boolean(path) && host.edit([...path!, 'points'], points, `${what()} ${label}`);
  };
  const getPointPath = () => {
    const path = getBlendPath();
    const index = getSelectedIndex(host, 'points', getPoints().length);
    return path && index >= 0 ? [...path, 'points', index] : null;
  };
  return [
    getGraphListItem(host, {
      id: 'points',
      label: BLEND_LABELS.points,
      path: getBlendPath() && [...getBlendPath()!, 'points'],
      getRows: () =>
        getPoints().map((point, i) => ({
          key: String(i),
          title: point.slot,
          description: `at ${Array.isArray(point.at) ? point.at.join(', ') : point.at}`,
        })),
      onMove: (from, to) => {
        if (writePoints(moveItem(getPoints(), from, to), 'move a point')) {
          host.select('points', String(to));
        }
      },
      empty: 'No points.',
    }),
    {
      type: 'button',
      title: 'Add a point',
      onClick: () => {
        const points = getPoints();
        const last = points.at(-1);
        const at = is2D ? [0, 0] : (typeof last?.at === 'number' ? last.at : 0) + 1;
        const point = { slot: last?.slot ?? 'idle', at };
        if (writePoints([...points, point], 'add a point')) {
          host.select('points', String(points.length));
        }
      },
    },
    {
      type: 'button',
      title: 'Remove the point',
      disabled: () => getSelectedIndex(host, 'points', getPoints().length) < 0,
      onClick: () => {
        const index = getSelectedIndex(host, 'points', getPoints().length);
        if (index < 0) return;
        if (
          writePoints(
            getPoints().filter((_, i) => i !== index),
            'remove a point'
          )
        ) {
          host.select('points', null);
        }
      },
    },
    ...getSpecItems(
      host,
      getPointPath,
      [
        { key: 'slot', label: POINT_LABELS.slot, kind: 'text', isRequired: true },
        is2D
          ? { key: 'at', label: POINT_LABELS.at, hint: 'Its x and y', kind: 'pair' }
          : { key: 'at', label: POINT_LABELS.at, kind: 'number' },
      ],
      what
    ),
  ];
};

/**
 * A clip motion's fields (at the path `getPath` gives) for its kind: a slot, or a blend space's
 * axes and points.
 */
export const getClipMotionItems = (
  host: GraphDataHost,
  getPath: () => JsonPath | null,
  kind: MotionKind,
  what: () => string
): DebuggerPaneItem[] => {
  if (kind === 'SLOT') {
    return getSpecItems(
      host,
      getPath,
      [
        {
          key: 'slot',
          label: CLIP_MOTION_LABELS.slot,
          hint: 'The clip slot its clip sets fill',
          kind: 'text',
          isRequired: true,
        },
      ],
      what
    );
  }
  const is2D = kind === 'BLEND_2D';
  const getBlendPath = under(getPath, is2D ? 'blend2D' : 'blend1D');
  const axes: FieldSpec[] = [
    {
      key: 'x',
      label: BLEND_LABELS.x,
      hint: 'Its parameter: a value',
      kind: 'value',
      isRequired: true,
    },
  ];
  if (is2D) {
    axes.push({
      key: 'y',
      label: BLEND_LABELS.y,
      hint: 'Its second parameter: a value',
      kind: 'value',
      isRequired: true,
    });
  }
  return [
    {
      type: 'folder',
      title: is2D ? CLIP_MOTION_LABELS.blend2D : CLIP_MOTION_LABELS.blend1D,
      content: [
        ...getSpecItems(host, getBlendPath, axes, what),
        ...getPointItems(host, getBlendPath, is2D, what),
      ],
    },
  ];
};

/** The clip motion kinds' options (a Phrase's loop), and every motion kind's */
export const CLIP_MOTION_KIND_OPTIONS = [
  { label: 'A clip slot', value: 'SLOT' },
  { label: 'A 1D blend space', value: 'BLEND_1D' },
  { label: 'A 2D blend space', value: 'BLEND_2D' },
];

/** A Phrase's starts or stops: a list and the selected part's fields */
const getPartItems = (
  host: GraphDataHost,
  getPhrasePath: () => JsonPath | null,
  key: 'start' | 'stop',
  ctx: { isBase: boolean; markers: readonly string[]; what: () => string }
): DebuggerPaneItem[] => {
  const getParts = () => {
    const path = getPhrasePath();
    const doc = host.getDoc();
    const parts = path && doc ? readJsonPath(doc, [...path, key]) : undefined;
    return (Array.isArray(parts) ? parts : []) as (AnimPhraseStartDef | AnimPhraseStopDef)[];
  };
  const list = key === 'start' ? 'starts' : 'stops';
  const one = key === 'start' ? 'start' : 'stop';
  const writeParts = (parts: unknown[], label: string) => {
    const path = getPhrasePath();
    return (
      Boolean(path) &&
      host.edit([...path!, key], parts.length ? parts : undefined, `${ctx.what()} ${label}`)
    );
  };
  const getPartPath = () => {
    const path = getPhrasePath();
    const index = getSelectedIndex(host, list, getParts().length);
    return path && index >= 0 ? [...path, key, index] : null;
  };
  const doc = host.getDoc();
  const path = getPhrasePath();
  const phrase = (doc && path ? readJsonPath(doc, path) : undefined) as AnimPhraseDef | undefined;
  const partPath = getPartPath();
  const part = doc && partPath ? readJsonPath(doc, partPath) : undefined;
  const specs: FieldSpec[] = [
    { key: 'slot', label: PHRASE_PART_LABELS.slot, kind: 'text', isRequired: true },
  ];
  if (key === 'stop') {
    specs.push({
      key: 'after',
      label: PHRASE_PART_LABELS.after,
      hint: 'Chosen when the layer’s last marker of the Phrase’s sync group is this one',
      kind: 'select',
      options: () => [
        { label: 'Any', value: '' },
        ...ctx.markers.map((marker) => ({ label: marker, value: marker })),
      ],
    });
  }
  specs.push(
    {
      key: 'when',
      label: PHRASE_PART_LABELS.when,
      hint: 'Chosen only while it holds (empty: always)',
      kind: 'condition',
    },
    {
      key: 'duration',
      label: PHRASE_PART_LABELS.duration,
      hint: 'Its switch’s seconds (default the Phrase’s)',
      kind: 'number',
      min: 0,
      unit: 's',
      default: phrase?.duration ?? 0.2,
    },
    {
      key: 'kind',
      label: PHRASE_PART_LABELS.kind,
      hint: 'Its switch (default the Phrase’s)',
      kind: 'select',
      options: () => [{ label: 'The Phrase’s', value: '' }, ...TRANSITION_KIND_OPTIONS],
    },
    {
      key: 'exitPhase',
      label: PHRASE_PART_LABELS.exitPhase,
      hint: key === 'start' ? 'Into the loop at this phase' : 'Into “Then” at this phase',
      kind: 'number',
      min: 0,
      max: 1,
      default: 1,
    },
    {
      key: 'startPhase',
      label: PHRASE_PART_LABELS.startPhase,
      kind: 'number',
      min: 0,
      max: 0.999,
      default: 0,
    }
  );
  if (ctx.isBase) {
    specs.push({
      key: 'yaw',
      label: PHRASE_PART_LABELS.yaw,
      hint: 'Its own over the Phrase’s',
      kind: 'select',
      options: () => [{ label: 'The Phrase’s', value: '' }, ...YAW_OPTIONS],
    });
  }
  return [
    getGraphListItem(host, {
      id: list,
      label: key === 'start' ? PHRASE_LABELS.start : PHRASE_LABELS.stop,
      path: path && [...path, key],
      getRows: () =>
        getParts().map((p, i) => ({
          key: String(i),
          title: p.slot,
          description: [
            'after' in p && p.after ? `after ${p.after}` : '',
            p.when ? `when ${p.when}` : '',
          ]
            .filter(Boolean)
            .join(' · '),
        })),
      onMove: (from, to) => {
        if (writeParts(moveItem(getParts(), from, to), `move a ${one}`)) {
          host.select(list, String(to));
        }
      },
      empty: `No ${one}s.`,
    }),
    {
      type: 'button',
      title: `Add a ${one}`,
      onClick: () => {
        const parts = getParts();
        if (writeParts([...parts, { slot: parts.at(-1)?.slot ?? 'idle' }], `add a ${one}`)) {
          host.select(list, String(parts.length));
        }
      },
    },
    {
      type: 'button',
      title: `Remove the ${one}`,
      disabled: () => getSelectedIndex(host, list, getParts().length) < 0,
      onClick: () => {
        const index = getSelectedIndex(host, list, getParts().length);
        if (index < 0) return;
        if (
          writeParts(
            getParts().filter((_, i) => i !== index),
            `remove a ${one}`
          )
        ) {
          host.select(list, null);
        }
      },
    },
    ...(part
      ? [
          {
            type: 'folder' as const,
            title: key === 'start' ? 'Selected start' : 'Selected stop',
            content: [
              ...getSpecItems(host, getPartPath, specs, ctx.what),
              ...getMatchItems(host, getPartPath, ctx.what, ['SPEED', 'DISTANCE']),
            ],
          },
        ]
      : []),
  ];
};

/** What decides which of a Phrase's fields are built: its loop's kind, its parts' matches */
export const getPhraseShape = (host: GraphDataHost, phrase: AnimPhraseDef) => {
  const start = phrase.start?.[getSelectedIndex(host, 'starts', phrase.start?.length ?? 0)];
  const stop = phrase.stop?.[getSelectedIndex(host, 'stops', phrase.stop?.length ?? 0)];
  return [
    getMotionKind(phrase.loop),
    start ? `s${getMatchKind(start.match)}` : '',
    stop ? `t${getMatchKind(stop.match)}` : '',
  ].join('|');
};

/**
 * A Phrase's fields (at `<state>.motion.phrase`): its starts, its loop (a clip motion's kind and
 * fields), its stops, `stopWhen`, `then` (an AnimState of its layer) and its switch.
 */
export const getPhraseItems = (
  host: GraphDataHost,
  getPhrasePath: () => JsonPath | null,
  ctx: {
    isBase: boolean;
    markers: readonly string[];
    stateNames: () => string[];
    what: () => string;
  }
): DebuggerPaneItem[] => {
  const doc = host.getDoc();
  const path = getPhrasePath();
  const phrase = (doc && path ? readJsonPath(doc, path) : undefined) as AnimPhraseDef | undefined;
  if (!phrase) return [];
  const getLoopPath = under(getPhrasePath, 'loop');
  return [
    ...getSpecItems(
      host,
      getPhrasePath,
      [
        {
          key: 'stopWhen',
          label: PHRASE_LABELS.stopWhen,
          hint: 'While it holds the Phrase goes to a stop (without stops, to “Then”)',
          kind: 'condition',
          isRequired: true,
        },
        {
          key: 'then',
          label: PHRASE_LABELS.then,
          hint: 'Where a stop goes at its end',
          kind: 'select',
          isRequired: true,
          options: () => ctx.stateNames().map((name) => ({ label: name, value: name })),
        },
        {
          key: 'duration',
          label: PHRASE_LABELS.duration,
          hint: 'Its own rows’ seconds',
          kind: 'number',
          min: 0,
          unit: 's',
          default: 0.2,
        },
        {
          key: 'kind',
          label: PHRASE_LABELS.kind,
          hint: 'Its own rows’ switch',
          kind: 'select',
          default: 'INERTIALIZE',
          options: () => TRANSITION_KIND_OPTIONS,
        },
      ],
      ctx.what
    ),
    {
      type: 'folder',
      title: PHRASE_LABELS.start,
      content: getPartItems(host, getPhrasePath, 'start', ctx),
    },
    {
      type: 'folder',
      title: PHRASE_LABELS.loop,
      content: [
        ...getSpecItems(
          host,
          getPhrasePath,
          [
            {
              key: '__loopKind',
              label: 'Loop motion',
              kind: 'select',
              options: () => CLIP_MOTION_KIND_OPTIONS,
              read: () => {
                const d = host.getDoc();
                const now = getLoopPath();
                const loop = d && now ? readJsonPath(d, now) : undefined;
                return loop ? getMotionKind(loop as AnimClipMotionDef) : 'SLOT';
              },
              write: (value) => {
                const d = host.getDoc();
                const now = getLoopPath();
                const loop = (d && now ? readJsonPath(d, now) : undefined) as
                  | AnimClipMotionDef
                  | undefined;
                if (!loop || !now) return null;
                const slot =
                  'slot' in loop
                    ? loop.slot
                    : 'blend1D' in loop
                      ? loop.blend1D.points[0]?.slot ?? 'idle'
                      : loop.blend2D.points[0]?.slot ?? 'idle';
                const axis = getFirstNumberFact(host);
                const next =
                  value === 'BLEND_1D'
                    ? { blend1D: { x: axis, points: [{ slot, at: 0 }] } }
                    : value === 'BLEND_2D'
                      ? { blend2D: { x: axis, y: axis, points: [{ slot, at: [0, 0] }] } }
                      : { slot };
                host.edit(now, next, `${ctx.what()} loop`);
                return null;
              },
            },
          ],
          ctx.what
        ),
        ...getClipMotionItems(host, getLoopPath, getMotionKind(phrase.loop), ctx.what),
      ],
    },
    {
      type: 'folder',
      title: PHRASE_LABELS.stop,
      content: getPartItems(host, getPhrasePath, 'stop', ctx),
    },
  ];
};
