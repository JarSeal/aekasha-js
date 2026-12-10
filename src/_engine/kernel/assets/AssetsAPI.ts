// The assets API decides where asset files are loaded and decoded: on the main thread or in
// the assets worker (AppConfig.assets). Callers never see the thread: a worker-targeted load
// that can't run in the worker (start-up failure, missing capability, timeout, error reply or
// crash) transparently re-runs on the main thread. The worker holds no cache: the main-thread
// registries stay the single source of truth.

import { getConfig, IS_DEBUG_ENV } from '../config/Config';
import type { DebugModuleRef } from '../config/DebugModules';
import { loadDebugModuleAsync, useDebug } from '../config/DebugModules';
import { initWorker } from '../loop/Workers';
import { lerror, llog, lwarn } from '../../utils/Logger';
import { releaseTransferableImage } from './import/TextureTransfer';
import {
  createNewResolver,
  isRequestPending,
  rejectRequest,
  RequestTimeoutError,
  resolveRequest,
} from '../../utils/PromiseResolver';
import type {
  AssetKind,
  AssetLoadReport,
  AssetsDownProtocol,
  AssetsFallbackCause,
  AssetsLoadGLTFResponse,
  AssetsLoadHDRTextureResponse,
  AssetsLoadTextureResponse,
  AssetsMergeGeometryResponse,
  AssetsPingResponse,
  AssetsSimplifyGeometryResponse,
  AssetsState,
  AssetsUpProtocol,
  AssetsWorkerCapabilities,
  AssetsWorkerReadyMessage,
  AssetsWorkerStatus,
  AssetsWorkerTarget,
  DracoWorkerSettings,
  KTX2WorkerSettings,
  TransferableMergePart,
} from './AssetsAPITypes';
import { AssetsProtocolType } from './AssetsAPITypes';
import type { TransferableGeometry } from './import/GeometryTransfer';
import type { ResolvedLodChainOptions } from '../../features/lod/LodChainOptions';
import type { MergeGeometryOptions } from './GeometryMergeCore';

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/** A failed worker request, with the fallback cause it maps to. */
class AssetsWorkerRequestError extends Error {
  reason: AssetsFallbackCause;
  constructor(reason: AssetsFallbackCause, message: string) {
    super(message);
    this.name = 'AssetsWorkerRequestError';
    this.reason = reason;
  }
}

/** The file itself failed in the worker (eg. an HTTP error): the main thread would fail the same
 * way, so it is passed on to the caller instead of re-running the load there. */
class AssetsSourceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AssetsSourceError';
  }
}

const DEFAULT_ASSETS_STATE: AssetsState = {
  workerTarget: 'MAIN_THREAD',
  maxConcurrentLoads: 8,
  requestTimeoutMs: 30_000,
  fallbackToMainThread: true,
};

/** The worker capability each asset kind needs (null: none). */
const REQUIRED_CAPABILITY: Record<AssetKind, keyof AssetsWorkerCapabilities | null> = {
  GLTF: 'gltfImageBitmapPath',
  TEXTURE: 'createImageBitmap',
  SIMPLIFY: null,
  MERGE: null,
  GLYPHS: null,
};

/** Each asset kind's per-kind workerTarget override. */
const KIND_TARGET_KEY: Record<
  AssetKind,
  | 'gltfWorkerTarget'
  | 'textureWorkerTarget'
  | 'simplifyWorkerTarget'
  | 'mergeWorkerTarget'
  | 'glyphWorkerTarget'
> = {
  GLTF: 'gltfWorkerTarget',
  TEXTURE: 'textureWorkerTarget',
  SIMPLIFY: 'simplifyWorkerTarget',
  MERGE: 'mergeWorkerTarget',
  GLYPHS: 'glyphWorkerTarget',
};

let assetsState: AssetsState = { ...DEFAULT_ASSETS_STATE };

