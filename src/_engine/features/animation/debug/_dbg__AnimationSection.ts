// The Animation section of the debugger's entity windows (p384 G8, G21; the registry is
// `debug/EntityWindowSections.ts`): an animated instance's playback controls (pause, slow motion,
// step, reset, its skeleton), and its graph per layer (the AnimState, the crossfade and the switch
// in progress, the active AnimStates' and the clips' weights as stacked bars, the sync group's
// marker, the last row fired, the force), its actions (p386 U18, U19: the requests waiting, a
// request, the entity's last `animation.action` events), its IK targets (p401: each one's source and
// place), its pose modifiers (p385 L12: what each did in the last frame; p401 D15: a Draw toggle
// each, the scene's overlay `_dbg__ModifierDebugOverlay.ts` or a host's own, held while the window
// is frozen) and its Facts, Vars and last notifies (p379: an events recorder of the entity's
// `animation.notify`), or the clip player's clips. Its rows read the view
// (`_dbg__AnimationSectionView.ts`) the window's update fills, so a frozen window keeps its moment;
// the controls act on the instance (G21: they outlive the window, and the Animation tab's row
// shows them). Its ragdoll (p406 Phase 3): `_dbg__AnimationSectionRagdoll.ts`' folder. The animation editor mounts it too, on its sandbox's instance
// (`AnimationSectionOptions`, p383 V8).
import type {
  EntityWindowSection,
  EntityWindowSectionContext,
  EntityWindowSectionHandle,
} from '../../../debug/EntityWindowSections';
import { getInfoRowItem, getNoteItem } from '../../../debug/_dbg__DebugWindowGrid';
import { ComponentType } from '../../../kernel/ecs/ECSCoreComponents';
import { createStackedBar, type StackedBar } from '../../../ui/data/graphs/StackedBar';
import type { GraphPart } from '../../../ui/data/graphs/GraphParts';
import { createFlash } from '../../../ui/forms/binding/BindingScheduler';
import type {
  PropertyGridCustomItem,
  PropertyGridFieldItem,
  PropertyGridItem,
} from '../../../ui/forms/PropertyGridItems';
import { createEventRecorder } from '../../../kernel/events/debug/_dbg__EventRecorder';
import type { EventRecord, EventRecorder } from '../../../kernel/events/debug/_dbg__EventRecorder';
import { readStatsClock } from '../../../utils/StatsClock';
import { pauseAnimation, resumeAnimation } from '../AnimationPlayer';
import type { AnimationData } from '../AnimationTypes';
import { listInstanceAttachments } from '../BoneSockets';
import { JIGGLE_STATE } from '../JiggleSpring';
import { requestAnimationAction } from '../graph/AnimGraphApi';
import { ANIM_VALUE_KIND, getAnimGraphRuntime, LAYER_VALUE } from '../graph/AnimGraphSeam';
import { lwarn } from '../../../utils/Logger';
import {
  createAnimationView,
  formatActionEvents,
  formatActionWaits,
  formatCurrentState,
  formatAnimationLod,
  formatDrift,
  formatLodStatus,
  formatLastRow,
  formatLayerWeight,
  formatModifier,
  formatNotifies,
  formatPlayerClips,
  formatStateName,
  formatStateTime,
  formatSwitch,
  formatSync,
  formatTransition,
  formatValue,
  updateAnimationView,
  type AnimationLayerView,
  type AnimationView,
  formatAttachments,
  formatTarget,
  type TargetNames,
} from './_dbg__AnimationSectionView';
import { toggleAnimGraphTableWindow } from './_dbg__AnimGraphTableWindow';
import {
  canDrawModifiers,
  isModifierDrawn,
  setModifierDrawFrozen,
  setModifierDrawn,
} from './_dbg__ModifierDebugOverlay';
import { canShowSkeletons, isSkeletonShown, setSkeletonShown } from './_dbg__SkeletonOverlay';
import { getRagdollFolder } from './_dbg__AnimationSectionRagdoll';
import { getRagdollState } from '../ragdoll/RagdollApi';
import type { RagdollState } from '../ragdoll/RagdollTypes';
import styles from './AnimationSection.module.scss';

/**
 * The section's id: its folder's open state is saved by it.
 * @internal
 */
export const ANIMATION_SECTION_ID = 'animation';
/** The debugger's step: one frame at 60 Hz, × the instance's speed */
const STEP_SECONDS = 1 / 60;

