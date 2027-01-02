import * as THREE from 'three/webgpu';
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { stubKitDomAsync } from '../../../ui/testing/KitDom';
import type { CMPHandle } from '../../../ui/core/CMPTypes';
import { initEnvironment } from '../../../kernel/config/Config';
import { DEFAULT_ECS_WORLD_ID, ECSWorld } from '../../../kernel/ecs/ECS';
import { ComponentType } from '../../../kernel/ecs/ECSCoreComponents';
import type { CharacterObject } from '../../character/CharacterTypes';
import { createDebugWindowGrid } from '../../../debug/_dbg__DebugWindowGrid';
import {
  createEntityWindowSections,
  type EntityWindowSectionsHost,
} from '../../../debug/_dbg__EntityWindowSections';
import { registerEntityWindowSection } from '../../../debug/EntityWindowSections';
import { _getEntityWindowOpener, registerEntityWindowOpener } from '../../../debug/Profiler';
import { playClip } from '../AnimationPlayer';
import { animationSystem, getAnimationInstances, setAnimationRuntime } from '../AnimationSystem';
import type { AnimationData } from '../AnimationTypes';
import { RAGDOLL_NUMBER, type RagdollInstance } from '../ragdoll/RagdollTypes';
import {
  clearAnimationGraph,
  defineAnimGraph,
  defineClipSet,
  setAnimationFact,
  setAnimationGraphAsync,
} from '../graph/AnimGraphApi';
import { clearClipSetMetadata } from '../graph/ClipSets';
import { setAnimationTarget } from '../graph/AnimTargetApi';
import { LAYER_VALUE, MODIFIER_VALUE } from '../graph/AnimGraphSeam';
import { HAND_WALL } from '../graph/HandIk';
import {
  createGraphTestInstance,
  HUMANOID_EYES,
  HUMANOID_EYES_ROLES,
  HUMANOID_FULL,
  HUMANOID_FULL_ROLES,
  HUMANOID_ROLES,
  GRAPH_TEST_CLIPS,
  graphTestRuntime,
} from '../graph/AnimGraphTestRig';
import { registerAnimationInstanceWindow } from './_dbg__AnimationInstanceWindow';
import { animationSection, buildAnimationSection } from './_dbg__AnimationSection';
import {
  formatActionEvents,
  formatActionWaits,
  formatAnimationLod,
  formatAttachments,
  formatCurrentState,
  formatLayerWeight,
  formatLodRate,
  formatLodStatus,
  formatNotifies,
  type AnimationLayerView,
  type AnimationView,
} from './_dbg__AnimationSectionView';
import { emitEvent, getEventChannel, hasEventListeners } from '../../../kernel/events/EventChannel';
import type { EventRecord } from '../../../kernel/events/debug/_dbg__EventRecorder';
import type { AnimationNotifyEvent } from '../AnimationNotifies';

// p384 G8, G21, G22: the Animation section in an entity window, its rows from the view the
// window's update reads, its controls on the instance, and the instance window's opener

const world = new ECSWorld({ id: DEFAULT_ECS_WORLD_ID, maxEntities: 32 });
let entityId = -1;
let data: AnimationData;
const removers: (() => void)[] = [];
const built: CMPHandle[] = [];

beforeAll(async () => {
  await stubKitDomAsync();
  initEnvironment({ search: '?isDebug=true', env: { VITE_APP_ENV: 'development' } });
});

beforeEach(() => {
  setAnimationRuntime(graphTestRuntime);
  ({ id: entityId, instance: data } = createGraphTestInstance(world));
  removers.push(registerEntityWindowSection(animationSection));
});

afterEach(() => {
  for (const remove of removers.splice(0)) remove();
  for (const cmp of built.splice(0)) cmp.remove();
  world.deleteEntity(entityId);
  getAnimationInstances(world).entityIds.length = 0;
  getAnimationInstances(world).data.length = 0;
});

const run = (frames: number, dt = 0.1) => {
  for (let i = 0; i < frames; i++) animationSystem(world, dt);
};

const GRAPH = defineAnimGraph({
  facts: { speed: { type: 'NUMBER', default: 0 } },
  vars: { walked: { type: 'BOOL', initial: false } },
  layers: [
    {
      name: 'base',
      entry: 'idle',
      states: [
        { name: 'idle', motion: { slot: 'idle' } },
        { name: 'walk', motion: { slot: 'walk' }, onEnter: { walked: true } },
      ],
      transitions: [
        { from: 'idle', to: 'walk', when: 'speed > 0.5', duration: 0.4 },
        { from: 'walk', to: 'idle', when: 'speed <= 0.5', duration: 0 },
      ],
    },
  ],
});

/** A window's sections for the instance, in the document as a window's grid */
const openSections = () => {
  const host = createEntityWindowSections({ world, entityId, windowId: 'test' });
  const grid = createDebugWindowGrid({ items: host.items, onRemove: host.dispose });
  built.push(grid.cmp);
  document.body.append(grid.cmp.elem);
  /** The window's update: the sections' updates, then the grid's refresh */
  const update = (window: EntityWindowSectionsHost = host) => {
    const rebuild = window.update();
    grid.grid.refresh();
    return rebuild;
  };
  return { host, root: grid.cmp.elem, update };
};