let worker: Worker | null = null;
/** Settles once: with the worker, or with null when it could not be started (never retried). */
let workerStartPromise: Promise<Worker | null> | null = null;
let workerStatus: AssetsWorkerStatus = 'NOT_STARTED';
let workerFailReason: string | undefined;
let workerCapabilities: AssetsWorkerCapabilities | undefined;

/** Requests sent to the worker and not yet settled, rejected at once if the worker crashes. */
const inFlightRequestIds = new Set<number>();
/** Requests waiting for a free slot (maxConcurrentLoads), first in first out. */
const slotQueue: (() => void)[] = [];
let usedSlots = 0;

const fallbackCounts: Record<AssetsFallbackCause, number> = {
  INIT_FAILED: 0,
  CAPABILITY: 0,
  TIMEOUT: 0,
  WORKER_ERROR: 0,
  CRASHED: 0,
};
let lastFallback: { kind: AssetKind; cause: AssetsFallbackCause; detail: string } | undefined;
const warnedCauses = new Set<AssetsFallbackCause>();
/** Debug-only: the last load report per key (eg. `texture:${id}`, `import:${id}`). */
const loadReports = new Map<string, AssetLoadReport>();

/**
 * Resolves the assets config (AppConfig.assets) with its defaults. Called once from
 * InitEngine, after loadConfig(). Doesn't start the worker: the first worker-targeted request
 * does.
 * @internal
 */
export const initAssets = () => {
  const assetsConfig = getConfig().assets || {};
  assetsState = {
    workerTarget: assetsConfig.workerTarget ?? DEFAULT_ASSETS_STATE.workerTarget,
    gltfWorkerTarget: assetsConfig.gltfWorkerTarget,
    textureWorkerTarget: assetsConfig.textureWorkerTarget,
    // Unlike the loads, not the shared workerTarget: simplifying is pure CPU work
    simplifyWorkerTarget: assetsConfig.simplifyWorkerTarget ?? 'WORKER_THREAD',
    mergeWorkerTarget: assetsConfig.mergeWorkerTarget ?? 'WORKER_THREAD',
    // p395: a dynamic font's glyphs, pure CPU work; no config key (the fallback covers a worker
    // that can't)
    glyphWorkerTarget: 'WORKER_THREAD',
    maxConcurrentLoads: Math.max(
      1,
      Math.floor(assetsConfig.maxConcurrentLoads ?? DEFAULT_ASSETS_STATE.maxConcurrentLoads)
    ),
    requestTimeoutMs: Math.max(
      0,
      assetsConfig.requestTimeoutMs ?? DEFAULT_ASSETS_STATE.requestTimeoutMs
    ),
    fallbackToMainThread:
      assetsConfig.fallbackToMainThread ?? DEFAULT_ASSETS_STATE.fallbackToMainThread,
  };
};

/**
 * Returns the resolved assets config (read-only).
 * @internal
 */
export const getAssetsState = (): Readonly<AssetsState> => assetsState;

/**
 * Returns where an asset kind is loaded: its per-kind override, else the shared workerTarget.
 * @internal
 */
export const getAssetsWorkerTarget = (kind: AssetKind): AssetsWorkerTarget =>
  assetsState[KIND_TARGET_KEY[kind]] ?? assetsState.workerTarget;

/**
 * Returns the assets worker's state, and the fallbacks so far, for debug purposes.
 * @internal
 */
export const getAssetsWorkerInfo = () => ({
  status: workerStatus,
  failReason: workerFailReason,
  capabilities: workerCapabilities ? { ...workerCapabilities } : undefined,
  inFlight: inFlightRequestIds.size,
  queued: slotQueue.length,
  fallbackCounts: { ...fallbackCounts },
  lastFallback: lastFallback ? { ...lastFallback } : undefined,
});

const onWorkerError = (err: ErrorEvent) => {
  lerror(`Assets worker error: ${err.message}`);
  setWorkerFailed(`the worker crashed (${err.message})`);
};