/** A read-only text row, read on the window's refresh */
const monitor = (label: string, get: () => string, hint?: string): PropertyGridFieldItem => ({
  label,
  get,
  kind: 'monitor',
  readonly: true,
  interval: 'refresh',
  ...(hint ? { hint } : {}),
});

/** A stacked bar under a caption, its parts read on every refresh into arrays kept per count */
const getBarItem = (
  caption: string,
  readParts: (parts: (count: number) => GraphPart[]) => readonly GraphPart[]
): PropertyGridCustomItem => ({
  type: 'custom',
  build: (container) => {
    const row = container.add({ class: styles.barRow });
    row.add({ tag: 'span', class: styles.barCaption, text: caption });
    let bar: StackedBar | null = null;
    const byCount: GraphPart[][] = [];
    const parts = (count: number) => {
      let list = byCount[count];
      if (!list) {
        list = Array.from({ length: count }, () => ({ label: '', value: 0 }));
        byCount[count] = list;
      }
      return list;
    };
    const refresh = () => {
      const next = readParts(parts);
      if (!bar) {
        bar = createStackedBar({ parts: next, label: caption, legend: true });
        row.add(bar.cmp);
      } else bar.setParts(next);
    };
    refresh();
    return refresh;
  },
});

/** Pause, slow motion, step, reset and the skeleton: the instance's, read live */
const getPlaybackItems = (
  ctx: EntityWindowSectionContext,
  data: AnimationData,
  view: AnimationView
): PropertyGridItem[] => {
  const { world, entityId } = ctx;
  const { player } = data;
  const canDraw = canShowSkeletons();
  return [
    monitor('Status', () =>
      data.isSimulated
        ? 'posed at the physics steps'
        : view.isHidden
          ? 'skipped while hidden (settles when shown)'
          : view.paused
            ? 'paused'
            : formatLodStatus(view)
    ),
    {
      label: 'Paused',
      get: () => player.paused,
      set: (value: unknown) =>
        value === true ? pauseAnimation(entityId, world) : resumeAnimation(entityId, world),
      hint: 'Stops its clips, AnimStates and fades (pauseAnimation)',
    },
    {
      label: 'Speed',
      kind: 'slider',
      get: () => player.timeScale,
      set: (value: unknown) => {
        const n = Number(value);
        if (Number.isFinite(n)) player.timeScale = Math.min(1, Math.max(0.1, n));
      },
      min: 0.1,
      max: 1,
      step: 0.05,
      unit: '×',
      disabled: data.isSimulated,
      hint: "Slow motion: the frame's advance × this, for this instance only",
    },
    {
      type: 'button',
      title: 'Step one frame',
      disabled: () => !player.paused || data.isSimulated,
      onClick: () => {
        player.stepSeconds = STEP_SECONDS * player.timeScale;
      },
    },
    {
      type: 'button',
      title: 'Reset the controls',
      onClick: () => {
        player.timeScale = 1;
        resumeAnimation(entityId, world);
        const runtime = getAnimGraphRuntime();
        const graph = data.graph;
        if (runtime && graph) {
          for (let l = 0; l < graph.layers.length; l++) runtime.forceState(data, l, -1, false);
        }
      },
    },
    {
      label: 'Skeleton',
      get: () => isSkeletonShown(entityId),
      set: (value: unknown) => setSkeletonShown(entityId, value === true),
      disabled: !canDraw,
      hint: canDraw ? 'Its bones in the skeleton overlay' : 'The skeleton overlay needs lines()',
    },
  ];
};

/** The last row fired, flashing when another fires (not on the build, nor while frozen); its
 * flash's disposer into `disposers` */
const getLastRowItem = (
  ctx: EntityWindowSectionContext,
  layerView: AnimationLayerView,
  disposers: (() => void)[]
): PropertyGridFieldItem => {
  let shownRow = layerView.lastRow;
  let flash: (() => void) | null = null;
  return {
    ...monitor('Last row', () => {
      if (layerView.lastRow !== shownRow) {
        shownRow = layerView.lastRow;
        if (!ctx.isFrozen()) flash?.();
      }
      return formatLastRow(layerView);
    }),
    class: styles.flashRow,
    onCreate: (field) => {
      const rowFlash = createFlash(field.cmp.elem);
      flash = rowFlash.flash;
      disposers.push(rowFlash.dispose);
    },
  };
};

