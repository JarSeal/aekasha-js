import fs from 'fs';
import path from 'path';
import {
  AssetsConfigSchema,
  TEXTURE_SLOTS,
  type AnimationSettings,
  type AssetOptimize,
  type AssetsConfig,
  type MeshSettings,
  type OptimizeLevel,
  type TextureSettings,
  type TextureSlot,
} from '../../src/_engine/schemas';
import { globToRegExp } from './glob';
import { ROOT } from '../paths';
import type { ProjectOptOut } from './switches';

/**
 * Resolves an asset's optimization settings (p300 §4): the built-in defaults, then
 * `assets.config.json`'s `defaults`, its matching rules (in order), the profile (the asset's own,
 * else the last matching rule's), the collider default, the cube texture default (p311 D3) and
 * the asset JSON's own overrides,
 * later wins. Within each level, a texture slot's entry merges over that level's `default`.
 * The project switches (src/CONFIG.ts, `AEK_ASSETS_OPTIMIZE`) and an `optimize: false` (or
 * `textures: false` / `mesh: false` / `animation: false`) in a rule or the asset JSON win over all
 * of it.
 * The `budget` (Phase 4, checked by `budgets.ts`) resolves through the same levels, key by key.
 */

export const ASSETS_CONFIG_FILE = path.join(ROOT, 'assets.config.json');

/** Phase 1's measured defaults (§4). `assets.config.json`'s `defaults` merge over these. */
export const BUILTIN_DEFAULTS = {
  mesh: { codec: 'meshopt', quantize: true, simplify: null, weightBits: 8 },
  // p381 Phase 1: every clip, cleaned up losslessly (within resample's tolerance)
  animation: { keep: null, stripConstantTracks: true, resample: true, cubicToLinear: true },
  textures: {
    default: {
      codec: 'uastc',
      maxSize: 1024,
      mipmaps: true,
      level: 2,
      rdo: 2,
      zstd: 18,
      quality: 128,
      normalMode: false,
    },
    normal: { rdo: 1 },
    orm: { rdo: 1 },
    metallicRoughness: { rdo: 1 },
    occlusion: { rdo: 1 },
    data: { codec: 'none' },
  },
} satisfies OptimizeLevel;

/**
 * Collider sources (DD6) aren't simplified: it changes the collider's shape and takes a
 * HEIGHTFIELD's grid apart. They're quantized and reordered like any mesh: every collider reads
 * its positions through the attribute getters and a HEIGHTFIELD its grid by position (p306 D3;
 * until then they were lossless). Applied after the profile, so only the asset's own JSON can
 * turn simplification back on.
 */
const COLLIDER_LEVEL: OptimizeLevel = { mesh: { simplify: null } };

/**
 * A cube texture's (`faces`, p311 D3) codec: ETC1S, since a UASTC sky with zstd took ~1.1 s to
 * load at 2048 per face, with 6.5× ETC1S's bytes (p311 Phase 0). Applied after the profile, like
 * the collider default, so only the asset's own JSON names another codec.
 */
const CUBE_LEVEL: OptimizeLevel = { textures: { default: { codec: 'etc1s' } } };

/** Only the keys the codec reads, so equal encodes resolve (and hash) equally. */
export type ResolvedTextureSettings =
  | {
      codec: 'uastc';
      maxSize: number | null;
      mipmaps: boolean;
      level: number;
      rdo: number;
      zstd: number;
      normalMode: boolean;
    }
  | {
      codec: 'etc1s';
      maxSize: number | null;
      mipmaps: boolean;
      quality: number;
      normalMode: boolean;
    }
  | { codec: 'none'; maxSize: number | null };

/** A GLB's geometry settings with every default filled in */
export type ResolvedMeshSettings = Required<MeshSettings>;

/** A GLB's animation settings with every default filled in */
export type ResolvedAnimationSettings = Required<AnimationSettings>;

/** A budget limit and the level that set it (eg. `the profile "prop"`) */
export type BudgetLimit = { mb: number; from: string };

/** Phase 4's budgets: not part of the cache key, they don't change what is written */
export type ResolvedBudget = {
  vramMB: BudgetLimit | null;
  downloadMB: BudgetLimit | null;
  /** The asset JSON sets its own `budget`, which replaces the per-texture ceiling */
  isOwn: boolean;
  /**
   * Every slot's settings without the asset JSON's own overrides: what its profile allows. Each
   * encoded texture's ceiling is its slot's `maxSize` at this codec's rate (§11 question 3).
   */
  profileTextures: Record<TextureSlot, ResolvedTextureSettings>;
};