const onWorkerMessage = (event: MessageEvent<AssetsDownProtocol>) => {
  const data = event.data;
  const requestId = data.requestId;

  if (requestId === undefined || !isRequestPending(requestId)) {
    // Not tied to a request, or a late reply to a request that already timed out (and fell
    // back): nothing uses its result, so free what the result holds
    if (data.type === AssetsProtocolType.ERROR && requestId === undefined) {
      lerror(`Error in assets worker, message: ${data.message}`);
    } else if (data.type === AssetsProtocolType.LOAD_TEXTURE) {
      data.bitmap.close();
    } else if (data.type === AssetsProtocolType.LOAD_GLTF) {
      for (const image of data.images) releaseTransferableImage(image);
    }
    return;
  }

  if (data.type === AssetsProtocolType.ERROR) {
    rejectRequest(
      requestId,
      data.isSourceError
        ? new AssetsSourceError(data.message)
        : new AssetsWorkerRequestError('WORKER_ERROR', data.message)
    );
    return;
  }
  // Pending: checked above
  resolveRequest(requestId, data);
};

/** Stops the worker for good: in-flight requests fail with CRASHED (and so fall back), queued
 * ones do so once they get a slot, and later requests fall back without trying. */
const setWorkerFailed = (reason: string) => {
  workerStatus = 'FAILED';
  workerFailReason = reason;
  worker?.terminate();
  worker = null;
  workerStartPromise = Promise.resolve(null);
  for (const requestId of [...inFlightRequestIds]) {
    rejectRequest(requestId, new AssetsWorkerRequestError('CRASHED', reason));
  }
};

/**
 * Stops the assets worker for good (a mounted engine's unmount, `mountAekasha`): it's terminated
 * if it started, and later requests fall back without starting it.
 * @internal
 */
export const stopAssetsWorker = () =>
  setWorkerFailed('The engine was unmounted (mountAekasha): the assets worker is stopped.');

/** Starts the worker on the first call; every call returns the same outcome. */
const startWorker = () => {
  if (workerStartPromise) return workerStartPromise;
  workerStatus = 'STARTING';
  // Imported here, not at load (like the worker itself, only by the first request)
  workerStartPromise = import('./worker/AssetsWorker?worker')
    .then(({ default: AssetsWorker }) =>
      initWorker<AssetsDownProtocol>({
        WorkerClass: AssetsWorker,
        name: 'Assets Worker',
        onMessage: onWorkerMessage,
        onError: onWorkerError,
        onReady: (data) => {
          workerCapabilities = (data as AssetsWorkerReadyMessage).capabilities;
        },
        timeoutMs: assetsState.requestTimeoutMs,
      })
    )
    .then((startedWorker) => {
      worker = startedWorker;
      workerStatus = 'READY';
      if (IS_DEBUG_ENV) llog('Assets worker ready, capabilities:', workerCapabilities);
      return startedWorker;
    })
    .catch((err) => {
      setWorkerFailed(
        `the worker could not be started (${err instanceof Error ? err.message : String(err)})`
      );
      return null;
    });
  return workerStartPromise;
};

const acquireSlot = () => {
  if (usedSlots < assetsState.maxConcurrentLoads) {
    usedSlots += 1;
    return Promise.resolve();
  }
  // The slot is handed over as is by releaseSlot(), so usedSlots doesn't change
  return new Promise<void>((resolve) => slotQueue.push(resolve));
};

const releaseSlot = () => {
  const next = slotQueue.shift();
  if (next) next();
  else usedSlots -= 1;
};

// p395: exported for the dynamic glyphs
/**
 * Sends one request to the worker and waits for its response, once a slot is free
 * (maxConcurrentLoads). The request timeout starts when the request is sent, not while it waits
 * in the queue. Rejects with an `AssetsWorkerRequestError`. Call it inside {@link runAssetTask}.
 * Exported for a feature's lazily loaded job (the text feature's dynamic glyphs), so the first
 * download holds no request function of a job only some apps run.
 * @internal
 */