/** Force an AnimState of the layer (any part of a Phrase), held or not, and release it */
const getForceItems = (data: AnimationData, l: number, view: AnimationLayerView) => {
  const choice = { state: String(view.layer.entry), hold: true };
  const options = view.layer.states.map((_, s) => ({
    label: formatStateName(view.layer, s),
    value: String(s),
  }));
  const force = (state: number, hold: boolean) => {
    // forceState answers null when it forced (`??` would read that as no runtime)
    const runtime = getAnimGraphRuntime();
    const problem = runtime ? runtime.forceState(data, l, state, hold) : 'no graph runtime';
    if (problem) lwarn(`[Animation] Force: ${problem}`);
  };
  return [
    {
      label: 'Force',
      kind: 'select',
      options,
      get: () => choice.state,
      set: (value: unknown) => (choice.state = String(value)),
    },
    {
      label: 'Hold',
      get: () => choice.hold,
      set: (value: unknown) => (choice.hold = value === true),
      hint: "Held, the layer's rows don't run until it's released",
    },
    {
      type: 'button',
      title: 'Force the AnimState',
      onClick: () => force(Number(choice.state), choice.hold),
    },
    {
      type: 'button',
      title: 'Release the hold',
      disabled: () => !(data.graph?.layers[l]?.values[LAYER_VALUE.HELD] ?? 0),
      onClick: () => force(-1, false),
    },
  ] satisfies PropertyGridItem[];
};

/** A layer's folder */
const getLayerFolder = (
  ctx: EntityWindowSectionContext,
  data: AnimationData,
  view: AnimationView,
  l: number,
  disposers: (() => void)[]
): PropertyGridItem => {
  const layerView = view.layers[l];
  const graph = view.graph!;
  const { layer } = layerView;
  return {
    type: 'folder',
    id: `${ANIMATION_SECTION_ID}.layer.${layer.name}`,
    title: l === 0 ? `Layer: ${layer.name} (base)` : `Layer: ${layer.name}`,
    items: [
      monitor('AnimState', () => formatCurrentState(layerView, graph.graph.actions)),
      monitor('Time in it', () => formatStateTime(layerView)),
      ...(l > 0 ? [monitor('Weight', () => formatLayerWeight(layerView))] : []),
      monitor('Crossfade', () => formatTransition(layerView)),
      monitor('Switch', () => formatSwitch(layerView)),
      getBarItem('Active AnimStates', (parts) => {
        const list = parts(layerView.count);
        for (let k = 0; k < layerView.count; k++) {
          list[k].label = formatStateName(layer, layerView.states[k]);
          list[k].value = layerView.weights[k];
        }
        return list;
      }),
      getBarItem('Clips (share · clip phase)', (parts) => {
        const list = parts(layerView.clipCount);
        for (let c = 0; c < layerView.clipCount; c++) {
          list[c].label = `${layerView.clipNames[c]} · ${layerView.clipPhases[c].toFixed(2)}`;
          list[c].value = layerView.clipShares[c];
        }
        return list;
      }),
      monitor('Sync', () => formatSync(layerView, graph)),
      getLastRowItem(ctx, layerView, disposers),
      ...getForceItems(data, l, layerView),
    ],
  };
};

/** The Facts' and the Vars' folders: a row each */
const getValueFolders = (view: AnimationView): PropertyGridItem[] => {
  const { graph } = view.graph!;
  const facts: PropertyGridItem[] = [];
  const vars: PropertyGridItem[] = [];
  graph.valueNames.forEach((name, slot) => {
    const kind = graph.valueKinds[slot];
    if (kind === ANIM_VALUE_KIND.BUILTIN || kind === ANIM_VALUE_KIND.EXPRESSION) return;
    (slot < graph.factCount ? facts : vars).push(monitor(name, () => formatValue(view, slot)));
  });
  return [
    {
      type: 'folder',
      id: `${ANIMATION_SECTION_ID}.facts`,
      title: `Facts (${facts.length})`,
      items: facts.length ? facts : [getNoteItem('The graph declares no Facts.')],
    },
    {
      type: 'folder',
      id: `${ANIMATION_SECTION_ID}.vars`,
      title: `Vars (${vars.length})`,
      items: vars.length ? vars : [getNoteItem('The graph declares no Vars.')],
    },
  ];
};

