// p384 Phase 4 (G18), moved out of the gather by p387 Phase 2 (section 1)
/**
 * What the gather refuses in a rig, a clip set or a graph beyond its schema, as `path: problem`
 * lines: a rig's import, its roles' and sockets' bones in the import's skeleton and its sockets'
 * roles (`getRigErrors`); a clip set's imports, its clips in their imports and each marker's,
 * notify's and contact's time within its clip (`getClipSetErrors`); a graph's compile problems
 * (`getAnimGraphErrors`). An import's skeleton and clips are its animation manifest's
 * (`__animation`, the development data's, from the asset pipeline's run): without one, only what
 * doesn't need it is checked. The gather (`devTools/gather/animation.ts`) and the animation
 * editor's saves (`debug/editor/_dbg__AnimationEditorSave.ts`) run the same checks, so the editor
 * refuses what the gather would. No shipping code imports it.
 */
import type { AnimationManifest } from '../../schemas/AnimationManifestSchema';
import type { AnimGraphAsset, ClipSetAsset, RigAsset } from './AnimationSchema';
import { compileAnimGraph } from './graph/AnimGraphCompile';

/**
 * The imports the checks look up, by id: an import's animation manifest, when the pipeline's run
 * gave it one.
 * @internal
 */
export type AnimationCheckImports = {
  importedAssets: Readonly<Record<string, { __animation?: AnimationManifest } | undefined>>;
};

/** A clip's time may pass its duration by this much (the manifest's and a tool's rounding) */
const TIME_SLACK = 1e-3;

/** An import's animation manifest, when the run gave it one (development data) */
const getAnimationManifest = (imports: AnimationCheckImports, importId: string) =>
  imports.importedAssets[importId]?.__animation;

/** A clip of a clip set: a slot's (not its variants) or a variant's */
type SetClip = Exclude<ClipSetAsset['clips'][string], { variants: unknown }>;

/**
 * A clip set's clips as `[path, clip]`: its slots' clips and their variants'.
 * @internal
 */
export const listSetClips = (set: Pick<ClipSetAsset, 'clips'>): (readonly [string, SetClip])[] =>
  Object.entries(set.clips).flatMap(([slot, def]) =>
    typeof def === 'object' && 'variants' in def
      ? def.variants.map(({ clip }, i) => [`clips.${slot}.variants.${i}.clip`, clip] as const)
      : [[`clips.${slot}`, def] as const]
  );

/**
 * A clip of a set as its parts: its import (none for a bare name without the set's `importId`: the
 * instance's own), its name, and its markers', notifies' and contacts' times.
 * @internal
 */
export const readSetClip = (set: Pick<ClipSetAsset, 'importId'>, def: SetClip) => {
  const withMetadata = typeof def === 'object' && 'clip' in def ? def : undefined;
  const ref = typeof def === 'object' && 'clip' in def ? def.clip : def;
  const { importId, name } = typeof ref === 'string' ? { importId: set.importId, name: ref } : ref;
  const times = [
    ...(withMetadata?.markers ?? []).map((m, i) => ({ what: `markers.${i}.time`, time: m.time })),
    ...(withMetadata?.notifies ?? []).map((n, i) => ({ what: `notifies.${i}.time`, time: n.time })),
    ...(withMetadata?.contacts ?? []).flatMap((c, i) => [
      { what: `contacts.${i}.start`, time: c.start },
      { what: `contacts.${i}.end`, time: c.end },
    ]),
  ];
  return { importId, name, times, path: withMetadata ? '.clip' : '' };
};

/**
 * The imports a clip set names: its `importId` and each `{ importId, name }` clip's, each once.
 * @internal
 */
export const getClipSetImportIds = (set: Pick<ClipSetAsset, 'importId' | 'clips'>) => [
  ...new Set(
    [set.importId, ...listSetClips(set).map(([, def]) => readSetClip(set, def).importId)].filter(
      (id): id is string => id !== undefined
    )
  ),
];

/**
 * What's wrong with a clip set's imports and, where the run gave an import's manifest, its clips
 * (a clip the import lacks, a marker, notify or contact past its end).
 * @internal
 */
export const getClipSetErrors = (
  imports: AnimationCheckImports,
  set: Pick<ClipSetAsset, 'importId' | 'clips'>
) => {
  const errors: string[] = [];
  if (set.importId !== undefined && !imports.importedAssets[set.importId]) {
    errors.push(`importId: no *.importedAsset.json has the id "${set.importId}"`);
  }
  for (const [where, def] of listSetClips(set)) {
    const { importId, name, times, path } = readSetClip(set, def);
    if (importId === undefined) continue;
    if (!imports.importedAssets[importId]) {
      if (importId !== set.importId) {
        errors.push(`${where}${path}: no *.importedAsset.json has the id "${importId}"`);
      }
      continue;
    }
    const manifest = getAnimationManifest(imports, importId);
    if (!manifest) continue;
    const clip = manifest.clips.find((candidate) => candidate.name === name);
    if (!clip) {
      errors.push(`${where}${path}: the import "${importId}" has no clip "${name}"`);
      continue;
    }
    for (const { what, time } of times) {
      if (time <= clip.duration + TIME_SLACK) continue;
      errors.push(
        `${where}.${what}: ${time} s is past the end of "${name}" (${clip.duration.toFixed(3)} s)`
      );
    }
  }
  return errors;
};

/**
 * What's wrong with a rig: an import no JSON has, a socket's role the rig lacks, or, with the
 * import's manifest, a role's or socket's bone that isn't one of its nodes.
 * @internal
 */
export const getRigErrors = (
  imports: AnimationCheckImports,
  rig: Pick<RigAsset, 'importedAsset' | 'roles' | 'sockets'>
) => {
  if (!imports.importedAssets[rig.importedAsset]) {
    return [`importedAsset: no *.importedAsset.json has the id "${rig.importedAsset}"`];
  }
  // p386 U11: a socket's role must be the rig's
  const errors = Object.entries(rig.sockets ?? {})
    .filter(([, socket]) => socket.bone === undefined && !(socket.role! in rig.roles))
    .map(([name, socket]) => `sockets.${name}.role: the rig has no role ${socket.role}`);
  const manifest = getAnimationManifest(imports, rig.importedAsset);
  if (!manifest) return errors;
  const names = new Set(manifest.nodes.map((node) => node.name));
  const missing = (bone: string) => `the import "${rig.importedAsset}" has no bone "${bone}"`;
  for (const [role, bone] of Object.entries(rig.roles)) {
    if (!names.has(bone)) errors.push(`roles.${role}: ${missing(bone)}`);
  }
  for (const [name, { bone }] of Object.entries(rig.sockets ?? {})) {
    if (bone !== undefined && !names.has(bone))
      errors.push(`sockets.${name}.bone: ${missing(bone)}`);
  }
  return errors;
};

/**
 * A graph's compile problems (each `path: problem`), none when it compiles.
 * @internal
 */
export const getAnimGraphErrors = (graph: AnimGraphAsset) => {
  try {
    compileAnimGraph(graph);
    return [];
  } catch (err) {
    return (err as Error).message
      .split('\n')
      .slice(1)
      .map((line) => line.replace(/^- /, ''));
  }
};
