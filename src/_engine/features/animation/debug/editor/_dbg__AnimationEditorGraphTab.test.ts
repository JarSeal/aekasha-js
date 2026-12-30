import { afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import type { CMPHandle } from '../../../../ui/core/CMPTypes';
import { createHudRoot, getHUDRootCMP } from '../../../../ui/core/HUD';
import { registerBuiltInIcons } from '../../../../ui/core/icons/SvgIcon';
import { stubKitDomAsync } from '../../../../ui/testing/KitDom';
import { type AnimationEditorGraphCtx, getGraphTab } from './_dbg__AnimationEditorGraphTab';
import { createSandboxSolo } from './_dbg__AnimationEditorSolo';
import { createBodyControls } from './_dbg__BodyControls';
import type { SandboxSetup } from './_dbg__SandboxData';

beforeAll(async () => {
  await stubKitDomAsync();
  createHudRoot({ slot: document.getElementById('hudSlot')! });
  registerBuiltInIcons();
});

type Item = { label?: string; title?: string } & Record<string, unknown>;
let list: CMPHandle | null = null;
afterEach(() => list?.remove());

const build = (setup: SandboxSetup | null) => {
  const sandbox = {
    isActive: () => false,
    isHeld: () => false,
    isRunning: () => false,
    isLoading: () => false,
    getSetup: () => setup,
    getDefault: () => ({ characterId: 'hero', graph: 'locomotion', clipSets: ['base'] }),
    getAddableClipSets: () => ['pistol'],
    getProblem: (): string | null => null,
    getWarnings: () => [],
    getStaleReason: (): string | null => null,
    getCarryNote: () => '',
  };
  const ctx: AnimationEditorGraphCtx = {
    sandbox,
    getData: () => ({
      clipSets: { base: { importId: 'moves', clips: { idle: 'Idle' } } },
    }),
    setOn: vi.fn(),
    setSetup: vi.fn(),
    create: { graph: vi.fn(), clipSet: vi.fn() },
    body: {
      getControls: createBodyControls,
      setControls: vi.fn(),
      getBody: () => null,
      getMotion: () => null,
      restart: vi.fn(),
    },
    state: {
      getGraphDef: () => null,
      getInstance: () => null,
      createRecorder: () => ({ getRecords: () => [], dispose: () => {} }),
      facts: {
        getValues: () => undefined,
        setValues: vi.fn(),
        setTrigger: vi.fn(),
        reset: vi.fn(),
        isRunning: () => false,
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
          getGraphDef: () => null,
          getInstance: () => null,
          writeFact: vi.fn(),
        }),
        pick: vi.fn(),
        setAlone: vi.fn(),
        getClipName: () => null,
      },
    },
  };
  const tab = getGraphTab(ctx);
  const [top, sets, bottom, , state] = (tab.content as (c: unknown) => unknown[])({}) as [
    { content: Item[] },
    CMPHandle,
    { content: Item[] },
    unknown,
    CMPHandle,
  ];
  // Its tick goes with it
  state.remove();
  list = getHUDRootCMP().add(sets);
  const item = (name: string) =>
    [...top.content, ...bottom.content].find(({ label, title }) => (label ?? title) === name)!;
  return { ctx, sandbox, item, elem: sets.elem };
};

describe('the Graph tab', () => {
  test('says what the sandbox does', () => {
    const { item, sandbox } = build({ graph: 'locomotion', clipSets: ['base'] });
    const getStatus = item('Status').get as () => string;
    expect(getStatus()).toContain('Off');
    sandbox.isActive = () => true;
    sandbox.getProblem = () => 'no clip for the slot(s) idle';
    expect(getStatus()).toContain('doesn’t run: no clip');
    sandbox.getProblem = () => null;
    sandbox.isRunning = () => true;
    expect(getStatus()).toBe('Runs locomotion.');
    // Attached again as edited, a layer started afresh
    sandbox.getCarryNote = () => 'base at its entry (walk is gone)';
    expect(getStatus()).toBe(
      'Runs locomotion. The last edit started base at its entry (walk is gone).'
    );
    // Its draft doesn't compile: the older one runs
    sandbox.getStaleReason = () => "layers[0].transitions[3].when: no Fact 'sped'.";
    expect(getStatus()).toBe(
      'Runs locomotion as it was before the last edits. Its draft doesn’t run: ' +
        "layers[0].transitions[3].when: no Fact 'sped'."
    );
    sandbox.isHeld = () => true;
    expect(getStatus()).toMatch(/^locomotion as it was before the last edits, held where/);
    expect((build(null).item('Status').get as () => string)()).toContain('No graph');
  });

  test('its list takes a set off; a pick goes on top; the default is a button', () => {
    const { ctx, item, elem } = build({ graph: 'locomotion', clipSets: ['base', 'gone'] });
    expect(elem.textContent).toContain('1 slot · moves');
    expect(elem.textContent).toContain('Not in the project’s data');
    elem.querySelector<HTMLButtonElement>('button[aria-label="Take gone off"]')!.click();
    expect(ctx.setSetup).toHaveBeenLastCalledWith({ clipSets: ['base'] });
    (item('Add a clip set').onChange as (value: string) => void)('pistol');
    expect(ctx.setSetup).toHaveBeenLastCalledWith({ clipSets: ['base', 'gone', 'pistol'] });
    const reset = item('Back to the default');
    expect((reset.disabled as () => boolean)()).toBe(false);
    (reset.onClick as () => void)();
    expect(ctx.setSetup).toHaveBeenLastCalledWith(null);
    expect(
      (
        build({ graph: 'locomotion', clipSets: ['base'] }).item('Back to the default')
          .disabled as () => boolean
      )()
    ).toBe(true);
  });

  test('its New… buttons open the Create dialogs', () => {
    const { ctx, item } = build({ graph: 'locomotion', clipSets: ['base'] });
    (item('New graph…').onClick as () => void)();
    expect(ctx.create.graph).toHaveBeenCalledOnce();
    (item('New clip set…').onClick as () => void)();
    expect(ctx.create.clipSet).toHaveBeenCalledOnce();
  });
});