/** What each pose modifier draws, by its type: the Draw toggle's hint */
const DRAW_HINTS: Record<string, string> = {
  STRIDE_WARP: "The legs, and the pelvis' drop (orange, up from the hips)",
  ORIENTATION_WARP:
    "The hips and spine; at the hips the move's direction (magenta), the clips' (violet) and the hips' turn (orange)",
  FOOT_LOCK: 'The legs, each lock (green: larger held) and the stretch to it (red)',
  FOOT_IK: 'The legs, the floor under each foot (grey) and the gap to it (green)',
  AIM_YAW:
    "The spine; at its top the aim (magenta), the chest's turn (orange) and the largest turn (cyan)",
  TWO_BONE_IK:
    'The limb, its target (magenta; its frame when the end takes its rotation), the pole (violet) and the miss (red)',
  CHAIN_IK:
    'The path and its tip, the target (magenta), the miss (red) and each joint’s limit (cyan)',
  LIMB_CLAMP:
    'Each clamped limb, the floor under its end (grey) and the gap to it (green), the lift (orange, down to where the pose had it)',
  LOOK_AT:
    "The spine, neck and head; the maxAngle cone (cyan), the head's and eyes' looks (orange), the direction it eases toward (violet), the target (magenta) and the miss (red)",
  AIM_IK:
    'The spine; from the muzzle the barrel (orange) and where it pointed before the turn (violet), the aim point (magenta) and the miss (red)',
  HAND_IK:
    'The arm and its tip, the pole (violet), the target (magenta; the frame the tip takes when it matches the rotation), where the pose had the tip (orange) and the miss (red)',
  SPRING_CHAIN:
    "The chain to its tip, the pose's chain (violet), the simulated points (magenta), the colliders where they stop the points (cyan) and the tip's offset from the pose's (red)",
  JIGGLE:
    "The bone to its tip, the pose's (violet), the simulated origin and tip (magenta), the tip's offset from the pose's (red), the maxAngle cone and the maxOffset sphere (cyan)",
};

/**
 * Where the section's Draw toggles draw a pose modifier: the scene's overlay by default, a host's
 * own stage in the animation editor.
 * @internal
 */
export type ModifierDrawControls = {
  /** Whether it can draw at all (the lines feature) */
  canDraw: () => boolean;
  isDrawn: (m: number) => boolean;
  setDrawn: (m: number, isDrawn: boolean) => void;
  /** The window frozen or not: the drawn modifiers held at their moment */
  setFrozen?: (isFrozen: boolean) => void;
};

/** The pose modifiers' folder: a row each, what it did in the last frame, and its Draw toggle */
const getModifiersFolder = (view: AnimationView, draw: ModifierDrawControls): PropertyGridItem => {
  const { modifiers } = view.graph!;
  const canDraw = draw.canDraw();
  return {
    type: 'folder',
    id: `${ANIMATION_SECTION_ID}.modifiers`,
    title: `Pose modifiers (${modifiers.length})`,
    items: modifiers.flatMap(({ modifier }, m) => [
      monitor(
        `${m + 1}. ${modifier.typeName}`,
        () => formatModifier(view, m),
        `On the layer "${view.layers[modifier.layer].layer.name}"'s pose, after the layers' combine`
      ),
      {
        label: 'Draw',
        get: () => draw.isDrawn(m),
        set: (value: unknown) => draw.setDrawn(m, value === true),
        disabled: !canDraw,
        hint: canDraw
          ? `${DRAW_HINTS[modifier.typeName] ?? ''} (over everything, the last frame's)`
          : 'Drawing the modifiers needs lines()',
      } satisfies PropertyGridFieldItem,
    ]),
  };
};

/** The IK targets' folder: a row each, its source and where it was last read */
const getTargetsFolder = (view: AnimationView, names: TargetNames): PropertyGridItem => {
  const { targets } = view.graph!.graph;
  return {
    type: 'folder',
    id: `${ANIMATION_SECTION_ID}.targets`,
    title: `IK targets (${targets.length})`,
    items: targets.map(({ name, isTransform }, t) =>
      monitor(
        name,
        () => formatTarget(view, t, names),
        `A ${isTransform ? 'TRANSFORM' : 'POINT'} target (setAnimationTarget): its source and where it was in the world when last read`
      )
    ),
  };
};

/** The actions' folder: the requests waiting, a request (an action and its wait), the entity's
 * last action events (`shown`, the last update's) */