export const requestAssetsWorker = async <R extends AssetsDownProtocol>(
  message: DistributiveOmit<AssetsUpProtocol, 'requestId'>,
  transfer: Transferable[] = []
): Promise<R> => {
  await acquireSlot();
  let requestId: number | undefined;
  try {
    const activeWorker = worker;
    if (!activeWorker) {
      throw new AssetsWorkerRequestError(
        'CRASHED',
        `the worker is not running (${workerFailReason ?? 'not started'})`
      );
    }
    return await new Promise<R>((resolve, reject) => {
      requestId = createNewResolver(resolve, { reject, timeoutMs: assetsState.requestTimeoutMs });
      inFlightRequestIds.add(requestId);
      try {
        activeWorker.postMessage({ ...message, requestId }, transfer);
      } catch (err) {
        // Eg. a DataCloneError: nothing was sent, so no reply will come
        rejectRequest(requestId, err);
      }
    });
  } catch (err) {
    if (err instanceof RequestTimeoutError) {
      throw new AssetsWorkerRequestError('TIMEOUT', `the request timed out (${err.message})`);
    }
    throw err;
  } finally {
    if (requestId !== undefined) inFlightRequestIds.delete(requestId);
    releaseSlot();
  }
};

const fallBack = async <T>(
  kind: AssetKind,
  cause: AssetsFallbackCause,
  detail: string,
  mainThreadTask: () => Promise<T>,
  startedAt: number
): Promise<{ result: T; report: AssetLoadReport }> => {
  fallbackCounts[cause] += 1;
  lastFallback = { kind, cause, detail };
  if (!assetsState.fallbackToMainThread) {
    throw new Error(`Assets worker could not load a ${kind} asset (${cause}): ${detail}.`);
  }
  if (!warnedCauses.has(cause)) {
    warnedCauses.add(cause);
    lwarn(
      `Assets worker: ${detail}. Falling back to the main thread (${kind}, cause ${cause}; warned once per cause).`
    );
  }
  const result = await mainThreadTask();
  return {
    result,
    report: {
      target: 'WORKER_THREAD',
      loadedOn: 'MAIN_THREAD',
      fallbackCause: cause,
      fallbackDetail: detail,
      durationMs: performance.now() - startedAt,
    },
  };
};

/**
 * Runs an asset load where its kind is targeted (see {@link getAssetsWorkerTarget}). A
 * worker-targeted load that can't run in the worker re-runs as `mainThreadTask` (warned once per
 * cause), or fails when AppConfig.assets.fallbackToMainThread is false. Both tasks must produce
 * the same result, so callers never depend on the thread. A load whose file itself failed in the
 * worker (eg. an HTTP error) is not re-run: its error is thrown as is. Resolves with the result
 * and a report of where the load ran (for {@link recordAssetLoadReport}).
 * @internal
 * @param kind the asset kind, which picks the target and the default capability
 * @param workerTask the load through the worker
 * @param mainThreadTask the same load on the main thread
 * @param requiredCapability the worker capability this load needs (default: the kind's own,
 * see REQUIRED_CAPABILITY), or null when it needs none
 */
