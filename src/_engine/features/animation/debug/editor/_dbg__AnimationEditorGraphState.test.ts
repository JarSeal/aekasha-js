import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { initEnvironment } from '../../../../kernel/config/Config';
import { DEFAULT_ECS_WORLD_ID, ECSWorld } from '../../../../kernel/ecs/ECS';
import { getEventChannel, hasEventListeners } from '../../../../kernel/events/EventChannel';
import type { CMPHandle } from '../../../../ui/core/CMPTypes';
import { createHudRoot, getHUDRootCMP } from '../../../../ui/core/HUD';
import { registerBuiltInIcons } from '../../../../ui/core/icons/SvgIcon';
import { stubKitDomAsync } from '../../../../ui/testing/KitDom';
import { runWithAnimationEventSink } from '../../AnimationEventSink';
import { animationSystem, setAnimationRuntime } from '../../AnimationSystem';
import type { AnimationData } from '../../AnimationTypes';
import {
  defineAnimGraph,
  setAnimationFact,
  setAnimationGraphAsync,
} from '../../graph/AnimGraphApi';
import {
  createGraphTestInstance,
  GRAPH_TEST_CLIPS,
  graphTestRuntime,
} from '../../graph/AnimGraphTestRig';
import { createGraphStatePanel } from './_dbg__AnimationEditorGraphState';
import { createSandboxSolo } from './_dbg__AnimationEditorSolo';
import { createSandboxEvents } from './_dbg__SandboxEvents';

const GRAPH = defineAnimGraph({
  facts: { go: { type: 'BOOL' }, fire: { type: 'TRIGGER' } },
  layers: [
    {
      name: 'base',
      entry: 'idle',
      states: [
        { name: 'idle', motion: { slot: 'idle' } },
        { name: 'walk', motion: { slot: 'walk' } },
        { name: 'shot', motion: { slot: 'wave' }, action: 'fire' },
      ],
      transitions: [
        { from: 'idle', to: 'shot', when: 'fire', duration: 0 },
        { from: '*', to: 'walk', when: 'go', duration: 0 },
      ],
    },
  ],
});

// Not the default world: the section's controls act on the editor's
const world = new ECSWorld({ id: 'editorTest', maxEntities: 32, applyGlobalPlugins: false });
let entityId = -1;
let data: AnimationData;
let root: CMPHandle;

beforeAll(async () => {
  await stubKitDomAsync();
  createHudRoot({ slot: document.getElementById('hudSlot')! });
  registerBuiltInIcons();
  initEnvironment({ search: '?isDebug=true', env: { VITE_APP_ENV: 'development' } });
  new ECSWorld({ id: DEFAULT_ECS_WORLD_ID, maxEntities: 8 });
});
beforeEach(() => {
  setAnimationRuntime(graphTestRuntime);
  ({ id: entityId, instance: data } = createGraphTestInstance(world));
});
afterEach(() => {
  root.remove();
  world.deleteEntity(entityId);
});

const getText = (label: string) => {
  const field = [...root.elem.querySelectorAll<HTMLElement>('.aekField')].find(
    (elem) => elem.querySelector('.aekField__label')?.textContent === label
  );
  const area = field?.querySelector<HTMLTextAreaElement>('textarea.aekMonitor__text');
  return area ? area.value : field?.querySelector('.aekMonitor__value')?.textContent;
};
const click = (text: string) =>
  [...root.elem.querySelectorAll('button')].find((b) => b.textContent === text)!.click();

test("shows the running graph's state in its own world, its events the sink's", async () => {
  const events = createSandboxEvents();
  const { root: cmp, refresh } = createGraphStatePanel(
    {
      getGraphDef: () => GRAPH,
      getInstance: () => (data.graph ? { world, entityId, data } : null),
      createRecorder: events.createRecorder,
      facts: {
        getValues: () => undefined,
        setValues: vi.fn(),
        setTrigger: vi.fn(),
        reset: vi.fn(),
        isRunning: () => true,
      },
      masks: {
        getMask: () => null,
        setMask: vi.fn(),
        getWeights: () => null,
        canDraw: () => true,
      },
      targets: {
        ik: {
          getTarget: () => undefined,
          setOn: vi.fn(),
          setTarget: vi.fn(),
          putAtEnd: vi.fn(),
          getSockets: () => [],
        },
        isRunning: () => false,
      },
      modifierDraw: { canDraw: () => false, isDrawn: () => false, setDrawn: vi.fn() },
      solo: {
        solo: createSandboxSolo({
          getGraphDef: () => GRAPH,
          getInstance: () => data,
          writeFact: vi.fn(),
        }),
        pick: vi.fn(),
        setAlone: vi.fn(),
        getClipName: () => null,
      },
    },
    { id: 'test', uiLsKey: 'testUI' }
  );
  root = getHUDRootCMP().add(cmp);
  const run = () => {
    runWithAnimationEventSink(events.sink, () => animationSystem(world, 0.1));
    refresh();
  };
  expect(root.elem.textContent).toContain('No graph runs.');

  // Another graph builds it again
  expect(await setAnimationGraphAsync(entityId, GRAPH, { clips: GRAPH_TEST_CLIPS, world })).toBe(
    true
  );
  run();
  expect(root.elem.textContent).not.toContain('No graph runs.');
  expect(getText('AnimState')).toBe('idle');
  // The transport and the Skeleton tab have these
  expect(getText('Status')).toBeUndefined();
  expect(root.elem.textContent).not.toContain('Step one frame');
  // Nothing listens to the page's channels
  expect(hasEventListeners(getEventChannel('animation.action'))).toBe(false);

  click('Request the action');
  run();
  expect(getText('AnimState')).toBe('shot · action fire');
  expect(getText('Last actions')).toMatch(/^START fire \(base · shot\) 0\.0 s ago$/);
  setAnimationFact(entityId, 'go', true, world);
  run();
  expect(getText('Last actions')!.split('\n')[0]).toMatch(/^CUT fire/);

  // Forced and held: the row waits
  click('Force the AnimState');
  run();
  expect(getText('AnimState')).toBe('idle · held');
  click('Release the hold');
  run();
  run();
  expect(getText('AnimState')).toBe('walk');
});
