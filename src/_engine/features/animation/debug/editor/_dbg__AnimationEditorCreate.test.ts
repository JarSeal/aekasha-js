import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { _openCreateDialogWith } from '../../../../debug/CreateForms';
import type { AnimationEditorData } from './_dbg__AnimationEditorAssets';
import {
  addCreatedToSandbox,
  createEditorNewDialogs,
  getNewClipSetPreset,
  getNewRigOffReason,
  getNewRigPreset,
} from './_dbg__AnimationEditorCreate';
import type { SandboxState } from './_dbg__SandboxData';

vi.mock('../../../../debug/CreateForms', () => ({ _openCreateDialogWith: vi.fn() }));

// p387 N9: the editor's "New…" buttons over the committed development data

const data = JSON.parse(
  readFileSync(new URL('../../../../../generated/generatedAppData.json', import.meta.url), 'utf8')
) as AnimationEditorData;

/** The data without a model's rig */
const withoutRig = (modelId: string): AnimationEditorData => ({
  ...data,
  rigs: Object.fromEntries(
    Object.entries(data.rigs ?? {}).filter(([, rig]) => rig.importedAsset !== modelId)
  ),
});

const createSandbox = (models: SandboxState['models'] = {}) =>
  ({ isOn: false, speed: 1, models, body: {}, facts: {} }) as unknown as SandboxState;

describe('a new rig', () => {
  it('is off for a model with one, one without a skin, and without a model', () => {
    expect(getNewRigOffReason(data, 'ualMannequin')).toBe('It has a rig: ualMannequin');
    expect(getNewRigOffReason(data, 'treasureChest')).toBe('It has no skin');
    expect(getNewRigOffReason(data, null)).toBe('No model on the stage');
    expect(getNewRigPreset(data, 'ualMannequin')).toBeNull();
  });

  it('is the model’s import, named after it, beside its JSON', () => {
    expect(getNewRigPreset(withoutRig('ualMannequin'), 'ualMannequin')).toEqual({
      id: 'ualMannequin',
      importedAsset: 'ualMannequin',
      folder: 'src/toolkit/models/characters/ualMannequin/',
    });
  });
});

describe('a new clip set', () => {
  it('takes the model’s own clips, else a library fitting its rig', () => {
    expect(getNewClipSetPreset(data, 'treasureChest')).toEqual({ importId: 'treasureChest' });
    expect(getNewClipSetPreset(data, 'aekashaMannequin')).toEqual({ importId: 'ualHumanoid' });
    expect(getNewClipSetPreset(data, null)).toEqual({});
  });
});

describe('addCreatedToSandbox', () => {
  it('puts a new graph in the model’s default setup, its sets kept, and switches it on', () => {
    const sandbox = createSandbox();
    addCreatedToSandbox(sandbox, data, 'aekashaMannequin', { graph: 'made' });
    const setup = sandbox.models.aekashaMannequin;
    expect(setup.graph).toBe('made');
    expect(setup.clipSets.length).toBeGreaterThan(0);
    expect(sandbox.isOn).toBe(true);
  });

  it('adds a new clip set over the model’s saved ones, the sandbox left as it was', () => {
    const sandbox = createSandbox({ roboticArm: { graph: 'g', clipSets: ['a'] } });
    addCreatedToSandbox(sandbox, data, 'roboticArm', { clipSet: 'made' });
    expect(sandbox.models.roboticArm).toEqual({ graph: 'g', clipSets: ['a', 'made'] });
    expect(sandbox.isOn).toBe(false);
  });
});

describe('the openers', () => {
  it("open each form with its preset, and the created file goes into the clicked model's setup", () => {
    const open = vi.mocked(_openCreateDialogWith);
    open.mockClear();
    const sandbox = createSandbox();
    let modelId: string | null = 'aekashaMannequin';
    const persist = vi.fn();
    const tab = { setId: 'humanoidPistol', slot: 'pistolIdle', filter: '' };
    const dialogs = createEditorNewDialogs({
      getData: () => withoutRig('aekashaMannequin'),
      getModelId: () => modelId,
      getSandboxState: () => sandbox,
      getClipSetTabState: () => tab,
      persist,
    });
    dialogs.rig();
    expect(open).toHaveBeenLastCalledWith('rig', {
      preset: expect.objectContaining({
        id: 'aekashaMannequin',
        importedAsset: 'aekashaMannequin',
      }),
    });
    dialogs.clipSet();
    expect(open).toHaveBeenLastCalledWith('clipSet', {
      preset: { importId: 'ualHumanoid' },
      onCreated: expect.any(Function),
    });
    // Another model on the stage by the time the file is made: the clicked one takes it
    modelId = 'treasureChest';
    open.mock.lastCall![1].onCreated!({ id: 'newSet' } as never);
    expect(sandbox.models.aekashaMannequin.clipSets.at(-1)).toBe('newSet');
    // The Clip set tab's pick too
    expect(tab).toEqual({ setId: 'newSet', slot: null, filter: '' });
    expect(persist).toHaveBeenCalledOnce();
    dialogs.graph();
    expect(open.mock.lastCall![1]).not.toHaveProperty('preset');
    open.mock.lastCall![1].onCreated!({ id: 'newGraph' } as never);
    expect([sandbox.models.treasureChest.graph, sandbox.isOn]).toEqual(['newGraph', true]);
    // No model: nothing opens
    modelId = null;
    const calls = open.mock.calls.length;
    dialogs.graph();
    dialogs.clipSet();
    dialogs.rig();
    expect(open.mock.calls.length).toBe(calls);
  });
});