export const runAssetTask = async <T>(
  kind: AssetKind,
  workerTask: () => Promise<T>,
  mainThreadTask: () => Promise<T>,
  requiredCapability: keyof AssetsWorkerCapabilities | null = REQUIRED_CAPABILITY[kind]
): Promise<{ result: T; report: AssetLoadReport }> => {
  const startedAt = performance.now();
  const target = getAssetsWorkerTarget(kind);
  if (target === 'MAIN_THREAD') {
    const result = await mainThreadTask();
    return {
      result,
      report: { target, loadedOn: target, durationMs: performance.now() - startedAt },
    };
  }

  const startedWorker = await startWorker();
  if (!startedWorker) {
    return fallBack(
      kind,
      'INIT_FAILED',
      workerFailReason || 'no worker',
      mainThreadTask,
      startedAt
    );
  }
  if (requiredCapability && !workerCapabilities?.[requiredCapability]) {
    return fallBack(
      kind,
      'CAPABILITY',
      `the worker runtime has no "${requiredCapability}" support`,
      mainThreadTask,
      startedAt
    );
  }

  let result: T;
  try {
    result = await workerTask();
  } catch (err) {
    if (err instanceof AssetsSourceError) throw err;
    const cause = err instanceof AssetsWorkerRequestError ? err.reason : 'WORKER_ERROR';
    const detail = err instanceof Error ? err.message : String(err);
    return fallBack(kind, cause, detail, mainThreadTask, startedAt);
  }
  return {
    result,
    report: { target, loadedOn: target, durationMs: performance.now() - startedAt },
  };
};

/**
 * Keeps a load's report for the debug tooling (the Assets tab's info window). Only kept in a
 * debug environment; a later report for the same key replaces the earlier one.
 * @internal
 * @param key eg. `texture:${textureId}` or `import:${importId}`
 * @param report where the load ran and how long it took, from {@link runAssetTask}
 */
export const recordAssetLoadReport = (key: string, report: AssetLoadReport) => {
  if (IS_DEBUG_ENV) loadReports.set(key, report);
};

/**
 * Returns the last recorded load report for a key (debug environment only).
 * @internal
 * @param key eg. `texture:${textureId}` or `import:${importId}`
 */
export const getAssetLoadReport = (key: string) => loadReports.get(key);

/**
 * Round-trips a PING through the assets worker, starting it if needed (whatever the
 * workerTarget: this is a debug/verification helper). Resolves with the round-trip time in ms,
 * or null when the worker could not be started or didn't answer.
 * @internal
 */
export const pingAssetsWorker = async () => {
  const startedWorker = await startWorker();
  if (!startedWorker) return null;
  const sentAt = performance.now();
  try {
    await requestAssetsWorker<AssetsPingResponse>({ type: AssetsProtocolType.PING });
  } catch (err) {
    lwarn('Assets worker PING failed:', err);
    return null;
  }
  return performance.now() - sentAt;
};

/**
 * Fetches and decodes a standard (non-HDR) image in the assets worker, with the flip and the
 * premultiplied alpha baked in (`flipY` true is what TextureLoader's default does at upload), so
 * its texture needs `flipY = false` and `premultiplyAlpha = false`. Call it inside
 * {@link runAssetTask}.
 * @internal
 * @param url absolute URL
 * @param decode.flipY flip the image vertically
 * @param decode.premultiplyAlpha premultiply the colour by the alpha
 */
export const loadTextureInWorker = async (
  url: string,
  decode: { flipY: boolean; premultiplyAlpha: boolean }
) =>
  (
    await requestAssetsWorker<AssetsLoadTextureResponse>({
      type: AssetsProtocolType.LOAD_TEXTURE,
      url,
      flipY: decode.flipY,
      premultiplyAlpha: decode.premultiplyAlpha,
    })
  ).bitmap;

/**
 * Fetches and parses an .hdr file in the assets worker (HDRLoader, HalfFloatType). Call it
 * inside {@link runAssetTask}.
 * @internal
 * @param url absolute URL
 */
export const loadHDRTextureInWorker = async (url: string) => {
  const { width, height, data } = await requestAssetsWorker<AssetsLoadHDRTextureResponse>({
    type: AssetsProtocolType.LOAD_HDR_TEXTURE,
    url,
  });
  return { width, height, data };
};

