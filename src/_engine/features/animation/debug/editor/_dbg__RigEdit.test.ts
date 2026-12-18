import { describe, expect, test } from 'vitest';
import type { BoneRoleMap } from '../../graph/AnimGraphTypes';
import {
  createSocketAt,
  findMissingRoles,
  getBoneRole,
  getBoneRoles,
  getNewSocketName,
  getRoleOptions,
  getSocketBaseName,
  getSocketBone,
  getSocketNameError,
  getSocketTarget,
  getSocketTargetOptions,
  renameSocket,
  setBoneRole,
  setSocketTarget,
} from './_dbg__RigEdit';

const ROLES: BoneRoleMap = { HIPS: 'pelvis', RIGHT_HAND: 'hand_r', LEFT_HAND: 'hand_l' };

describe('roles', () => {
  test('a bone’s role and roles, and the select’s choices', () => {
    expect(getBoneRole(ROLES, 'hand_r')).toBe('RIGHT_HAND');
    expect(getBoneRole(ROLES, 'spine_01')).toBeNull();
    expect(getBoneRole(undefined, 'hand_r')).toBeNull();
    expect(getBoneRoles({ ...ROLES, ROOT: 'pelvis' }, 'pelvis').sort()).toEqual(['HIPS', 'ROOT']);
    const options = getRoleOptions(ROLES);
    expect(options[0]).toEqual({ label: 'None', value: '' });
    expect(options).toContainEqual({ label: 'HIPS · pelvis', value: 'HIPS' });
    expect(options).toContainEqual({ label: 'NECK', value: 'NECK' });
  });

  test('one role a bone: a role another bone has moves, the bone’s others go', () => {
    // A new role on a bone without one: last, the rest in order
    expect(Object.entries(setBoneRole(ROLES, 'neck_01', 'NECK'))).toEqual([
      ['HIPS', 'pelvis'],
      ['RIGHT_HAND', 'hand_r'],
      ['LEFT_HAND', 'hand_l'],
      ['NECK', 'neck_01'],
    ]);
    // Another bone's role moved here, the bone's own taken off
    expect(setBoneRole(ROLES, 'hand_r', 'LEFT_HAND')).toEqual({
      HIPS: 'pelvis',
      LEFT_HAND: 'hand_r',
    });
    // A bone with two roles keeps the one picked
    expect(setBoneRole({ ...ROLES, ROOT: 'pelvis' }, 'pelvis', 'ROOT')).toEqual({
      RIGHT_HAND: 'hand_r',
      LEFT_HAND: 'hand_l',
      ROOT: 'pelvis',
    });
    expect(setBoneRole(ROLES, 'pelvis', null)).toEqual({
      RIGHT_HAND: 'hand_r',
      LEFT_HAND: 'hand_l',
    });
    expect(setBoneRole(undefined, 'pelvis', 'HIPS')).toEqual({ HIPS: 'pelvis' });
  });

  test('the roles found by name only for roles and bones without one', () => {
    const bones = [
      { name: 'pelvis', depth: 0 },
      { name: 'spine_01', depth: 1 },
      { name: 'neck_01', depth: 2 },
      { name: 'head', depth: 3 },
      { name: 'hand_r', depth: 3 },
      { name: 'hand_l', depth: 3 },
    ];
    const found = findMissingRoles({ HIPS: 'pelvis', LEFT_HAND: 'head' }, bones);
    expect(found.HIPS).toBeUndefined();
    expect(found.LEFT_HAND).toBeUndefined();
    // head holds a role already: no HEAD found on it
    expect(found.HEAD).toBeUndefined();
    expect(found.NECK).toBe('neck_01');
    expect(found.RIGHT_HAND).toBe('hand_r');
    expect(Object.values(found)).not.toContain('pelvis');
    expect(findMissingRoles(ROLES, [])).toEqual({});
  });
});

describe('sockets', () => {
  test('a socket’s bone and place (the roles in BONE_ROLES’ order)', () => {
    expect(getSocketBone(ROLES, { role: 'RIGHT_HAND' })).toBe('hand_r');
    expect(getSocketBone(ROLES, { bone: 'spine_03', role: 'RIGHT_HAND' })).toBe('spine_03');
    expect(getSocketBone(ROLES, { role: 'HEAD' })).toBeNull();
    expect(getSocketTarget({ role: 'HIPS' })).toBe('role:HIPS');
    expect(getSocketTarget({ bone: 'spine_03', role: 'HIPS' })).toBe('bone:spine_03');
    expect(getSocketTargetOptions(ROLES, ['pelvis', 'hand_r'])).toEqual([
      { label: 'HIPS · pelvis', value: 'role:HIPS' },
      { label: 'LEFT_HAND · hand_l', value: 'role:LEFT_HAND' },
      { label: 'RIGHT_HAND · hand_r', value: 'role:RIGHT_HAND' },
      { label: 'pelvis', value: 'bone:pelvis' },
      { label: 'hand_r', value: 'bone:hand_r' },
    ]);
  });

  test('another place keeps the offset and takes the other key off', () => {
    const socket = { role: 'RIGHT_HAND' as const, position: { x: 0, y: 0.1, z: 0 }, scale: 2 };
    expect(setSocketTarget(socket, 'bone:spine_03')).toEqual({
      bone: 'spine_03',
      position: { x: 0, y: 0.1, z: 0 },
      scale: 2,
    });
    expect(setSocketTarget({ bone: 'spine_03' }, 'role:HIPS')).toEqual({ role: 'HIPS' });
    // A bone's name with a colon in it
    expect(setSocketTarget({ role: 'HIPS' }, 'bone:mixamorig:Hips')).toEqual({
      bone: 'mixamorig:Hips',
    });
  });

  test('a new socket: by role when its bone has one, named after it and free', () => {
    expect(createSocketAt(ROLES, 'hand_r')).toEqual({ role: 'RIGHT_HAND' });
    expect(createSocketAt(ROLES, 'spine_03')).toEqual({ bone: 'spine_03' });
    expect(getSocketBaseName(ROLES, 'hand_r')).toBe('rightHand');
    expect(getSocketBaseName(ROLES, 'pelvis')).toBe('hips');
    expect(getSocketBaseName(ROLES, 'spine_03')).toBe('socket');
    const sockets = { rightHand: { role: 'RIGHT_HAND' as const }, rightHand2: { bone: 'x' } };
    expect(getNewSocketName(sockets, 'rightHand')).toBe('rightHand3');
    expect(getNewSocketName(sockets, 'hips')).toBe('hips');
    expect(getNewSocketName(undefined, 'socket')).toBe('socket');
  });

  test('a name’s checks, and a rename in place', () => {
    const sockets = {
      weaponR: { role: 'RIGHT_HAND' as const },
      holsterR: { role: 'HIPS' as const },
    };
    expect(getSocketNameError(sockets, '')).toBe('A socket needs a name');
    expect(getSocketNameError(sockets, '2hand')).toMatch(/a letter, then/);
    expect(getSocketNameError(sockets, 'holsterR', 'weaponR')).toBe(
      'The rig has a socket “holsterR”'
    );
    expect(getSocketNameError(sockets, 'weaponR', 'weaponR')).toBeNull();
    expect(getSocketNameError(undefined, 'grip-1')).toBeNull();
    expect(Object.keys(renameSocket(sockets, 'weaponR', 'gunR'))).toEqual(['gunR', 'holsterR']);
    expect(renameSocket(sockets, 'weaponR', 'gunR').gunR).toBe(sockets.weaponR);
  });
});
