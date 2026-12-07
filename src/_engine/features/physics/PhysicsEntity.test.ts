import { describe, expect, it } from 'vitest';
import { addPhysicsSettleWait, settlePendingPhysicsEntities } from './PhysicsEntity';

/** A promise and its resolve / reject, to settle by hand */
const deferred = () => {
  let resolve!: () => void;
  let reject!: (err: Error) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

/** Whether `promise` has settled after the microtasks queued now have run */
const isSettledSoonAsync = async (promise: Promise<unknown>) => {
  let settled = false;
  void promise.then(() => (settled = true));
  for (let i = 0; i < 10; i++) await Promise.resolve();
  return settled;
};

// p846 Phase 1: a scene's JSON characters finish inside physics' settle
describe('settle waits (addPhysicsSettleWait)', () => {
  it('hold the settle until they resolve, a wait added meanwhile included', async () => {
    const first = deferred();
    const second = deferred();
    addPhysicsSettleWait(first.promise);
    const settle = settlePendingPhysicsEntities();
    expect(await isSettledSoonAsync(settle)).toBe(false);

    // Added while the settle waits: as a create started meanwhile, it's waited for too
    addPhysicsSettleWait(second.promise);
    first.resolve();
    expect(await isSettledSoonAsync(settle)).toBe(false);
    second.resolve();
    expect(await isSettledSoonAsync(settle)).toBe(true);
  });

  it("don't reject the settle when they reject", async () => {
    const failing = deferred();
    addPhysicsSettleWait(failing.promise);
    // The caller handles its own rejection
    failing.promise.catch(() => {});
    const settle = settlePendingPhysicsEntities();
    failing.reject(new Error('no body'));
    await expect(settle).resolves.toBeUndefined();
  });
});