const getField = (root: HTMLElement, label: string) => {
  const field = [...root.querySelectorAll<HTMLElement>('.aekField')].find(
    (elem) => elem.querySelector('.aekField__label')?.textContent === label
  );
  if (!field) throw new Error(`No field "${label}"`);
  return field;
};
/** A monitor's text: a line's, or a multi-line one's text area's */
const getText = (root: HTMLElement, label: string) => {
  const field = getField(root, label);
  const area = field.querySelector<HTMLTextAreaElement>('textarea.aekMonitor__text');
  return area ? area.value : field.querySelector('.aekMonitor__value')?.textContent;
};
const getButton = (root: HTMLElement, text: string) =>
  [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === text)!;

const attach = async () => {
  expect(await setAnimationGraphAsync(entityId, GRAPH, { clips: GRAPH_TEST_CLIPS })).toBe(true);
  run(1);
};

describe('the Animation section', () => {
  test("a graph's layer, its crossfade, its last row, its Facts and Vars, from the update", async () => {
    await attach();
    const { root, update } = openSections();
    expect(getText(root, 'AnimState')).toBe('idle');
    expect(getText(root, 'Crossfade')).toBe('none');
    expect(getText(root, 'Last row')).toBe('none yet');
    expect(getText(root, 'speed')).toBe('0.000');
    expect(getText(root, 'walked')).toBe('false');
    expect(root.querySelectorAll('.aekStackedBar')).toHaveLength(2);

    setAnimationFact(entityId, 'speed', 1);
    run(2);
    update();
    expect(getText(root, 'AnimState')).toBe('walk');
    expect(getText(root, 'Crossfade')).toMatch(/^idle → walk, 25 %, 0\.30 s left$/);
    expect(getText(root, 'Last row')).toBe("#0 idle → walk, CROSSFADE 0.4 s, when 'speed > 0.5'");
    expect(getField(root, 'Last row').hasAttribute('data-flash')).toBe(true);
    expect(getText(root, 'speed')).toBe('1.000');
    expect(getText(root, 'walked')).toBe('true');
  });

  test('a graph attached and not evaluated yet has no AnimState to show', async () => {
    expect(await setAnimationGraphAsync(entityId, GRAPH, { clips: GRAPH_TEST_CLIPS })).toBe(true);
    const { root, update } = openSections();
    expect([getText(root, 'AnimState'), getText(root, 'Sync')]).toEqual(['–', 'none']);
    run(1);
    update();
    expect(getText(root, 'AnimState')).toBe('idle');
  });

  test("frozen, the rows keep the update's moment", async () => {
    await attach();
    const { host, root, update } = openSections();
    host.setFrozen(true);
    setAnimationFact(entityId, 'speed', 1);
    run(2);
    update();
    expect(getText(root, 'AnimState')).toBe('idle');
    host.setFrozen(false);
    update();
    expect(getText(root, 'AnimState')).toBe('walk');
  });

  test('the controls act on the instance: pause, step, force with a hold, reset', async () => {
    await attach();
    const { root, update } = openSections();
    const step = getButton(root, 'Step one frame');
    expect(step.getAttribute('aria-disabled') ?? String(step.disabled)).toBe('true');
    getField(root, 'Paused').querySelector('input')!.click();
    expect(data.player.paused).toBe(true);
    update();
    data.player.timeScale = 0.5;
    getButton(root, 'Step one frame').click();
    expect(data.player.stepSeconds).toBeCloseTo(0.5 / 60);

    // The entry (idle) forced and held: the speed's row waits. A force that worked logs nothing
    // (its null answer once read as "no graph runtime")
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    getButton(root, 'Force the AnimState').click();
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
    expect(data.graph!.layers[0].values[LAYER_VALUE.HELD]).toBe(1);
    setAnimationFact(entityId, 'speed', 1);
    run(2);
    update();
    expect(getText(root, 'AnimState')).toBe('idle · held');

    getButton(root, 'Reset the controls').click();
    expect(data.player.paused).toBe(false);
    expect(data.player.timeScale).toBe(1);
    expect(data.graph!.layers[0].values[LAYER_VALUE.HELD]).toBe(0);
    run(1);
    update();
    expect(getText(root, 'AnimState')).toBe('walk');
  });

  test("asks for a rebuild when the graph goes, and shows the clip player's clips then", async () => {
    await attach();
    const { update } = openSections();
    expect(update()).toBe(false);
    clearAnimationGraph(entityId);
    expect(update()).toBe(true);

    expect(playClip(entityId, 'walk')).toBe(true);
    run(1);
    const player = openSections();
    expect(getText(player.root, 'Clips')).toMatch(/^walk 1\.00 · 0\.10 \/ 1\.00 s$/);
    expect(getText(player.root, 'Status')).toBe('posed every frame');
  });

  // p406 Phase 3 section 5
  test('a Ragdoll folder while it has one: its state and bodies from the update, a rebuild when made', () => {
    const { update } = openSections();
    expect(() => getField(document.body, 'Bodies')).toThrow();
    // A stand-in ragdoll: what getRagdollState reads
    const numbers = new Float64Array(8);
    numbers[RAGDOLL_NUMBER.WEIGHT] = 0.5;
    data.ragdoll = {
      mode: 'VISUAL',
      phase: 'ACTIVE',
      pendingStart: null,
      numbers,
      bodies: new Array(14).fill({}),
    } as unknown as RagdollInstance;
    expect(update()).toBe(true);
    const made = openSections();
    made.update();
    expect(getText(made.root, 'State')).toBe('VISUAL · active · weight 0.50');
    expect(getText(made.root, 'Bodies')).toMatch(/^14 bodies/);
    data.ragdoll = null;
    expect(made.update()).toBe(true);
  });

  test("a graph's pose modifiers: a row each, what it did in the last frame", async () => {
    world.deleteEntity(entityId);
    getAnimationInstances(world).entityIds.length = 0;
    getAnimationInstances(world).data.length = 0;
    ({ id: entityId, instance: data } = createGraphTestInstance(world, undefined, 'humanoid'));
    const graph = defineAnimGraph({
      facts: { speed: { type: 'NUMBER' }, left: { type: 'NUMBER' }, forward: { type: 'NUMBER' } },
      layers: [
        {
          name: 'base',
          entry: 'walk',
          states: [
            { name: 'walk', motion: { slot: 'walk' }, match: { speed: 'speed', clamp: [1, 1] } },
          ],
        },
      ],
      modifiers: [
        { type: 'STRIDE_WARP' },
        { type: 'ORIENTATION_WARP', direction: { left: 'left', forward: 'forward' } },
        { type: 'FOOT_LOCK' },
        { type: 'FOOT_IK' },
        { type: 'AIM_YAW', yaw: 'forward', maxAngle: 60 },
      ],
    });
    // The left foot down throughout, the right never
    clearClipSetMetadata();
    const contacts = [{ foot: 'LEFT_FOOT', start: 0, end: 1 }];
    const opts = {
      clipSets: { base: defineClipSet({ clips: { walk: { clip: 'walk', contacts } } }) },
      roles: HUMANOID_ROLES,
    };
    expect(await setAnimationGraphAsync(entityId, graph, opts)).toBe(true);
    const go = (speed: number, left: number, forward: number) => {
      setAnimationFact(entityId, 'speed', speed);
      setAnimationFact(entityId, 'left', left);
      setAnimationFact(entityId, 'forward', forward);
      run(2);
    };
    go(1.4, 1, 1);
    const { root, update } = openSections();
    expect(getText(root, '1. STRIDE_WARP')).toMatch(
      /^weight 1\.00 · stride 1\.40 · pelvis \d+\.\d cm down$/
    );
    expect(getText(root, '2. ORIENTATION_WARP')).toBe(
      'weight 1.00 · hips 45.0° left (move 45.0° left, clips 0°)'
    );
    expect(getText(root, '3. FOOT_LOCK')).toMatch(
      /^weight 1\.00 · L held 1\.00 · \d+\.\d cm · R free 0\.00( · pelvis \d+\.\d cm down)?$/
    );
    // No character: no floor
    expect(getText(root, '4. FOOT_IK')).toBe('weight 1.00 · no floor');
    // The aim (here the Fact forward, 1 rad) within its largest turn
    expect(getText(root, '5. AIM_YAW')).toBe('weight 1.00 · chest 57.3° left (aim 57.3° left)');
    go(1, 0, -2);
    update();
    expect(getText(root, '5. AIM_YAW')).toBe(
      'weight 1.00 · chest 60.0° right (aim 114.6° right, clamped)'
    );
    go(1, 0, 0);
    update();
    expect(getText(root, '1. STRIDE_WARP')).toBe('weight 1.00 · stride 1 (the rate matches)');
    expect(getText(root, '2. ORIENTATION_WARP')).toBe(
      'weight 1.00 · no move or no travelling clip'
    );
  });

  test("a graph's drift: the visual's yaw against the body's and its mode, only when it has one", async () => {
    const turning = defineAnimGraph({
      facts: {},
      layers: [
        {
          name: 'base',
          entry: 'idle',
          states: [{ name: 'idle', motion: { slot: 'idle' }, yaw: 'HOLD', height: 'GROUND' }],
        },
      ],
    });
    expect(await setAnimationGraphAsync(entityId, turning, { clips: GRAPH_TEST_CLIPS })).toBe(true);
    run(1);
    const { root, update } = openSections();
    // No character: the body's height
    expect(getText(root, 'Drift')).toBe('0° · HOLD · height +0.0 cm GROUND');
    data.root.rotation.y = Math.PI / 8;
    run(1);
    update();
    expect(getText(root, 'Drift')).toBe('22.5° right · HOLD · height +0.0 cm GROUND');

    await attach();
    const plain = openSections();
    expect(() => getField(plain.root, 'Drift')).toThrow();
  });

  // p405 Phase 4
  test("a lean in the drift's row while it has one", async () => {
    const state = { relVelocity: { x: 3, y: 0, z: 0 } };
    const character = {
      id: 'hero',
      controller: {
        kind: 'DYNAMIC_CHARACTER',
        tick: () => {},
        state,
        config: { values: { height: 1.6, radius: 0.5 } },
      },
    } as unknown as CharacterObject;
    const leaning = defineAnimGraph({
      facts: {},
      drift: { lean: { halfLife: 0 } },
      layers: [
        {
          name: 'base',
          entry: 'move',
          states: [{ name: 'move', motion: { slot: 'idle' }, tilt: 'LEAN' }],
        },
      ],
    });
    expect(
      await setAnimationGraphAsync(entityId, leaning, { clips: GRAPH_TEST_CLIPS, character })
    ).toBe(true);
    run(1);
    // The velocity turned 0.1 rad in the 0.1 s frame: 1 rad/s at 3 m/s, 3°, the tilt itself none
    state.relVelocity = { x: 3 * Math.cos(0.1), y: 0, z: -3 * Math.sin(0.1) };
    run(1);
    const { root, update } = openSections();
    expect(getText(root, 'Drift')).toBe('0° · BODY · no tilt · lean 3.0°');
    // Straight on: none
    run(1);
    update();
    expect(getText(root, 'Drift')).toBe('0° · BODY · no tilt');
  });

  test("a layer's weight: as applied, with its value while it eases toward it", () => {
    const view = { layerWeight: 0.4, layerTarget: 1 } as AnimationLayerView;
    expect(formatLayerWeight(view)).toBe('0.40 → 1.00');
    view.layerWeight = 1;
    expect(formatLayerWeight(view)).toBe('1.00');
  });

  test("the actions: a current AnimState's action, the requests waiting, the last events", () => {
    const layer = {
      count: 1,
      states: Int16Array.of(1),
      isHeld: false,
      layer: {
        states: [
          { name: 'idle', action: -1 },
          { name: 'pistolFire', action: 0 },
        ],
      },
    } as unknown as AnimationLayerView;
    expect(formatCurrentState(layer, ['fire'])).toBe('pistolFire · action fire');
    layer.turn = -Math.PI / 2;
    expect(formatCurrentState(layer, ['fire'])).toBe(
      'pistolFire · action fire · turned 90.0° right'
    );
    layer.turn = 0;
    layer.isHeld = true;
    layer.states[0] = 0;
    expect(formatCurrentState(layer, ['fire'])).toBe('idle · held');
    const view = {
      graph: { graph: { actions: ['fire', 'reload'] } },
      actionWaits: Float64Array.of(-1, -1),
    } as unknown as AnimationView;
    expect(formatActionWaits(view)).toBe('none');
    view.actionWaits[1] = 0.25;
    expect(formatActionWaits(view)).toBe('reload 0.25 s');
    expect(formatActionEvents([], 0)).toBe('none yet');
    const records = [100, 400].map(
      (timeMs, i) => ({ timeMs, line: i ? 'END fire' : 'START fire' }) as unknown as EventRecord
    );
    expect(formatActionEvents(records, 1000).split('\n')).toEqual([
      'END fire 0.6 s ago',
      'START fire 0.9 s ago',
    ]);
  });

  test('the notifies: newest first with their ages, none yet without', () => {
    expect(formatNotifies([], 0)).toBe('none yet');
    const records = [100, 400].map(
      (timeMs, i) =>
        ({ timeMs, event: { notify: `n${i}`, clip: 'walk' } }) as unknown as EventRecord
    );
    expect(formatNotifies(records, 1000).split('\n')).toEqual([
      'n1 (walk) 0.6 s ago',
      'n0 (walk) 0.9 s ago',
    ]);
  });

  test('the attachments: each at its socket and bone, the bone alone by name, none without', () => {
    expect(formatAttachments([], ['hips'])).toBe('none');
    expect(
      formatAttachments(
        [
          { name: 'pistol', socket: 'weaponR', bone: 1 },
          { name: '#12', socket: 'hips', bone: 0 },
          { name: 'lantern', socket: 'carryR', bone: 1, swing: Math.PI / 18 },
          { name: 'lamp', socket: 'hips', bone: 0, swing: NaN },
        ],
        ['hips', 'hand_r']
      ).split('\n')
    ).toEqual([
      'pistol → weaponR (hand_r)',
      '#12 → hips',
      'lantern → carryR (hand_r) · swung 10.0°',
      'lamp → hips · at rest',
    ]);
  });

  test("shows its entity's last 8 notifies as the window's update read them, and stops with it", () => {
    const channel = getEventChannel('animation.notify');
    const notify = (entity: number, name: string) =>
      emitEvent(channel, {
        notify: name,
        notifyId: 0,
        time: 0,
        weight: 1,
        boneIndex: -1,
        entityId: entity,
        importId: 'test',
        clip: 'walk',
      } satisfies AnimationNotifyEvent);
    const { root, update } = openSections();
    expect(getText(root, 'Notifies')).toBe('none yet');
    for (let i = 0; i < 10; i++) notify(entityId, `n${i}`);
    notify(entityId + 1, 'other');
    // Read at the window's update only (a frozen window keeps its moment)
    expect(getText(root, 'Notifies')).toBe('none yet');
    update();
    const lines = getText(root, 'Notifies')!.split('\n');
    expect(lines).toHaveLength(8);
    expect(lines[0]).toMatch(/^n9 \(walk\) \d+\.\d s ago$/);
    expect(lines[7]).toMatch(/^n2 /);
    // Its listener is the entity's own, gone with the window
    expect(channel.entityListeners.get(entityId)).toHaveLength(1);
    for (const cmp of built.splice(0)) cmp.remove();
    expect(hasEventListeners(channel)).toBe(false);
  });
});