const getActionsFolder = (
  ctx: EntityWindowSectionContext,
  view: AnimationView,
  shown: () => string
): PropertyGridItem => {
  const { actions } = view.graph!.graph;
  const choice = { action: actions[0], wait: 0 };
  return {
    type: 'folder',
    id: `${ANIMATION_SECTION_ID}.actions`,
    title: `Actions (${actions.length})`,
    items: [
      {
        ...monitor(
          'Waiting',
          () => formatActionWaits(view),
          'requestAnimationAction: the wait left'
        ),
        multiline: true,
        rows: 2,
      },
      {
        label: 'Action',
        options: actions.map((action) => ({ label: action, value: action })),
        get: () => choice.action,
        set: (value: unknown) => (choice.action = String(value)),
      },
      {
        label: 'Wait (s)',
        get: () => choice.wait,
        set: (value: unknown) => (choice.wait = Math.max(0, Number(value) || 0)),
        step: 0.1,
        hint: "How long the request waits for the graph's rows to take it",
      },
      {
        type: 'button',
        title: 'Request the action',
        onClick: () =>
          requestAnimationAction(ctx.entityId, choice.action, {
            wait: choice.wait,
            world: ctx.world,
          }),
      },
      { ...monitor('Last actions', shown), multiline: true, rows: 4 },
    ],
  };
};

/** The graph's name: an asset's id or name, else 'code' */
const getGraphName = (view: AnimationView) => {
  const def = view.graph!.graph.def as { id?: string; name?: string };
  return def.name ?? def.id ?? '(defined in code)';
};

/**
 * The last notifies and action events the section shows.
 * @internal
 */
export const SHOWN_EVENTS = 8;

/** An entity's last events on a channel, for as long as a section shows them */
type SectionRecorder = Pick<EventRecorder, 'getRecords' | 'dispose'>;

// p383 V8
/**
 * What a host other than an entity window builds the section with: one whose instance is in a world
 * of its own, its events kept from the channels.
 * @internal
 */
export type AnimationSectionOptions = {
  /** Leaves out the pause, the speed, the step, the reset and the skeleton: the host has its own */
  isPlaybackHidden?: boolean;
  /** Where the last notifies and action events come from (default: the channels, the entity's) */
  createRecorder?: (channel: 'animation.notify' | 'animation.action') => SectionRecorder;
  /** Opens the Transition table (default: the instance's window) */
  openTable?: () => void;
  /** Where the Draw toggles draw the pose modifiers (default: the scene's overlay) */
  modifierDraw?: ModifierDrawControls;
};

/**
 * Builds the section's rows for an instance.
 * @internal
 */
