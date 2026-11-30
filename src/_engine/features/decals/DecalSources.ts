// Decal sources (p396 D1): what a decal shows, by kind. A source resolves to a look, its UV rect
// in what the pool's material samples and its size in metres (if it has one), which every surface's
// patch maps its 0..1 coordinates into. `ATLAS` (a cell of a `DECAL` atlas, p309's) is built in;
// another kind is registered (`registerDecalSource`) from a feature's install or the first call of
// the code that uses it, never at a module's load. p397 added a kind's optional parts: its code
// loaded on first use (`isLoaded`, `loadAsync`), its own scene pools (`getPool`) and its own patch
// over the surface's (`shapePatch`: the text decals' glyph quads); and a feature's kinds loaded on
// first use, kind and all (`decalState.sourceLoaders`: `TEXT`), so the first download has none.
import { getAtlasCell } from '../../kernel/assets/TextureAtlas';
import type { AtlasCellRect } from '../../kernel/assets/TextureAtlas';
import { IS_DEBUG_ENV } from '../../kernel/config/Config';
import type { ECSWorld } from '../../kernel/ecs/ECS';
import { lwarn } from '../../utils/Logger';
import { decalState } from './DecalState';
import type { DecalPatchCounts } from './DecalPatch';
import type { DecalPool } from './DecalPools';
import type { DecalPatchTarget, DecalSurfaceSpec } from './DecalSurfaces';
import type { TextDecalSource } from './TextDecalSource';

/** A cell of a `DECAL` atlas: what the toolkit's decal materials draw. */
export type AtlasDecalSource = {
  kind: 'ATLAS';
  /** The atlas (default the pool's `atlas`). */
  atlas?: string;
  /** The cell, or a list to draw one from (the pool's random stream). */
  cell: string | readonly string[];
};

/**
 * The decal sources by kind: a kind registered with {@link registerDecalSource} adds its source's
 * type here (`declare module 'aekasha/decals' { interface DecalSourceMap { … } }`), so a spawn's
 * `source` takes it.
 */
export interface DecalSourceMap {
  /** A cell of a `DECAL` atlas. */
  ATLAS: AtlasDecalSource;
  /** A font's text (`decals()` loads it with its first decal when `text()` is installed). */
  TEXT: TextDecalSource;
}

/** What a decal shows: one of {@link DecalSourceMap}'s sources. */
export type DecalSource = DecalSourceMap[keyof DecalSourceMap];

/** A source resolved: what a surface's patch maps the decal's 0..1 coordinates into. */
export type DecalSourceLook = {
  /** Names it in messages (an atlas cell's id). */
  readonly id: string;
  /** Its UV rect `[u0, v0, u1, v1]` in what the pool's material samples. */
  readonly rect: AtlasCellRect;
  /** Its size in metres along u and v, a decal's default (none: a spawn gives a size). */
  readonly size: readonly [number, number] | undefined;
};

/** What a source kind's `resolve` gets besides the source. */
export type DecalSourceContext = {
  /** The pool the decal is drawn by. */
  readonly pool: DecalPool;
  /** The pool's random stream's next number, 0..1: a choice made here replays with the scene. */
  readonly random: () => number;
  /** The kind's looks for this pool, kept with it: a look resolved once is returned again, so a spawn allocates nothing for it. */
  readonly cache: Map<string, DecalSourceLook>;
  /** The calling function's name, for messages. */
  readonly where: string;
};

/**
 * A kind of decal source, registered with {@link registerDecalSource}.
 * @template T the source it resolves
 * @template L its look: a {@link DecalSourceLook} with what its `shapePatch` reads
 */
export type DecalSourceKind<
  T extends { kind: string } = { kind: string },
  L extends DecalSourceLook = DecalSourceLook,
> = {
  /** The kind its sources name (unique: namespace an app's, `'myGame.sprite'`). */
  kind: T['kind'];
  /** The source's look. Throws for a source it can't resolve. */
  resolve(source: T, ctx: DecalSourceContext): L;
  /** Whether its code is loaded, for a kind with a `loadAsync` (default: loaded). */
  isLoaded?(): boolean;
  /**
   * Loads its code: `spawnDecalAsync`, `createDecalEntityAsync` and a scene's load await it;
   * `spawnDecal` and `resolveDecalSource` throw before it.
   */
  loadAsync?(): Promise<void>;
  /**
   * The pool a placed decal of this source goes into when it names neither a `pool` nor a
   * `material` (a source whose material follows from it: a font's text). Throws for a source it
   * can't place.
   */
  getPool?(source: T, world: ECSWorld): DecalPool;
  /**
   * Shapes a decal's patch after its surface wrote it: reads it from the place's arrays
   * (`patch.getArrays()`) and `out`, and writes its own there. Returns false for a miss (no decal
   * drawn, the place given back; a placed decal hidden): the surface took the place already, so a
   * full pool's oldest decal is gone. Throws for a patch it can't take.
   */
  shapePatch?(
    look: L,
    spec: DecalSurfaceSpec,
    patch: DecalPatchTarget,
    out: DecalPatchCounts
  ): boolean;
};