describe('the IK modifiers (p401 Phase 4)', () => {
  const useChain = async () => {
    world.deleteEntity(entityId);
    getAnimationInstances(world).entityIds.length = 0;
    getAnimationInstances(world).data.length = 0;
    ({ id: entityId, instance: data } = createGraphTestInstance(world, undefined, 'chain'));
    const graph = defineAnimGraph({
      facts: {},
      targets: { reach: { type: 'POINT' }, held: { type: 'POINT' } },
      layers: [
        { name: 'base', entry: 'hold', states: [{ name: 'hold', motion: { slot: 'still' } }] },
      ],
      modifiers: [
        {
          type: 'CHAIN_IK',
          from: 'link1',
          to: 'link4',
          solver: 'CCD',
          target: 'reach',
          iterations: 1,
        },
        { type: 'TWO_BONE_IK', root: 'link1', mid: 'link2', end: 'link3', target: 'held' },
      ],
    });
    expect(await setAnimationGraphAsync(entityId, graph, { clips: { still: 'still' } })).toBe(true);
    run(1);
  };

  test("each one's weight, miss and iterations, or its target unset; each target's source and place", async () => {
    await useChain();
    const { root, update } = openSections();
    expect(getText(root, '1. CHAIN_IK')).toBe('its target reach is unset');
    expect(getText(root, 'reach')).toBe('unset');
    setAnimationTarget(entityId, 'reach', { position: { x: 0, y: 3, z: 0 } });
    // A bone of its own: link1, read where the modifiers before it left it
    setAnimationTarget(entityId, 'held', { bone: 'link1' });
    run(1);
    update();
    // Past the reach: 2 m short, its one iteration
    expect(getText(root, '1. CHAIN_IK')).toBe('weight 1.00 · miss 200.0 cm · 1 iteration');
    expect(getText(root, 'reach')).toBe('world at (0.00, 3.00, 0.00)');
    expect(getText(root, 'held')).toBe('bone link1 at (0.00, 0.25, 0.00)');
    expect(getText(root, '2. TWO_BONE_IK')).toMatch(/^weight 1\.00 · miss \d+\.\d cm$/);
    // Another entity: by its debug name
    const item = world.createEntity();
    world.addComponent(item, ComponentType.OBJECT3D, {
      value: new THREE.Object3D(),
      _lastVersion: 0,
    });
    world.addComponent(item, ComponentType.DEBUG_DATA, { name: 'crate' } as never);
    setAnimationTarget(entityId, 'held', { entity: item });
    run(1);
    update();
    expect(getText(root, 'held')).toBe(`entity crate (#${item}) at (0.00, 0.00, 0.00)`);
    world.deleteEntity(item);
  });

  test("a LOOK_AT's weight, ease, target angle and misses; unset; let go past maxAngle (p403)", async () => {
    world.deleteEntity(entityId);
    getAnimationInstances(world).entityIds.length = 0;
    getAnimationInstances(world).data.length = 0;
    ({ id: entityId, instance: data } = createGraphTestInstance(world, undefined, 'humanoidEyes'));
    const graph = defineAnimGraph({
      facts: {},
      targets: { look: { type: 'POINT' } },
      layers: [
        { name: 'base', entry: 'walk', states: [{ name: 'walk', motion: { slot: 'walk' } }] },
      ],
      modifiers: [{ type: 'LOOK_AT', target: 'look', blendTime: 0, maxAngle: 60 }],
    });
    expect(
      await setAnimationGraphAsync(entityId, graph, {
        clipSets: { base: defineClipSet({ clips: { walk: 'walk' } }) },
        roles: HUMANOID_EYES_ROLES,
      })
    ).toBe(true);
    run(1);
    const { root, update } = openSections();
    expect(getText(root, '1. LOOK_AT')).toBe('its target look is unset');
    // From the head as the pose has it, 2 m out on its level
    const head = new THREE.Vector3().fromArray(data.worldMatrices, HUMANOID_EYES.head * 16 + 12);
    const lookToward = (degrees: number) => {
      const radians = (degrees * Math.PI) / 180;
      setAnimationTarget(entityId, 'look', {
        position: {
          x: head.x + 2 * Math.sin(radians),
          y: head.y,
          z: head.z + 2 * Math.cos(radians),
        },
      });
      run(1);
      update();
    };
    lookToward(30);
    expect(getText(root, '1. LOOK_AT')).toBe(
      'weight 1.00 · ease 1.00 · target 30.0° off forward · head misses 0.0° · eyes 0.0°'
    );
    lookToward(150);
    expect(getText(root, '1. LOOK_AT')).toBe('let go: target 150.0° off forward, past 60.0°');
  });

  test("an AIM_IK's error, correction and miss; why it did nothing (p403 Phase 2)", async () => {
    world.deleteEntity(entityId);
    getAnimationInstances(world).entityIds.length = 0;
    getAnimationInstances(world).data.length = 0;
    ({ id: entityId, instance: data } = createGraphTestInstance(world, undefined, 'humanoidFull'));
    const graph = defineAnimGraph({
      facts: { on: { type: 'NUMBER', default: 1 } },
      targets: { aim: { type: 'POINT' }, barrel: { type: 'TRANSFORM' } },
      layers: [
        { name: 'base', entry: 'walk', states: [{ name: 'walk', motion: { slot: 'walk' } }] },
        {
          name: 'aiming',
          weight: 'on',
          weightBlendTime: 0,
          entry: 'walk',
          states: [{ name: 'walk', motion: { slot: 'walk' } }],
        },
      ],
      modifiers: [
        { type: 'AIM_IK', target: 'aim', barrel: 'barrel', layer: 'aiming', maxCorrection: 5 },
      ],
    });
    expect(
      await setAnimationGraphAsync(entityId, graph, {
        clipSets: { base: defineClipSet({ clips: { walk: 'walk' } }) },
        roles: HUMANOID_FULL_ROLES,
      })
    ).toBe(true);
    run(1);
    const { root, update } = openSections();
    const row = () => getText(root, '1. AIM_IK');
    expect(row()).toBe('its target aim is unset');
    // The hand's +z, 12 cm ahead of the wrist
    const hand = new THREE.Matrix4().fromArray(data.worldMatrices, HUMANOID_FULL.handR * 16);
    const muzzle = new THREE.Vector3(0, 0, 0.12).applyMatrix4(hand);
    const aimToward = (left: number, up: number) => {
      const [yaw, pitch] = [left, up].map((degrees) => (degrees * Math.PI) / 180);
      setAnimationTarget(entityId, 'aim', {
        position: {
          x: muzzle.x + 5 * Math.sin(yaw) * Math.cos(pitch),
          y: muzzle.y + 5 * Math.sin(pitch),
          z: muzzle.z + 5 * Math.cos(yaw) * Math.cos(pitch),
        },
      });
      run(1);
      update();
    };
    aimToward(3, -2);
    expect(row()).toBe('its barrel barrel is unset');
    setAnimationTarget(entityId, 'barrel', {
      role: 'RIGHT_HAND',
      offset: { position: { x: 0, y: 0, z: 0.12 } },
    });
    run(1);
    update();
    expect(row()).toMatch(
      /^weight 1\.00 · barrel 3\.6° off \(3\.0° left, 2\.0° down\) · turned 3\.\d° · misses 0\.0°$/
    );
    aimToward(9, 0);
    // At the max: the muzzle's move with the turn leaves a little less than the rest of the error
    expect(row()).toMatch(
      /^weight 1\.00 · barrel 9\.0° off \(9\.0° left, 0\.0° up\) · turned 5\.0°, at the max · misses [34]\.\d°$/
    );
    setAnimationFact(entityId, 'on', 0);
    run(1);
    update();
    expect(row()).toBe('its layer aiming is out');
    setAnimationFact(entityId, 'on', 1);
    setAnimationTarget(entityId, 'barrel', { role: 'HIPS' });
    run(1);
    update();
    expect(row()).toBe(
      "its barrel isn't on a bone its spine turns (a holster, a world place, a free entity)"
    );
  });

  test("a HAND_IK's share, gap and miss; why it did nothing (p404 Phase 1), or is off", async () => {
    world.deleteEntity(entityId);
    getAnimationInstances(world).entityIds.length = 0;
    getAnimationInstances(world).data.length = 0;
    ({ id: entityId, instance: data } = createGraphTestInstance(world, undefined, 'humanoidFull'));
    const graph = defineAnimGraph({
      facts: {
        on: { type: 'NUMBER', default: 1 },
        w: { type: 'NUMBER', default: 1 },
        reach: { type: 'BOOL' },
      },
      targets: { grip: { type: 'TRANSFORM' } },
      layers: [
        {
          name: 'base',
          entry: 'still',
          states: [
            { name: 'still', motion: { slot: 'still' } },
            { name: 'reach', motion: { slot: 'reach' } },
          ],
          transitions: [{ from: 'still', to: 'reach', when: 'reach', duration: 0 }],
        },
        {
          name: 'hands',
          weight: 'on',
          entry: 'still',
          states: [{ name: 'still', motion: { slot: 'still' } }],
        },
      ],
      modifiers: [
        { type: 'HAND_IK', side: 'LEFT', target: 'grip', layer: 'hands', weight: 'w' },
        { type: 'HAND_IK', side: 'LEFT', target: 'grip', states: ['reach'] },
        { type: 'HAND_IK', side: 'RIGHT', target: 'grip', curve: 'lift' },
        // p404 Phase 2: a tip the rig lacks, so off
        { type: 'HAND_IK', side: 'RIGHT', target: 'grip', tip: 'gone' },
        // p404 Phase 4: a hand on a wall (no physics body here)
        { type: 'HAND_IK', side: 'LEFT', wall: {} },
      ],
    });
    const curves = [{ name: 'lift', from: 0.6, peak: 0.7, to: 0.8 }];
    expect(
      await setAnimationGraphAsync(entityId, graph, {
        clipSets: {
          base: defineClipSet({ clips: { still: 'sink', reach: { clip: 'sink', ik: curves } } }),
        },
        roles: HUMANOID_FULL_ROLES,
      })
    ).toBe(true);
    run(1);
    const { root, update } = openSections();
    const row = (m: number) => getText(root, `${m}. HAND_IK`);
    for (const m of [1, 2, 3]) expect(row(m)).toBe('its target grip is unset');
    const off =
      'off: its tip names the socket "gone", which the rig\'s sockets haven\'t (its *.rig.json, or the sockets option)';
    expect(row(4)).toBe(off);
    // 0.3 m ahead of the left shoulder, 0.25 m down
    const shoulder = new THREE.Vector3().setFromMatrixPosition(
      new THREE.Matrix4().fromArray(data.worldMatrices, HUMANOID_FULL.upperArmL * 16)
    );
    expect(
      setAnimationTarget(entityId, 'grip', {
        position: { x: shoulder.x + 0.05, y: shoulder.y - 0.25, z: shoulder.z + 0.3 },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
      })
    ).toBe(true);
    run(1);
    update();
    expect(row(1)).toMatch(/^weight 1\.00 · gap \d+\.\d cm · miss 0\.0 cm$/);
    expect(row(2)).toBe('out of its AnimStates');
    expect(row(3)).toBe('its curve lift is at 0');
    expect(row(4)).toBe(off);
    setAnimationFact(entityId, 'reach', true);
    run(1);
    update();
    expect(row(2)).toMatch(/^weight 1\.00 · share 1\.00 · gap \d+\.\d cm · miss 0\.0 cm$/);
    expect(row(3)).toBe('its curve lift is at 0');
    // Into the curve (0.7 s, its peak): the right hand reaching across, short of the point
    run(7);
    update();
    expect(row(3)).toMatch(/^weight 1\.00 · share 1\.00 · gap \d+\.\d cm · miss \d+\.\d cm$/);
    // The wall hand: not cast without a body; its other states as the frame writes them
    expect(row(5)).toBe('not cast (no physics body)');
    const wallValues = data.graph!.modifiers[4].values;
    const showWall = (status: number, reach: number, weight = 0) => {
      run(1);
      wallValues[MODIFIER_VALUE.HAND_WALL] = status;
      wallValues[MODIFIER_VALUE.HAND_REACH] = reach;
      wallValues[MODIFIER_VALUE.WEIGHT] = weight;
      wallValues[MODIFIER_VALUE.HAND_GAP] = weight > 0 ? 0.05 : NaN;
      wallValues[MODIFIER_VALUE.IK_MISS] = 0;
      update();
      return row(5);
    };
    expect(showWall(HAND_WALL.CLEAR, NaN)).toBe('no wall within reach');
    expect(showWall(HAND_WALL.CLEAR, 0.6)).toBe('off the wall (0.60 of the arm)');
    expect(showWall(HAND_WALL.FAR, 0.95)).toBe('the wall out of reach (0.95 of the arm)');
    expect(showWall(HAND_WALL.NEAR, 0.2)).toBe('too near the wall (0.20 of the arm)');
    expect(showWall(HAND_WALL.ON, 0.6, 0.5)).toBe(
      'weight 0.50 · on the wall (0.60 of the arm) · gap 5.0 cm · miss 0.0 cm'
    );
    setAnimationFact(entityId, 'w', 0);
    setAnimationFact(entityId, 'on', 0);
    run(1);
    update();
    expect(row(1)).toBe('skipped (weight 0)');
    setAnimationFact(entityId, 'w', 1);
    run(1);
    update();
    expect(row(1)).toBe('its layer hands is out');
  });

  test("the Draw toggles: a host's controls, held while its window is frozen", async () => {
    await useChain();
    const drawn = new Set<number>();
    const frozen: boolean[] = [];
    const section = buildAnimationSection(
      { world, entityId, windowId: 'test', isFrozen: () => false, requestRebuild: () => undefined },
      {
        modifierDraw: {
          canDraw: () => true,
          isDrawn: (m) => drawn.has(m),
          setDrawn: (m, isDrawn) => (isDrawn ? drawn.add(m) : drawn.delete(m)),
          setFrozen: (isFrozen) => frozen.push(isFrozen),
        },
      }
    );
    const grid = createDebugWindowGrid({ items: section.items });
    built.push(grid.cmp);
    document.body.append(grid.cmp.elem);
    const toggles = [...grid.cmp.elem.querySelectorAll<HTMLElement>('.aekField')]
      .filter((field) => field.querySelector('.aekField__label')?.textContent === 'Draw')
      .map((field) => field.querySelector('input')!);
    expect(toggles).toHaveLength(2);
    toggles[1].click();
    expect([...drawn]).toEqual([1]);
    toggles[1].click();
    expect([...drawn]).toEqual([]);
    section.onFreezeChange?.(true);
    section.dispose?.();
    expect(frozen).toEqual([true, false]);
  });

  test('without lines(), the Draw toggles are off and say why', async () => {
    await useChain();
    const { root } = openSections();
    const field = getField(root, 'Draw');
    expect(field.querySelector('input')!.disabled).toBe(true);
  });
});

