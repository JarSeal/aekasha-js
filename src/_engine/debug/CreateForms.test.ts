import { afterEach, describe, expect, it, vi } from 'vitest';
import { lwarn } from '../utils/Logger';
import {
  _getCreateForm,
  _getCreateForms,
  openCreateDialog,
  registerCreateForm,
  type CreateFormDef,
} from './CreateForms';

vi.mock(import('../utils/Logger'), async (importOriginal) => ({
  ...(await importOriginal()),
  lwarn: vi.fn(),
}));

const form = (type: string, label = type): CreateFormDef => ({
  type,
  label,
  group: 'SCENE',
  idSpace: type,
  suffix: `.${type}.json`,
  fields: [],
  defaultFolder: () => 'src/app/',
  toFiles: () => [],
});

const removers: (() => void)[] = [];
afterEach(() => {
  while (removers.length) removers.pop()!();
});

describe('the create forms’ registry (p842 D1)', () => {
  it('keeps the forms in registration order; a type again replaces its form', () => {
    removers.push(registerCreateForm(form('camera')), registerCreateForm(form('light')));
    const camera2 = form('camera', 'Camera 2');
    removers.push(registerCreateForm(camera2));
    expect(_getCreateForms().map((def) => def.label)).toEqual(['Camera 2', 'light']);
    expect(_getCreateForm('camera')).toBe(camera2);
  });

  it('removes a form by its remover, not one that replaced it', () => {
    const removeOld = registerCreateForm(form('fog'));
    const newer = form('fog', 'Fog');
    removers.push(registerCreateForm(newer));
    removeOld();
    expect(_getCreateForm('fog')).toBe(newer);
    removers.pop()!();
    expect(_getCreateForm('fog')).toBeUndefined();
  });

  it('warns about an unknown type and opens nothing', () => {
    openCreateDialog('nothing');
    expect(lwarn).toHaveBeenCalledWith('openCreateDialog: no create form "nothing" is registered');
  });
});
