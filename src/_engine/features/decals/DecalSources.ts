// Decal sources (p396 D1): what a decal shows, by kind. A source resolves to a look, its UV rect
// in what the pool's material samples and its size in metres (if it has one), which every surface's
// patch maps its 0..1 coordinates into. `ATLAS` (a cell of a `DECAL` atlas, p309's) is built in;
// another kind is registered (`registerDecalSource`) from a feature's install or the first call of
// the code that uses it, never at a module's load.
import { getAtlasCell } from '../../kernel/assets/TextureAtlas';
import type { AtlasCellRect } from '../../kernel/assets/TextureAtlas';
import { IS_DEBUG_ENV } from '../../kernel/config/Config';
import { lwarn } from '../../utils/Logger';
import type { DecalPool } from './DecalPools';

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
 */
export type DecalSourceKind<T extends { kind: string } = { kind: string }> = {
  /** The kind its sources name (unique: namespace an app's, `'myGame.sprite'`). */
  kind: T['kind'];
  /** The source's look. Throws for a source it can't resolve. */
  resolve(source: T, ctx: DecalSourceContext): DecalSourceLook;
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
 * @param kind its name and `resolve`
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
export const registerDecalSource = <T extends { kind: string }>(kind: DecalSourceKind<T>) => {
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
    throw new Error(
      `${where}: no decal source of the kind "${kind}" is registered (registerDecalSource).`
    );
  }
  return registered;
};