// p405 Phase 1
describe('a SPRING_CHAIN', () => {
  test('its steps, its tip off the pose and the points on colliders; afresh, or skipped', async () => {
    world.deleteEntity(entityId);
    getAnimationInstances(world).entityIds.length = 0;
    getAnimationInstances(world).data.length = 0;
    ({ id: entityId, instance: data } = createGraphTestInstance(world, undefined, 'chain'));
    const graph = defineAnimGraph({
      facts: { w: { type: 'NUMBER', default: 1 } },
      layers: [
        { name: 'base', entry: 'hold', states: [{ name: 'hold', motion: { slot: 'still' } }] },
      ],
      modifiers: [
        {
          type: 'SPRING_CHAIN',
          from: 'base',
          to: 'link4',
          weight: 'w',
          stiffness: 0,
          // Where its second link hangs once laid level (0.5 m under the pivot): it rests on it
          colliders: [{ bone: 'base', radius: 0.1, offset: [0.5, 0, 0] }],
        },
      ],
    });
    expect(await setAnimationGraphAsync(entityId, graph, { clips: { still: 'still' } })).toBe(true);
    data.root.rotation.z = -Math.PI / 2;
    run(1);
    const { root, update } = openSections();
    expect(getText(root, '1. SPRING_CHAIN')).toBe('weight 1.00 · started afresh on the pose');
    // 0.1 s frames: 6 steps at 60 Hz
    run(1);
    update();
    expect(getText(root, '1. SPRING_CHAIN')).toMatch(
      /^weight 1\.00 · 6 steps · tip \d+\.\d cm off the pose$/
    );
    run(20);
    update();
    expect(getText(root, '1. SPRING_CHAIN')).toMatch(
      /^weight 1\.00 · 6 steps · tip \d+\.\d cm off the pose · \d+ points? on colliders$/
    );
    setAnimationFact(entityId, 'w', 0);
    run(1);
    update();
    expect(getText(root, '1. SPRING_CHAIN')).toBe('skipped (weight 0)');
  });
});