/** An asset's settings after every level (`createSettingsResolver`): per side, or why it's kept
 * as it is */
export type ResolvedAssetSettings = {
  /** The profile applied, if any */
  profile: string | null;
  /** The globs of the rules that matched, in order */
  rules: string[];
  /** A standalone texture's slot (its JSON's, else the last matching rule's, else `default`) */
  slot: TextureSlot;
  /** Settings per slot, or false: keep the textures as they are */
  textures: false | Record<TextureSlot, ResolvedTextureSettings>;
  /** false: keep the geometry as it is */
  mesh: false | ResolvedMeshSettings;
  /** false: keep the clips as they are */
  animation: false | ResolvedAnimationSettings;
  budget: ResolvedBudget;
  /** Why a side is kept as it is */
  passThrough: { textures?: string; mesh?: string; animation?: string };
};

/** What the resolver resolves an asset's settings from */
export type AssetSettingsInput = {
  /** The source file's path relative to the repo root, '/'-separated */
  sourcePath: string;
  /** The asset JSON's `optimize` */
  optimize?: AssetOptimize;
  /** A GLB with collider nodes (`colliderType` extras) */
  isColliderSource?: boolean;
  /** A cube texture (`faces`, p311 D1): its codec defaults to ETC1S */
  isCubeSource?: boolean;
};

const formatIssues = (issues: { path: PropertyKey[]; message: string }[]) =>
  issues.map((issue) => ` └─ [${issue.path.join('.')}]: ${issue.message}`).join('\n');

/** Reads and validates `assets.config.json`; a missing file is an empty config. */
export const loadAssetsConfig = (file = ASSETS_CONFIG_FILE): AssetsConfig => {
  if (!fs.existsSync(file)) return {};
  let json: unknown;
  try {
    json = JSON.parse(fs.readFileSync(file, 'utf-8'));
  } catch (error) {
    throw new Error(`${path.relative(ROOT, file)}: invalid JSON (${(error as Error).message})`);
  }
  const validation = AssetsConfigSchema.safeParse(json);
  if (!validation.success) {
    throw new Error(
      `${path.relative(ROOT, file)} is invalid:\n${formatIssues(validation.error.issues)}`
    );
  }
  return validation.data;
};

const pickTextureSettings = (merged: TextureSettings): ResolvedTextureSettings => {
  const { codec, maxSize = null, mipmaps = true, normalMode = false } = merged;
  if (codec === 'none') return { codec, maxSize };
  if (codec === 'etc1s') {
    // ktx rejects Zstd with ETC1S (its BasisLZ is its own supercompression), so zstd is dropped
    return { codec, maxSize, mipmaps, quality: merged.quality ?? 128, normalMode };
  }
  return {
    codec: 'uastc',
    maxSize,
    mipmaps,
    level: merged.level ?? 2,
    rdo: merged.rdo ?? 0,
    zstd: merged.zstd ?? 0,
    normalMode,
  };
};

/**
 * Returns the resolver for a config. Throws when a rule names a profile that doesn't exist or
 * has an invalid glob; the resolver itself throws for an asset that names an unknown profile.
 * @param projectOptOut The project switches (`resolveProjectOptOut`); default: all on
 */
