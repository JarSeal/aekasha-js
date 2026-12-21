// p387 Phase 2 (section 3)
/**
 * The animation editor's edits of a clip set's slots, pure: the slots as the Clip set tab's list
 * shows them (the slot, its clip or its variants, the kinds of metadata it holds), a clip reference
 * as the set writes it (a bare name in its `importId`, else `{ importId, name }`), a slot's or a
 * variant's clip changed (its metadata kept while the clip stays the same: the metadata is the
 * clip's), its variants added, removed and weighted (one left is a plain clip again), a slot
 * renamed in its place, a new slot's name, and the set's `importId` changed with every clip kept
 * (each reference written again). Each returns the new value; the tab writes it through
 * `editAsset`.
 */
import type { AnimationClipRef } from '../../AnimationTypes';
import type { ClipDef, ClipSetDef, ClipSlotDef, ClipVariantDef } from '../../graph/AnimGraphTypes';
import { type EditorClipRef, getClipKey } from './_dbg__AnimationEditorAssets';
import { METADATA_KINDS, type MetadataKind } from './_dbg__ClipDraft';

/** A slot's clips: its one clip, or its variants. */
export type SlotVariant = { clip: ClipDef; weight?: number };

/** A slot as the tab's list shows it. */
export type SlotRow = {
  slot: string;
  /** Its clip's name, or its variants' count and names */
  text: string;
  /** The kinds of metadata its clips hold */
  kinds: MetadataKind[];
};

/** Whether a slot holds variants (else one clip). */
export const hasVariants = (def: ClipSlotDef): def is { variants: readonly ClipVariantDef[] } =>
  typeof def === 'object' && 'variants' in def;

/** A clip definition's reference: its `clip` when it holds metadata. */
export const readClipRef = (def: ClipDef): AnimationClipRef =>
  typeof def === 'object' && 'clip' in def ? def.clip : def;

/** A reference's clip: a bare name is the set's `importId`'s, without one the model's. */
export const resolveClipRef = (
  ref: AnimationClipRef,
  set: Pick<ClipSetDef, 'importId'>,
  modelId: string
): EditorClipRef =>
  typeof ref === 'string' ? { importId: set.importId ?? modelId, name: ref } : ref;

/** A slot's clips: its variants, or its one clip as one. */
export const listSlotVariants = (def: ClipSlotDef): SlotVariant[] =>
  hasVariants(def) ? def.variants.map((variant) => ({ ...variant })) : [{ clip: def }];

/** The kinds of metadata a clip definition holds. */
export const getClipDefKinds = (def: ClipDef): MetadataKind[] =>
  typeof def === 'object' && 'clip' in def
    ? METADATA_KINDS.filter((kind) => {
        const value = def[kind];
        return Array.isArray(value) ? value.length > 0 : value !== undefined;
      })
    : [];

/** A clip as the list names it: its bare name in the set's import, else `importId/name` */
const formatClip = (clip: EditorClipRef, set: Pick<ClipSetDef, 'importId'>) =>
  clip.importId === set.importId ? clip.name : getClipKey(clip);

/** The set's slots as the list shows them, in the file's order. */
export const listSlotRows = (set: ClipSetDef, modelId: string): SlotRow[] =>
  Object.entries(set.clips).map(([slot, def]) => {
    const variants = listSlotVariants(def);
    const names = variants.map(({ clip }) =>
      formatClip(resolveClipRef(readClipRef(clip), set, modelId), set)
    );
    const kinds = new Set(variants.flatMap(({ clip }) => getClipDefKinds(clip)));
    return {
      slot,
      text: hasVariants(def) ? `${names.length} variants: ${names.join(', ')}` : names[0],
      kinds: METADATA_KINDS.filter((kind) => kinds.has(kind)),
    };
  });

/** A clip's reference as a set writes it: its bare name when the set's `importId` is its import,
 * else `{ importId, name }` (a set without an `importId` names every clip so). */
export const toClipRef = (
  set: Pick<ClipSetDef, 'importId'>,
  clip: EditorClipRef
): AnimationClipRef =>
  set.importId === clip.importId ? clip.name : { importId: clip.importId, name: clip.name };

/** Whether two references name one clip in a set */
const isSameClip = (
  a: AnimationClipRef,
  b: EditorClipRef,
  set: Pick<ClipSetDef, 'importId'>,
  modelId: string
) => getClipKey(resolveClipRef(a, set, modelId)) === getClipKey(b);

/**
 * A clip definition naming another clip: as it is when the clip is the one it names (its metadata
 * kept), else the plain reference (the metadata was the other clip's).
 */
export const setDefClip = (
  def: ClipDef,
  clip: EditorClipRef,
  set: Pick<ClipSetDef, 'importId'>,
  modelId: string
): ClipDef => (isSameClip(readClipRef(def), clip, set, modelId) ? def : toClipRef(set, clip));

