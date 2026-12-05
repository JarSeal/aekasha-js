import { describe, expect, it } from 'vitest';
import type * as THREE from 'three/webgpu';
import { createJobQueue, createTextureThumbnails } from './_dbg__TextureThumbnails';

/** A promise and its resolve, for a job the test finishes by hand */
const deferred = <T>() => {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

const fakeTexture = (id: string) => ({ id }) as unknown as THREE.Texture;

/** Thumbnails over a fake registry and loader: each load waits until the test lets it go */
const createFake = (maxRunning = 2) => {
  const registry = new Map<string, THREE.Texture>();
  const loads = new Map<string, ReturnType<typeof deferred<THREE.Texture | null>>>();
  const loadCalls: string[] = [];
  const drawn: string[] = [];
  const disposed: string[] = [];
  const thumbnails = createTextureThumbnails(
    {
      getRegistered: (id) => registry.get(id),
      loadAsync: (id) => {
        loadCalls.push(id);
        const load = deferred<THREE.Texture | null>();
        loads.set(id, load);
        return load.promise;
      },
      drawAsync: (texture) => {
        const { id } = texture as unknown as { id: string };
        if (id === 'broken') return Promise.reject(new Error('no draw'));
        drawn.push(id);
        return Promise.resolve(`data:${id}`);
      },
      dispose: (texture) => disposed.push((texture as unknown as { id: string }).id),
    },
    maxRunning
  );
  return { thumbnails, registry, loads, loadCalls, drawn, disposed };
};

describe('createJobQueue', () => {
  it('runs at most its limit at a time, the rest in their order', async () => {
    const queue = createJobQueue(2);
    const jobs = [0, 1, 2, 3].map(() => deferred<number>());
    const started: number[] = [];
    const results = jobs.map((job, i) =>
      queue.run(() => {
        started.push(i);
        return job.promise;
      })
    );
    const firstOutcome = results[0].then(
      () => 'resolved',
      (err: Error) => err.message
    );
    expect(started).toEqual([0, 1]);
    expect(queue.getRunning()).toBe(2);
    expect(queue.getWaiting()).toBe(2);
    jobs[1].resolve(1);
    await flush();
    expect(started).toEqual([0, 1, 2]);
    jobs[0].reject(new Error('failed'));
    await flush();
    expect(started).toEqual([0, 1, 2, 3]);
    jobs[2].resolve(2);
    jobs[3].resolve(3);
    expect(await firstOutcome).toBe('failed');
    expect(await Promise.all(results.slice(1))).toEqual([1, 2, 3]);
    expect(queue.getRunning()).toBe(0);
  });
});

describe('createTextureThumbnails', () => {
  it('loads two at a time, draws and disposes each loaded texture', async () => {
    const fake = createFake();
    const ids = ['a', 'b', 'c'];
    const urls = ids.map((id) => fake.thumbnails.getAsync(id));
    await flush();
    expect(fake.loadCalls).toEqual(['a', 'b']);
    expect(fake.thumbnails.queue.getWaiting()).toBe(1);
    fake.loads.get('a')?.resolve(fakeTexture('a'));
    await flush();
    expect(fake.loadCalls).toEqual(['a', 'b', 'c']);
    fake.loads.get('b')?.resolve(fakeTexture('b'));
    fake.loads.get('c')?.resolve(fakeTexture('c'));
    expect(await Promise.all(urls)).toEqual(['data:a', 'data:b', 'data:c']);
    expect(fake.disposed).toEqual(['a', 'b', 'c']);
  });

  it('keeps each id’s result: asked again, it neither loads nor draws', async () => {
    const fake = createFake();
    const first = fake.thumbnails.getAsync('a');
    const again = fake.thumbnails.getAsync('a');
    expect(again).toBe(first);
    await flush();
    fake.loads.get('a')?.resolve(fakeTexture('a'));
    expect(await first).toBe('data:a');
    expect(await fake.thumbnails.getAsync('a')).toBe('data:a');
    expect(fake.loadCalls).toEqual(['a']);
    expect(fake.drawn).toEqual(['a']);
  });

  it('draws a registered texture as it is, read when its turn comes', async () => {
    const fake = createFake(1);
    fake.registry.set('a', fakeTexture('a'));
    const a = fake.thumbnails.getAsync('a');
    const b = fake.thumbnails.getAsync('b');
    const c = fake.thumbnails.getAsync('c');
    await flush();
    expect(fake.loadCalls).toEqual(['b']);
    // The scene registered c while b loaded
    fake.registry.set('c', fakeTexture('c'));
    fake.loads.get('b')?.resolve(fakeTexture('b'));
    expect(await Promise.all([a, b, c])).toEqual(['data:a', 'data:b', 'data:c']);
    expect(fake.loadCalls).toEqual(['b']);
    expect(fake.disposed).toEqual(['b']);
  });

  it('resolves null for no file, a failed load or draw, and keeps it', async () => {
    const fake = createFake();
    const none = fake.thumbnails.getAsync('none');
    const failed = fake.thumbnails.getAsync('failed');
    await flush();
    fake.loads.get('none')?.resolve(null);
    fake.loads.get('failed')?.reject(new Error('404'));
    expect(await none).toBeNull();
    expect(await failed).toBeNull();
    const broken = fake.thumbnails.getAsync('broken');
    await flush();
    fake.loads.get('broken')?.resolve(fakeTexture('broken'));
    expect(await broken).toBeNull();
    expect(fake.disposed).toEqual(['broken']);
    expect(await fake.thumbnails.getAsync('failed')).toBeNull();
    expect(fake.loadCalls).toEqual(['none', 'failed', 'broken']);
  });
});