/** The `ATLAS` source: the cell's UV rect and its data's `physicalSize` */
const atlasSource: DecalSourceKind<AtlasDecalSource> = {
  kind: 'ATLAS',
  resolve: (source, ctx) => {
    const { cell } = source;
    const cellId = typeof cell === 'string' ? cell : cell[Math.floor(ctx.random() * cell.length)];
    const atlas = source.atlas ?? ctx.pool.atlas;
    if (!atlas) {
      throw new Error(
        `${ctx.where}: the decal of the cell "${cellId}" names no atlas, and the pool "${ctx.pool.id}" has none (give the pool or the source an atlas).`
      );
    }
    // The pool's own atlas by the cell's id alone: no key made per spawn
    const key = atlas === ctx.pool.atlas ? cellId : `${atlas}/${cellId}`;
    let look = ctx.cache.get(key);
    if (look) return look;
    const info = getAtlasCell(atlas, cellId);
    if (!info) {
      throw new Error(
        `${ctx.where}: the atlas "${atlas}" has no cell "${cellId}" (or no slot of it is loaded: list the pool's material in the scene JSON).`
      );
    }
    const physicalSize = (info.data as { physicalSize?: unknown } | undefined)?.physicalSize;
    look = {
      id: cellId,
      rect: info.uv,
      size:
        typeof physicalSize === 'number'
          ? [physicalSize, physicalSize]
          : Array.isArray(physicalSize)
            ? (physicalSize as [number, number])
            : undefined,
    };
    ctx.cache.set(key, look);
    return look;
  },
};

/** The registered kinds; `ATLAS` is built in */
const kinds = new Map<string, DecalSourceKind>();

/**
 * Registers a kind of decal source: a spawn whose `source.kind` is its `kind` draws what its
 * `resolve` returns. Register from a feature's `install` or the first call of the code that
 * spawns such decals, never at a module's load. A kind registered again with the same `resolve`
 * does nothing; with another the first stays (the debug env warns).
 * @template T the kind's source
 * @template L its look
 * @param kind its name and `resolve`, and its optional parts: its code's load, its pools and its
 * patch
 * @throws for `ATLAS`, which is built in
 * @example
 * ```ts
 * import { registerDecalSource } from 'aekasha/decals';
 *
 * declare module 'aekasha/decals' {
 *   interface DecalSourceMap {
 *     'myGame.wholeTexture': { kind: 'myGame.wholeTexture'; size: [number, number] };
 *   }
 * }
 *
 * // A decal showing its material's whole texture
 * registerDecalSource<{ kind: 'myGame.wholeTexture'; size: [number, number] }>({
 *   kind: 'myGame.wholeTexture',
 *   resolve: (source) => ({ id: 'whole', rect: [0, 0, 1, 1], size: source.size }),
 * });
 * ```
 */
export const registerDecalSource = <
  T extends { kind: string },
  L extends DecalSourceLook = DecalSourceLook,
>(
  kind: DecalSourceKind<T, L>
) => {
  if (kind.kind === atlasSource.kind) {
    throw new Error(`registerDecalSource: "${kind.kind}" is built in.`);
  }
  const existing = kinds.get(kind.kind);
  if (existing) {
    if (IS_DEBUG_ENV && existing.resolve !== kind.resolve) {
      lwarn(
        `registerDecalSource: "${kind.kind}" is registered with another resolve already: the first stays.`
      );
    }
    return;
  }
  kinds.set(kind.kind, kind as unknown as DecalSourceKind);
};

/**
 * The kind of a source: `ATLAS`, or a registered one.
 * @internal
 * @throws for a kind nothing registered
 */
export const getDecalSourceKind = (kind: string, where: string): DecalSourceKind => {
  if (kind === atlasSource.kind) return atlasSource as unknown as DecalSourceKind;
  const registered = kinds.get(kind);
  if (!registered) {
    if (decalState.sourceLoaders.has(kind)) throw notLoaded(kind, where);
    throw new Error(
      `${where}: no decal source of the kind "${kind}" is registered (registerDecalSource).`
    );
  }
  return registered;
};

const notLoaded = (kind: string, where: string) =>
  new Error(
    `${where}: the decal source "${kind}" loads its code on first use: spawn it with spawnDecalAsync or place it with createDecalEntityAsync (once is enough).`
  );

/**
 * The kind of a source, its code loaded.
 * @internal
 * @throws for a kind nothing registered, or whose code isn't loaded yet
 */
export const getLoadedDecalSourceKind = (kind: string, where: string): DecalSourceKind => {
  const sourceKind = getDecalSourceKind(kind, where);
  if (sourceKind.isLoaded && !sourceKind.isLoaded()) throw notLoaded(kind, where);
  return sourceKind;
};

/**
 * Whether a kind's code is loaded: false for a feature's kind not loaded yet, true for a kind
 * nothing registered or loads (its use throws, naming it).
 * @internal
 */
export const isDecalSourceLoaded = (kind: string) => {
  if (kind === atlasSource.kind) return true;
  const sourceKind = kinds.get(kind);
  if (!sourceKind) return !decalState.sourceLoaders.has(kind);
  return !sourceKind.isLoaded || sourceKind.isLoaded();
};

/**
 * Loads a kind's code, when it's loaded on first use: a feature's kind first registered by its
 * loader.
 * @internal
 * @throws (rejects) for a kind nothing registered or loads, or a failed load
 */
export const loadDecalSourceAsync = async (kind: string, where: string) => {
  const loader =
    kind === atlasSource.kind || kinds.has(kind) ? undefined : decalState.sourceLoaders.get(kind);
  if (loader) await loader();
  const sourceKind = getDecalSourceKind(kind, where);
  if (sourceKind.isLoaded && !sourceKind.isLoaded()) await sourceKind.loadAsync?.();
};