/** A slot from its variants: one variant is its plain clip, its weight dropped */
const fromVariants = (variants: readonly SlotVariant[]): ClipSlotDef =>
  variants.length === 1
    ? variants[0].clip
    : {
        variants: variants.map(({ clip, weight }) => ({
          clip,
          ...(weight !== undefined && { weight }),
        })),
      };

/** A slot with a variant's clip changed (`index` 0 the clip of a slot of one). */
export const setVariantClip = (
  def: ClipSlotDef,
  index: number,
  clip: EditorClipRef,
  set: Pick<ClipSetDef, 'importId'>,
  modelId: string
): ClipSlotDef => {
  const variants = listSlotVariants(def);
  if (!variants[index]) return def;
  variants[index] = {
    ...variants[index],
    clip: setDefClip(variants[index].clip, clip, set, modelId),
  };
  return hasVariants(def) ? fromVariants(variants) : variants[0].clip;
};

/** A slot with a variant's weight changed (1, the default, left out); a slot of one has none. */
export const setVariantWeight = (def: ClipSlotDef, index: number, weight: number): ClipSlotDef => {
  if (!hasVariants(def) || !def.variants[index]) return def;
  const variants = listSlotVariants(def);
  variants[index] = { clip: variants[index].clip, ...(weight !== 1 && { weight }) };
  return fromVariants(variants);
};

/** A slot with a variant more, the clip given (a slot of one clip becomes variants). */
export const addVariant = (
  def: ClipSlotDef,
  clip: EditorClipRef,
  set: Pick<ClipSetDef, 'importId'>
): ClipSlotDef => ({
  variants: [...listSlotVariants(def), { clip: toClipRef(set, clip) }].map(
    ({ clip: c, weight }) => ({
      clip: c,
      ...(weight !== undefined && { weight }),
    })
  ),
});

/** A slot without a variant; the last one left is a plain clip again. Null: a slot of one clip has
 * none to take out. */
export const removeVariant = (def: ClipSlotDef, index: number): ClipSlotDef | null => {
  if (!hasVariants(def) || def.variants.length < 2 || !def.variants[index]) return null;
  return fromVariants(listSlotVariants(def).filter((_, i) => i !== index));
};

/** The set's slots with one renamed, their order kept. */
export const renameSlot = (
  clips: Readonly<Record<string, ClipSlotDef>>,
  from: string,
  to: string
): Record<string, ClipSlotDef> =>
  Object.fromEntries(Object.entries(clips).map(([slot, def]) => [slot === from ? to : slot, def]));

/** A new slot's name: `base`, else `base2`, `base3`… */
export const getNewSlotName = (clips: Readonly<Record<string, unknown>>, base: string) => {
  let slot = base;
  for (let n = 2; slot in clips; n++) slot = `${base}${n}`;
  return slot;
};

/** A slot's clips as keys (`importId/name`), in order. */
export const getSlotClipKeys = (
  def: ClipSlotDef,
  set: Pick<ClipSetDef, 'importId'>,
  modelId: string
) =>
  listSlotVariants(def).map(({ clip }) =>
    getClipKey(resolveClipRef(readClipRef(clip), set, modelId))
  );

type Json = Record<string, unknown>;

/** A clip definition with its reference written again for the new `importId` */
const reExpressDef = (
  def: ClipDef,
  from: Pick<ClipSetDef, 'importId'>,
  to: Pick<ClipSetDef, 'importId'>,
  modelId: string
): ClipDef => {
  const ref = toClipRef(to, resolveClipRef(readClipRef(def), from, modelId));
  return typeof def === 'object' && 'clip' in def ? { ...def, clip: ref } : ref;
};

/**
 * A clip set's document with another `importId` (undefined takes it out), every slot naming the
 * clip it named: each bare name written again as `{ importId, name }` or the other way round. In a
 * set without an `importId` a bare name is the model's (`modelId`): it's written as that import's.
 * The keys keep their order, a new `importId` before `clips`.
 */
export const setClipSetImport = (
  doc: Json,
  importId: string | undefined,
  modelId: string
): Json => {
  const from = { importId: doc.importId as string | undefined };
  const to = { importId };
  const clips = Object.fromEntries(
    Object.entries((doc.clips ?? {}) as Record<string, ClipSlotDef>).map(([slot, def]) => [
      slot,
      hasVariants(def)
        ? {
            variants: def.variants.map((v) => ({
              ...v,
              clip: reExpressDef(v.clip, from, to, modelId),
            })),
          }
        : reExpressDef(def, from, to, modelId),
    ])
  );
  const next: Json = {};
  for (const [key, value] of Object.entries(doc)) {
    if (key === 'importId') continue;
    if (key === 'clips' && importId !== undefined) next.importId = importId;
    next[key] = key === 'clips' ? clips : value;
  }
  if (!('clips' in doc)) {
    if (importId !== undefined) next.importId = importId;
    next.clips = clips;
  }
  return next;
};
