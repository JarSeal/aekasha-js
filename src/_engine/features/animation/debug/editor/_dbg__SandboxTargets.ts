// p401 Phase 4
/**
 * The animation editor's sandbox targets: where the Graph tab holds each IK target of a graph
 * (`AnimGraphDef.targets`), saved by graph. A target on is written into the running graph before
 * each evaluation as a place in the world (`setAnimationTarget`), from its place on the stage (the
 * turntable's space, the space the stage's overlay is in: it turns with the model, and stays where
 * it is while the body walks off); off, the graph's slot is left as it was (unset, or the link's
 * moment's). Pure: the stage's maths is `_dbg__AnimationEditorIk.ts`'.
 */
import { isPlainObject } from '../../../../debug/editors/_dbg__EditorUIState';

type XYZ = { x: number; y: number; z: number };

/** A target held on the stage. */
export type SandboxTarget = {
  isOn: boolean;
  /** On the stage, metres */
  position: XYZ;
  /** A `TRANSFORM` target's turn on the stage: Euler angles in degrees (XYZ) */
  rotation: XYZ;
};

/** Each graph's targets by name. */
export type SandboxTargets = Record<string, Record<string, SandboxTarget>>;

const ZERO: Readonly<XYZ> = { x: 0, y: 0, z: 0 };

const parseXYZ = (value: unknown): XYZ | null => {
  if (!isPlainObject(value)) return null;
  const { x, y, z } = value;
  return [x, y, z].every((n) => typeof n === 'number' && Number.isFinite(n))
    ? { x: x as number, y: y as number, z: z as number }
    : null;
};

/** The saved targets by graph: each with a place, the rest left out. */
export const parseSandboxTargets = (value: unknown): SandboxTargets => {
  const graphs: SandboxTargets = {};
  for (const [graphId, saved] of Object.entries(isPlainObject(value) ? value : {})) {
    const targets: Record<string, SandboxTarget> = {};
    for (const [name, target] of Object.entries(isPlainObject(saved) ? saved : {})) {
      if (!isPlainObject(target)) continue;
      const position = parseXYZ(target.position);
      if (!position) continue;
      targets[name] = {
        isOn: target.isOn === true,
        position,
        rotation: parseXYZ(target.rotation) ?? { ...ZERO },
      };
    }
    if (Object.keys(targets).length) graphs[graphId] = targets;
  }
  return graphs;
};

/**
 * A target of a graph with a change (a new one at `position`, off, unturned), into `targets`.
 * @returns the target as it is now
 */
export const writeSandboxTarget = (
  targets: SandboxTargets,
  graphId: string,
  name: string,
  changes: Partial<SandboxTarget>,
  position: Readonly<XYZ>
): SandboxTarget => {
  const graph = (targets[graphId] ??= {});
  const target = (graph[name] ??= {
    isOn: false,
    position: { ...position },
    rotation: { ...ZERO },
  });
  if (changes.isOn !== undefined) target.isOn = changes.isOn;
  if (changes.position) target.position = { ...changes.position };
  if (changes.rotation) target.rotation = { ...changes.rotation };
  return target;
};