/**
 * Fetches, parses (DRACO decoded) and extracts a .glb/.gltf file in the assets worker, with the
 * same extractPrimitives() the main-thread import runs. The geometries come back as transferable
 * data (GeometryTransfer.ts's deserializeGeometry() rebuilds them). Call it inside
 * {@link runAssetTask}.
 * @internal
 * @param url absolute URL
 * @param opts.importId the import id (geometry id prefix)
 * @param opts.meshIndex only extract this node (see ImportAssetParams.meshIndex)
 * @param opts.importTextures also send the textures of the primitives' glTF material slots
 * (TextureTransfer.ts's deserializeTexture() rebuilds them)
 * @param opts.draco the main thread's DRACO settings (DracoDecoder.ts's getDracoWorkerSettings())
 * @param opts.ktx2 the main thread's KTX2 settings (KTX2.ts's getKTX2WorkerSettings())
 * @param opts.readLodChains also send the file's prebuilt LOD chains (the `lod()` feature's)
 * @param opts.readAnimation also send the file's skins and clips (the `animation()` feature's)
 */
export const loadGLTFInWorker = (
  url: string,
  opts: {
    importId: string;
    meshIndex?: number | number[];
    importTextures: boolean;
    draco: DracoWorkerSettings;
    ktx2: KTX2WorkerSettings | null;
    readLodChains: boolean;
    readAnimation: boolean;
  }
) =>
  requestAssetsWorker<AssetsLoadGLTFResponse>({
    type: AssetsProtocolType.LOAD_GLTF,
    url,
    importId: opts.importId,
    ...(opts.meshIndex !== undefined ? { meshIndex: opts.meshIndex } : {}),
    importTextures: opts.importTextures,
    draco: opts.draco,
    ktx2: opts.ktx2,
    readLodChains: opts.readLodChains,
    readAnimation: opts.readAnimation,
  });

/**
 * Simplifies a geometry into LOD levels in the assets worker (features/lod/LodSimplify.ts's
 * simplifyLodChain()). The geometry's arrays are transferred: pass copies. Call it inside
 * {@link runAssetTask}.
 * @internal
 * @param geometry the base geometry (serializeGeometry() with `copy`)
 * @param options resolved chain options
 * @param transfer the geometry's ArrayBuffers
 */
export const simplifyGeometryInWorker = async (
  geometry: TransferableGeometry,
  options: ResolvedLodChainOptions,
  transfer: Set<ArrayBuffer>
) =>
  (
    await requestAssetsWorker<AssetsSimplifyGeometryResponse>(
      { type: AssetsProtocolType.SIMPLIFY_GEOMETRY, geometry, options },
      [...transfer]
    )
  ).result;

/**
 * Merges geometries in the assets worker (GeometryMergeCore.ts's mergeGeometryPartsCore()). The
 * geometries' arrays are transferred: pass copies. Call it inside {@link runAssetTask}.
 * @internal
 * @param geometries the parts' geometries, each once (serializeGeometry() with `copy`)
 * @param parts the parts, each naming its geometry by index
 * @param options the groups, attributes and index the result gets
 * @param transfer the geometries' ArrayBuffers
 * @returns the merged geometry (deserializeGeometry() rebuilds it) and the merge's warnings
 */
export const mergeGeometryInWorker = async (
  geometries: TransferableGeometry[],
  parts: TransferableMergePart[],
  options: MergeGeometryOptions,
  transfer: Set<ArrayBuffer>
) => {
  const { geometry, warnings } = await requestAssetsWorker<AssetsMergeGeometryResponse>(
    { type: AssetsProtocolType.MERGE_GEOMETRY, geometries, parts, options },
    [...transfer]
  );
  return { geometry, warnings };
};

// Debug
let debugGUI: DebugModuleRef<typeof import('./debug/_dbg__Assets')> | null = null;

/**
 * Creates the Assets debugger tab (the loaded textures and geometries, imported ones included).
 * Debug env only: the boot's debug step after `start`.
 * @internal
 */
export const createAssetsDebugGUI = async () => {
  debugGUI = await loadDebugModuleAsync(() => import('./debug/_dbg__Assets'));
  useDebug(debugGUI)?._createAssetsDebugGUI();
};