export const createSettingsResolver = (
  config: AssetsConfig = loadAssetsConfig(),
  projectOptOut: ProjectOptOut = {}
) => {
  const profiles = config.profiles ?? {};
  const profileNames = () => Object.keys(profiles).join(', ') || 'none';
  const rules = (config.rules ?? []).map((rule, index) => {
    if (rule.profile && !profiles[rule.profile]) {
      throw new Error(
        `assets.config.json rules[${index}] names an unknown profile "${rule.profile}" (profiles: ${profileNames()})`
      );
    }
    return { rule, regExp: globToRegExp(rule.glob) };
  });

  return (input: AssetSettingsInput): ResolvedAssetSettings => {
    const matched = rules.filter(({ regExp }) => regExp.test(input.sourcePath)).map((r) => r.rule);
    const own = input.optimize === false ? null : input.optimize;
    const passThrough: ResolvedAssetSettings['passThrough'] = {};
    const setPassThrough = (side: 'textures' | 'mesh' | 'animation', reason: string) => {
      passThrough[side] ??= reason;
    };
    const setAllPassThrough = (reason: string) => {
      for (const side of ['textures', 'mesh', 'animation'] as const) setPassThrough(side, reason);
    };

    if (projectOptOut.textures) setPassThrough('textures', projectOptOut.textures);
    if (projectOptOut.mesh) setPassThrough('mesh', projectOptOut.mesh);
    if (projectOptOut.animation) setPassThrough('animation', projectOptOut.animation);

    for (const rule of matched) {
      if (rule.optimize === false) setAllPassThrough(`optimize: false in the rule "${rule.glob}"`);
      if (rule.textures === false) {
        setPassThrough('textures', `textures: false in the rule "${rule.glob}"`);
      }
      if (rule.mesh === false) setPassThrough('mesh', `mesh: false in the rule "${rule.glob}"`);
      if (rule.animation === false) {
        setPassThrough('animation', `animation: false in the rule "${rule.glob}"`);
      }
    }
    if (input.optimize === false) setAllPassThrough('optimize: false in the asset JSON');
    if (own?.textures === false) setPassThrough('textures', 'textures: false in the asset JSON');
    if (own?.mesh === false) setPassThrough('mesh', 'mesh: false in the asset JSON');
    if (own?.animation === false) {
      setPassThrough('animation', 'animation: false in the asset JSON');
    }

    // The last matching rule's profile and slot (lib is ES2021: no findLast)
    const lastRules = [...matched].reverse();
    const profile = own?.profile ?? lastRules.find((rule) => rule.profile)?.profile ?? null;
    if (profile && !profiles[profile]) {
      throw new Error(`Unknown optimization profile "${profile}" (profiles: ${profileNames()})`);
    }

    // A level's `false` sides were handled above: only settings objects take part in merging.
    // `from` names the level in budget messages.
    const toLevel = (
      from: string,
      level?: {
        textures?: OptimizeLevel['textures'] | false;
        mesh?: OptimizeLevel['mesh'] | false;
        animation?: OptimizeLevel['animation'] | false;
        budget?: OptimizeLevel['budget'];
      }
    ): OptimizeLevel & { from: string } => ({
      from,
      textures: level?.textures || undefined,
      mesh: level?.mesh || undefined,
      animation: level?.animation || undefined,
      budget: level?.budget,
    });
    const configLevels = [
      toLevel('the built-in defaults', BUILTIN_DEFAULTS),
      toLevel('the defaults of assets.config.json', config.defaults),
      ...matched.map((rule) => toLevel(`the rule "${rule.glob}"`, rule)),
      toLevel(`the profile "${profile}"`, profile ? profiles[profile] : undefined),
      toLevel('the collider default', input.isColliderSource ? COLLIDER_LEVEL : undefined),
      toLevel('the cube texture default', input.isCubeSource ? CUBE_LEVEL : undefined),
    ];
    const ownLevel = toLevel('the asset JSON', own ?? undefined);
    const levels = [...configLevels, ownLevel];

    const resolveSlot = (slot: TextureSlot, from = levels) => {
      let merged: TextureSettings = {};
      for (const { textures } of from) {
        merged = {
          ...merged,
          ...textures?.default,
          ...(slot === 'default' ? {} : textures?.[slot]),
        };
      }
      return pickTextureSettings(merged);
    };
    const resolveSlots = (from = levels) =>
      Object.fromEntries(TEXTURE_SLOTS.map((slot) => [slot, resolveSlot(slot, from)])) as Record<
        TextureSlot,
        ResolvedTextureSettings
      >;

    let mesh: MeshSettings = {};
    let animation: AnimationSettings = {};
    for (const level of levels) {
      mesh = { ...mesh, ...level.mesh };
      animation = { ...animation, ...level.animation };
    }

    // Key by key, later wins; a null clears the limit an earlier level set
    const budget: ResolvedBudget = {
      vramMB: null,
      downloadMB: null,
      isOwn: !!ownLevel.budget,
      profileTextures: resolveSlots(configLevels),
    };
    for (const { budget: levelBudget, from } of levels) {
      for (const key of ['vramMB', 'downloadMB'] as const) {
        const mb = levelBudget?.[key];
        if (mb !== undefined) budget[key] = mb === null ? null : { mb, from };
      }
    }

    return {
      profile,
      rules: matched.map((rule) => rule.glob),
      slot: own?.slot ?? lastRules.find((rule) => rule.slot)?.slot ?? 'default',
      textures: passThrough.textures ? false : resolveSlots(),
      mesh: passThrough.mesh ? false : (mesh as ResolvedMeshSettings),
      animation: passThrough.animation ? false : (animation as ResolvedAnimationSettings),
      budget,
      passThrough,
    };
  };
};