export const buildAnimationSection = (
  ctx: EntityWindowSectionContext,
  options: AnimationSectionOptions = {}
): EntityWindowSectionHandle => {
  const { world, entityId } = ctx;
  const createRecorder =
    options.createRecorder ??
    ((channel) => createEventRecorder({ capacity: SHOWN_EVENTS, channels: [channel], entityId }));
  const data = world.getComponent(entityId, ComponentType.ANIMATION)!;
  const view = createAnimationView(data);
  // The entity's own listener (E6: not tried on every instance's notifies) while the section lives
  const notifies = createRecorder('animation.notify');
  /** The notifies as the last update read them, and when: a frozen window keeps its moment */
  let shownNotifies: EventRecord[] = [];
  let shownAt = 0;
  // The entity's action events, while the section lives (p386 U19)
  const actionEvents = createRecorder('animation.action');
  let shownActions: EventRecord[] = [];
  /** The attachments as the last update read them */
  let shownAttachments: { name: string; socket: string; bone: number; swing?: number }[] = [];
  const disposers: (() => void)[] = [notifies.dispose, actionEvents.dispose];
  const items = options.isPlaybackHidden ? [] : getPlaybackItems(ctx, data, view);
  const draw: ModifierDrawControls = options.modifierDraw ?? {
    canDraw: canDrawModifiers,
    isDrawn: (m) => isModifierDrawn(entityId, m),
    setDrawn: (m, isDrawn) => setModifierDrawn(entityId, m, isDrawn),
    setFrozen: (isFrozen) => setModifierDrawFrozen(entityId, isFrozen),
  };
  const names: TargetNames = {
    entity: (id) => {
      const name = world.isAlive(id) ? world.getComponent(id, ComponentType.DEBUG_DATA)?.name : '';
      return name ? `${name} (#${id})` : `#${id}`;
    },
    bone: (instance, bone) => {
      const rig =
        instance < 0 ? data.rig : world.getComponent(instance, ComponentType.ANIMATION)?.rig;
      return rig?.names[bone] ?? `bone ${bone}`;
    },
  };
  // Its animation LOD (p388): the level, the rate, on screen
  if (!data.isSimulated) {
    items.push(
      monitor(
        'LOD',
        () => formatAnimationLod(view),
        "Its animation LOD (setAnimationLod, AppConfig.animation.lod): its level by screen size, how often it's evaluated, and whether it's on screen (off screen its graph only advances)"
      )
    );
  }
  // Its ragdoll (p406 Phase 3): the last update's state
  let shownRagdoll: RagdollState | undefined;
  const hasRagdoll = Boolean(data.ragdoll);
  if (hasRagdoll) {
    items.push(getRagdollFolder(ctx, ANIMATION_SECTION_ID, () => shownRagdoll));
  }
  if (view.graph) {
    const graph = view.graph;
    items.push(
      getInfoRowItem('Graph', getGraphName(view)),
      monitor('Clip sets', () =>
        graph.clipSets.length ? graph.clipSets.map((set) => set.name).join(' < ') : 'none'
      ),
      {
        type: 'button',
        title: 'Transition table…',
        onClick: () =>
          options.openTable
            ? options.openTable()
            : toggleAnimGraphTableWindow(entityId, getGraphName(view)),
      },
      ...view.layers.map((_, l) => getLayerFolder(ctx, data, view, l, disposers)),
      ...(graph.graph.actions.length
        ? [getActionsFolder(ctx, view, () => formatActionEvents(shownActions, shownAt))]
        : []),
      ...(graph.graph.targets.length ? [getTargetsFolder(view, names)] : []),
      ...(graph.modifiers.length ? [getModifiersFolder(view, draw)] : []),
      ...(graph.graph.usesDrift
        ? [
            monitor(
              'Drift',
              () => formatDrift(view),
              "The visual's yaw less the body's (yawDrift), by the base layer's AnimState's yaw mode, and its tilt (a graph that tilts): the mode, the angle, the blend"
            ),
          ]
        : []),
      ...getValueFolders(view)
    );
  } else {
    items.push({ ...monitor('Clips', () => formatPlayerClips(view)), multiline: true, rows: 4 });
  }
  items.push({
    ...monitor(
      'Attached',
      () => formatAttachments(shownAttachments, data.rig.names),
      'The entities attachToBone placed on its bones: each at its socket (its bone), and with a jiggle how far it swung from its place'
    ),
    multiline: true,
    rows: 2,
  });
  items.push({
    type: 'folder',
    id: `${ANIMATION_SECTION_ID}.notifies`,
    title: 'Last notifies',
    items: [
      {
        ...monitor('Notifies', () => formatNotifies(shownNotifies, shownAt)),
        multiline: true,
        rows: 4,
      },
    ],
  });
  return {
    items,
    update: () => {
      updateAnimationView(view);
      shownNotifies = notifies.getRecords();
      shownActions = actionEvents.getRecords();
      shownAt = readStatsClock();
      if (hasRagdoll) shownRagdoll = getRagdollState(entityId, world);
      shownAttachments = listInstanceAttachments(entityId, world).map(
        ({ entityId: id, socket }) => ({
          name: world.getComponent(id, ComponentType.DEBUG_DATA)?.name || `#${id}`,
          socket: socket.name,
          bone: socket.bone,
          swing: socket.jiggle
            ? socket.jiggle.state[JIGGLE_STATE.HAS_STATE] > 0
              ? socket.jiggle.state[JIGGLE_STATE.ANGLE]
              : NaN
            : undefined,
        })
      );
    },
    onFreezeChange: (isFrozen) => draw.setFrozen?.(isFrozen),
    // A graph set, cleared or replaced: its folders are another graph's
    // A ragdoll made or deleted: its folder comes or goes
    needsRebuild: () => {
      const current = world.getComponent(entityId, ComponentType.ANIMATION);
      return (current?.graph ?? null) !== view.graph || Boolean(current?.ragdoll) !== hasRagdoll;
    },
    dispose: () => {
      for (const dispose of disposers) dispose();
      // A closed window holds nothing: its instance's drawn modifiers go on (until toggled off)
      draw.setFrozen?.(false);
    },
  };
};

/**
 * The Animation section: shown in the windows of an entity with `ANIMATION` (an animated
 * instance's root).
 * @internal
 */
export const animationSection: EntityWindowSection = {
  id: ANIMATION_SECTION_ID,
  title: 'Animation',
  order: 10,
  appliesTo: (world, entityId) => world.hasComponent(entityId, ComponentType.ANIMATION),
  build: (ctx) => buildAnimationSection(ctx),
};
