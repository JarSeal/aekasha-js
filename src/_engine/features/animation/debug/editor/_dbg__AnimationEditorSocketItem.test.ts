import { expect, test, vi } from 'vitest';
import type { AnimationEditorData } from './_dbg__AnimationEditorAssets';
import {
  BOX_ITEM,
  DEFAULT_SOCKET_ITEM,
  findItemSocket,
  getItemOptions,
  getModelSockets,
  getPreviewItem,
  getSocketItemFolder,
  type SocketItemSettings,
} from './_dbg__AnimationEditorSocketItem';

const ANIMATED = { nodes: [], skins: [], clips: [] };
const DATA = {
  importedAssets: {
    hero: { id: 'hero', __animation: ANIMATED },
    moves: { id: 'moves', __animation: ANIMATED, __vramBytes: { in: 0, out: 0 } },
    sword: { id: 'sword', debugData: { name: 'Long sword' } },
    crate: { id: 'crate', __vramBytes: { in: 5, out: 5 } },
    points: { id: 'points', __vramBytes: { in: 0, out: 0 } },
  },
  rigs: {
    hero: {
      importedAsset: 'hero',
      roles: { RIGHT_HAND: 'hand_r' },
      sockets: {
        weaponR: { role: 'RIGHT_HAND', position: { x: 0.1, y: 0, z: 0 } },
        back: { bone: 'spine_03', scale: 2 },
        tail: { role: 'HEAD' },
      },
    },
  },
} as unknown as AnimationEditorData;

const pick = (changes: Partial<SocketItemSettings>) => ({ ...DEFAULT_SOCKET_ITEM, ...changes });

test('offers the imports that draw something and are no model', () => {
  expect(getItemOptions(DATA).map(({ label }) => label)).toEqual([
    'None',
    'Test box',
    'crate',
    'Long sword',
  ]);
});

test("finds the rig JSON's sockets with their bones, the first one when the picked isn't there", () => {
  expect(getModelSockets(DATA, 'hero').map(({ name, bone }) => [name, bone])).toEqual([
    ['weaponR', 'hand_r'],
    ['back', 'spine_03'],
  ]);
  expect(findItemSocket(DATA, 'hero', pick({ socket: 'back' }))?.bone).toBe('spine_03');
  expect(findItemSocket(DATA, 'hero', pick({ socket: 'tail' }))?.name).toBe('weaponR');
  expect(findItemSocket(DATA, 'crate', pick({}))).toBeNull();
});

test("the preview's item is at the socket's bone and offset", () => {
  expect(getPreviewItem(DATA, 'hero', pick({ item: BOX_ITEM, boxSize: 0.3 }))).toEqual({
    bone: 'hand_r',
    offset: { position: { x: 0.1, y: 0, z: 0 } },
    boxSize: 0.3,
    name: 'Test box',
  });
  expect(getPreviewItem(DATA, 'hero', pick({ item: 'sword', socket: 'back' }))).toEqual({
    bone: 'spine_03',
    offset: { scale: 2 },
    name: 'Long sword',
    model: { importParams: DATA.importedAssets!.sword, material: null },
  });
  // None picked, gone from the project, or no socket to hold it
  expect(getPreviewItem(DATA, 'hero', pick({}))).toBeNull();
  expect(getPreviewItem(DATA, 'hero', pick({ item: 'gone' }))).toBeNull();
  expect(getPreviewItem(DATA, 'moves', pick({ item: BOX_ITEM }))).toBeNull();
});

test('the folder says what is held, and is off without sockets', () => {
  let modelId = 'hero';
  let settings = pick({});
  let isLoading = false;
  const setSettings = vi.fn();
  const folder = getSocketItemFolder({
    getData: () => DATA,
    getModelId: () => modelId,
    getSettings: () => settings,
    setSettings,
    isLoading: () => isLoading,
  }) as unknown as { content: Record<string, (...args: unknown[]) => unknown>[] };
  const [held, item, socket, size] = folder.content;
  expect([held.get(), item.disabled(), size.hidden()]).toEqual(['Nothing held.', false, true]);
  settings = pick({ item: BOX_ITEM });
  expect([held.get(), size.hidden()]).toEqual(['At weaponR, on hand_r.', false]);
  expect((socket.options() as { label: string }[])[0].label).toBe('weaponR (RIGHT_HAND)');
  isLoading = true;
  expect(held.get()).toBe('Loading…');
  item.onChange('', { last: true });
  expect(setSettings).toHaveBeenLastCalledWith({ item: null }, true);
  modelId = 'crate';
  expect([held.get(), item.disabled()]).toEqual([expect.stringContaining('No sockets'), true]);
});