// p405 Phase 2
describe('a JIGGLE', () => {
  test('its steps and how far it is off the pose; afresh, or skipped', async () => {
    world.deleteEntity(entityId);
    getAnimationInstances(world).entityIds.length = 0;
    getAnimationInstances(world).data.length = 0;
    ({ id: entityId, instance: data } = createGraphTestInstance(world, undefined, 'chain'));
    const graph = defineAnimGraph({
      facts: { w: { type: 'NUMBER', default: 1 } },
      layers: [
        { name: 'base', entry: 'hold', states: [{ name: 'hold', motion: { slot: 'still' } }] },
      ],
      modifiers: [{ type: 'JIGGLE', bone: 'link2', weight: 'w', maxOffset: 0.03 }],
    });
    expect(await setAnimationGraphAsync(entityId, graph, { clips: { still: 'still' } })).toBe(true);
    run(1);
    const { root, update } = openSections();
    expect(getText(root, '1. JIGGLE')).toBe('weight 1.00 · started afresh on the pose');
    // Moved 5 cm a 0.1 s frame: 6 steps at 60 Hz, behind the pose
    data.root.position.x += 0.05;
    run(1);
    data.root.position.x += 0.05;
    run(1);
    update();
    expect(getText(root, '1. JIGGLE')).toMatch(
      /^weight 1\.00 · 6 steps · \d+\.\d° and \d\.\d cm off the pose$/
    );
    setAnimationFact(entityId, 'w', 0);
    run(1);
    update();
    expect(getText(root, '1. JIGGLE')).toBe('skipped (weight 0)');
  });
});

