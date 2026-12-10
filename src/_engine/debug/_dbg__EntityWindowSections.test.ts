import { afterEach, describe, expect, it, vi } from 'vitest';
import { ECSWorld } from '../kernel/ecs/ECS';
import type { PropertyGridFolderItem } from '../ui/forms/PropertyGridItems';
import { createEntityWindowSections } from './_dbg__EntityWindowSections';
import {
  registerEntityWindowSection,
  type EntityWindowSection,
  type EntityWindowSectionHandle,
} from './EntityWindowSections';

// p384 G20: the sections a window shows for its entity, their order, and what the host's update
// asks of the window

const world = new ECSWorld({ id: 'entityWindowSections', maxEntities: 8 });
const removers: (() => void)[] = [];
afterEach(() => {
  for (const remove of removers.splice(0)) remove();
  vi.restoreAllMocks();
});

const register = (section: EntityWindowSection) =>
  removers.push(registerEntityWindowSection(section));

/** A section applying to the entities in `entities`, its handle's calls counted */
const createSection = (
  id: string,
  entities: Set<number>,
  extra: Partial<EntityWindowSection> & { handle?: Partial<EntityWindowSectionHandle> } = {}
) => {
  const calls = { build: 0, update: 0, dispose: 0, frozen: [] as boolean[] };
  const { handle, ...rest } = extra;
  const section: EntityWindowSection = {
    id,
    title: id,
    appliesTo: (_world, entityId) => entities.has(entityId),
    build: () => {
      calls.build++;
      return {
        items: [],
        update: () => calls.update++,
        onFreezeChange: (isFrozen) => calls.frozen.push(isFrozen),
        dispose: () => calls.dispose++,
        ...handle,
      };
    },
    ...rest,
  };
  return { section, calls };
};

const titles = (items: readonly unknown[]) =>
  (items as PropertyGridFolderItem[]).map((item) => item.title);

describe('the entity window sections', () => {
  it("shows the window's own sections, then the registered ones that apply, by order", () => {
    const entities = new Set([3]);
    register(createSection('late', entities, { order: 20 }).section);
    register(createSection('early', entities, { order: 5 }).section);
    register(createSection('other', new Set([4])).section);
    // Registering an id again replaces it in place of the old one's order
    register(createSection('early', entities, { order: 30, title: 'Early again' }).section);
    const own = createSection('own', new Set(), { handle: { title: 'Own (2)' } }).section;

    const host = createEntityWindowSections({ world, entityId: 3, windowId: 'w', own: [own] });
    expect(titles(host.items)).toEqual(['Own (2)', 'late', 'Early again']);
    expect((host.items[1] as PropertyGridFolderItem).id).toBe('late');

    // No entity: the own sections only
    const alone = createEntityWindowSections({
      world: undefined,
      entityId: undefined,
      windowId: 'w',
      own: [own],
    });
    expect(titles(alone.items)).toEqual(['Own (2)']);
  });

  it("updates the sections unless frozen, and asks for a rebuild when they're no longer current", () => {
    const entities = new Set([3]);
    const first = createSection('first', entities);
    register(first.section);
    const host = createEntityWindowSections({ world, entityId: 3, windowId: 'w' });
    expect(host.update()).toBe(false);
    expect(first.calls.update).toBe(1);

    host.setFrozen(true);
    expect(host.update()).toBe(false);
    expect(first.calls.update).toBe(1);
    host.setFrozen(false);
    expect(first.calls.frozen).toEqual([true, false]);

    // The entity no longer has what the section shows
    entities.delete(3);
    expect(host.update()).toBe(true);
    entities.add(3);
    expect(host.update()).toBe(false);

    // A section registered after the build
    const second = createSection('second', new Set([9]));
    register(second.section);
    expect(host.update()).toBe(true);
    expect(createEntityWindowSections({ world, entityId: 3, windowId: 'w' }).update()).toBe(false);
  });

  it('rebuilds when a section asks, by `needsRebuild` or `requestRebuild`', () => {
    let isStale = false;
    let requestRebuild = () => undefined as void;
    register({
      id: 'asks',
      title: 'Asks',
      appliesTo: () => true,
      build: (ctx) => {
        requestRebuild = ctx.requestRebuild;
        return { items: [], needsRebuild: () => isStale };
      },
    });
    const host = createEntityWindowSections({ world, entityId: 1, windowId: 'w' });
    expect(host.update()).toBe(false);
    isStale = true;
    expect(host.update()).toBe(true);

    isStale = false;
    const next = createEntityWindowSections({ world, entityId: 1, windowId: 'w' });
    expect(next.update()).toBe(false);
    requestRebuild();
    expect(next.update()).toBe(true);
  });

  it("shows a failed build as its folder's note, logs a failed update once, and keeps the others", () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const entities = new Set([2]);
    register({
      id: 'broken',
      title: 'Broken',
      appliesTo: () => true,
      build: () => {
        throw new Error('no data');
      },
    });
    const flaky = createSection('flaky', entities, {
      handle: {
        update: () => {
          throw new Error('bad read');
        },
      },
    });
    register(flaky.section);
    const fine = createSection('fine', entities);
    register(fine.section);

    const host = createEntityWindowSections({ world, entityId: 2, windowId: 'w' });
    expect(titles(host.items)).toEqual(['Broken', 'flaky', 'fine']);
    const note = (host.items[0] as PropertyGridFolderItem).items;
    expect(note).toHaveLength(1);
    host.update();
    host.update();
    expect(fine.calls.update).toBe(2);
    const updateLogs = error.mock.calls.filter((args) => String(args[0]).includes('update failed'));
    expect(updateLogs).toHaveLength(1);
  });

  it('disposes of every section once', () => {
    const entities = new Set([5]);
    const one = createSection('one', entities);
    register(one.section);
    const host = createEntityWindowSections({ world, entityId: 5, windowId: 'w' });
    host.dispose();
    host.dispose();
    expect(one.calls.dispose).toBe(1);
    expect(host.update()).toBe(false);
  });
});