describe('the animated instance window', () => {
  test("opens for an animated instance, after a character's window", () => {
    registerAnimationInstanceWindow();
    expect(_getEntityWindowOpener(world, entityId)?.id).toBe('animationInstance');
    registerEntityWindowOpener({
      id: 'testCharacter',
      label: 'Character',
      priority: 10,
      canOpen: (w, id) => w.hasComponent(id, ComponentType.ANIMATION),
      toggle: () => undefined,
    });
    expect(_getEntityWindowOpener(world, entityId)?.id).toBe('testCharacter');
    registerEntityWindowOpener({
      id: 'testCharacter',
      label: 'Character',
      canOpen: () => false,
      toggle: () => undefined,
    });
  });
});

// p388 Phase 4
test("an instance's animation LOD: its level, rate and on screen, or why it has none", () => {
  expect([1, 2, 3, 4, 11, 12, 21, 22].map(formatLodRate)).toEqual([
    'every frame',
    'every 2nd frame',
    'every 3rd frame',
    'every 4th frame',
    'every 11th frame',
    'every 12th frame',
    'every 21st frame',
    'every 22nd frame',
  ]);
  const view = {
    lodKind: 'app',
    lodLevel: 1,
    lodLevels: 3,
    lodRate: 2,
    lodOnScreen: true,
    lodSize: 0.18,
  } as AnimationView;
  expect(formatAnimationLod(view)).toBe(
    "level 1 of 3 · every 2nd frame · on screen · size 0.180 (the app's)"
  );
  expect(formatLodStatus(view)).toBe('posed every 2nd frame');
  // Bone LOD's held bones
  Object.assign(view, { lodHeld: 30 });
  expect(formatAnimationLod(view)).toBe(
    "level 1 of 3 · every 2nd frame · on screen · size 0.180 · 30 bones held (the app's)"
  );
  Object.assign(view, { lodHeld: 1 });
  expect(formatAnimationLod(view)).toContain(' · 1 bone held (');
  Object.assign(view, { lodHeld: 0 });
  Object.assign(view, { lodKind: 'own', lodOnScreen: false, lodRate: 4, lodLevel: 2 });
  expect(formatAnimationLod(view)).toBe(
    'off screen · every 4th frame · level 2 · size 0.180 (its own)'
  );
  expect(formatLodStatus(view)).toBe('advanced off screen every 4th frame');
  Object.assign(view, { lodKind: 'NONE' });
  expect(formatAnimationLod(view)).toBe("'NONE': every frame");
  expect(formatLodStatus(view)).toBe('posed every frame');
  Object.assign(view, { lodKind: 'none' });
  expect(formatAnimationLod(view)).toBe('none: every frame');
});
