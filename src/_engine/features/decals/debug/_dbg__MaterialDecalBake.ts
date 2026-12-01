// p398 D3: the material editor's Decals tab's bake: the selected material's decals baked
// (`bakeMaterialDecalsAsync`) on the stage's shape or a mesh of the current scene drawn with the
// material, in a UV set the overlap check approves, and shown on the copy as its `BAKED` decal
// (the editor's layer preview: outside the record, the undo and the save) to compare with the
// live layer. One bake at a time, the selected material's: another material, the editor's exit
// (the `decals:bake` preparer's) and a new bake dispose it. Each bake has an id of its own (the
// bake queue throttles a rebake of an id by the loop's clock).
import type * as THREE from 'three/webgpu';
import type { DebuggerPaneItem } from '../../../debug/DebuggerGUI';
import { addDebugToast } from '../../../debug/DebuggerGUI';
import { getNoteItem } from '../../../debug/_dbg__DebugWindowGrid';
import type { MaterialEditorTabHost } from '../../../debug/editors/material/_dbg__MaterialEditorLayerTabs';
import type { MaterialEditorPreparer } from '../../../debug/editors/material/_dbg__MaterialEditorPreparers';
import { getECSWorld } from '../../../kernel/ecs/ECS';
import { ComponentType } from '../../../kernel/ecs/ECSCoreComponents';
import type { BakedTexture } from '../../../kernel/render/TextureBaker';
import { lwarn } from '../../../utils/Logger';
import { bakeMaterialDecalsAsync } from '../BakeMaterialDecals';
import type { MaterialDecal } from '../DecalTypes';
import { getFixedAppId } from './_dbg__DecalEntityEdits';
import { getUvOverlapShare, rasterizeUvCoverage, type UvCoverage } from './_dbg__DecalUvCoverage';
import { exportEditorDecalBakeAsync, type DecalExportTarget } from './_dbg__MaterialDecalExport';
import {
  MATERIAL_DECALS_LAYER_KEY,
  toDecalList,
  type MaterialDecalJSON,
} from './_dbg__MaterialDecalEdits';

/** The bake's id prefix: `<prefix><materialId>_<n>`, a new id per bake */
export const MATERIAL_EDITOR_DECAL_BAKE_PREFIX = '__matEditorDecalBake__';

/** The sizes the tab bakes at */
const BAKE_SIZES = [512, 1024, 2048] as const;
/** The overlap check's resolution: a few ms a set */
const CHECK_SIZE = 256;

/** The editor's bake of the selected material's decals */
export type EditorDecalBake = {
  materialId: string;
  bake: BakedTexture;
  /** The `BAKED` decal drawing it */
  decal: MaterialDecal;
  /** The decals baked, as JSON: the bake is stale once the copy's differ */
  decalsJson: string;
  /** The geometry baked on, and its UV set */
  geometry: THREE.BufferGeometry;
  set: number;
  size: number;
  /** The material's type the bake's outputs are for */
  type: string;
  /** From the click to the render, compile included */
  ms: number;
};

/** The bake section's choices: the mesh ('' the stage's shape, else an entity's key), the UV set
 * (null: the first one without overlaps), the size */
type BakeChoices = { mesh: string; set: number | null; size: number };

let editorBake: EditorDecalBake | null = null;
let isBaking = false;
let bakeCount = 0;
let lastError: string | null = null;
const choices: BakeChoices = { mesh: '', set: null, size: 1024 };

/** The export's choices: into the material or a new one, the textures' folder ('' the default:
 * `textures/` beside the material), whether an earlier export's files are replaced */
const exportChoices = { target: 'REPLACE' as DecalExportTarget, dir: '', overwrite: false };
let isExporting = false;
/** The last export's outcome, shown under its button (for its material) */
let exportNote: { materialId: string; text: string } | null = null;

/** The coverage of a geometry's UV sets at the check's resolution, measured once each */
const coverages = new WeakMap<THREE.BufferGeometry, Map<number, UvCoverage | null>>();

const getCoverage = (geometry: THREE.BufferGeometry, set: number) => {
  let sets = coverages.get(geometry);
  if (!sets) coverages.set(geometry, (sets = new Map()));
  if (!sets.has(set)) sets.set(set, rasterizeUvCoverage(geometry, set, CHECK_SIZE));
  return sets.get(set) ?? null;
};

/** The editor's bake (the export's), when there's one. */
export const getEditorDecalBake = () => editorBake;

/** Disposes the editor's bake (its textures with it) and ends the copy's preview of it. */
export const disposeEditorDecalBake = (host?: MaterialEditorTabHost) => {
  if (!editorBake) return;
  editorBake.bake.dispose();
  editorBake = null;
  lastError = null;
  host?.setLayerPreview(MATERIAL_DECALS_LAYER_KEY, null);
};

/**
 * The preparer disposing the bake on the editor's exit (its textures are the editor's own).
 * @internal
 */
export const materialDecalBakePreparer: MaterialEditorPreparer = {
  id: 'decals:bake',
  prepareAsync: () => Promise.resolve(),
  onExit: () => {
    disposeEditorDecalBake();
    choices.mesh = '';
    choices.set = null;
  },
};

/** A mesh of the current scene a material draws */
type SceneMesh = { key: string; label: string; mesh: THREE.Mesh };

/** The current scene's plain meshes drawn with the material (not instanced or batched: one
 * geometry, one place), keyed by their entity's app id (else `#<entityId>`) and child index */
const getSceneMeshes = (materialId: string): SceneMesh[] => {
  const world = getECSWorld();
  const meshes: SceneMesh[] = [];
  for (const [entityId, { value }] of world.getStorage(ComponentType.OBJECT3D)) {
    if (world.hasComponent(entityId, ComponentType.DECAL)) continue;
    const name = getFixedAppId(entityId, world) ?? `#${entityId}`;
    let n = 0;
    value.traverse((object) => {
      const mesh = object as THREE.Mesh & { isInstancedMesh?: boolean; isBatchedMesh?: boolean };
      if (!mesh.isMesh || mesh.isInstancedMesh || mesh.isBatchedMesh) return;
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      if (!materials.some((material) => material?.userData.id === materialId)) return;
      const key = `${name}/${n++}`;
      meshes.push({
        key,
        label: n > 1 || mesh !== value ? `${name} (${mesh.name || n})` : name,
        mesh,
      });
    });
  }
  return meshes.sort((a, b) => a.label.localeCompare(b.label));
};

/** The geometry the bake is on: the chosen scene mesh's, else the stage's shape */
const getBakeGeometry = (host: MaterialEditorTabHost, materialId: string) => {
  const scene = choices.mesh
    ? getSceneMeshes(materialId).find((m) => m.key === choices.mesh)
    : null;
  return scene?.mesh.geometry ?? host.getPreviewMesh()?.geometry ?? null;
};

/** The UV sets a geometry has */
const getUvSets = (geometry: THREE.BufferGeometry) =>
  [0, 1, 2, 3].filter((set) => geometry.getAttribute(set ? `uv${set}` : 'uv'));

const getSetName = (set: number) => (set ? `uv${set}` : 'uv');

/** The set the bake uses: the chosen one, else the decals' (the first one's) when it has no
 * overlaps, else the first without, else the decals' */
const getBakeSet = (geometry: THREE.BufferGeometry, decals: readonly MaterialDecalJSON[]) => {
  const sets = getUvSets(geometry);
  if (choices.set !== null && sets.includes(choices.set)) return choices.set;
  const own = decals[0]?.uv.set ?? 0;
  const clean = (set: number) => {
    const coverage = getCoverage(geometry, set);
    return Boolean(coverage?.covered) && getUvOverlapShare(coverage!) === 0;
  };
  if (sets.includes(own) && clean(own)) return own;
  return sets.find(clean) ?? (sets.includes(own) ? own : sets[0] ?? 0);
};

const percent = (share: number) => `${Math.round(share * 100)} %`;

/** The overlap check's note for the set, and the clean set to offer instead */
const getOverlapNote = (geometry: THREE.BufferGeometry, set: number) => {
  const coverage = getCoverage(geometry, set);
  if (!coverage) return { text: `The mesh has no ${getSetName(set)}.`, better: null };
  const share = getUvOverlapShare(coverage);
  const covered = percent(coverage.covered / (coverage.width * coverage.height));
  const outside = coverage.outsideTriangles
    ? ` ${coverage.outsideTriangles} triangles reach past the UV square (their part past it isn't baked).`
    : '';
  if (!share)
    return {
      text: `${getSetName(set)}: no overlapping islands, ${covered} of the square covered.${outside}`,
      better: null,
    };
  const better = getUvSets(geometry).find((other) => {
    const c = other !== set ? getCoverage(geometry, other) : null;
    return Boolean(c?.covered) && getUvOverlapShare(c!) === 0;
  });
  return {
    text: `${getSetName(set)}: ${percent(share)} of the covered texels overlap: a bake shows one point's decals on each island over it.${better !== undefined ? ` ${getSetName(better)} has no overlaps.` : ''}${outside}`,
    better: better ?? null,
  };
};

/** Why the bake button is off, or null */
const getBakeBlocker = (host: MaterialEditorTabHost, decals: readonly MaterialDecalJSON[]) => {
  if (isBaking) return 'Baking…';
  if (!host.getCopy()) return 'The material isn’t on the stage.';
  if (!decals.length) return 'No decals to bake.';
  if (decals.some((decal) => decal.source.kind === 'BAKED')) {
    return 'A baked decal can’t be baked again (its material’s decalsSource holds what it was baked from).';
  }
  return null;
};

/** The bake section's status line */
const getStatusText = (
  host: MaterialEditorTabHost,
  materialId: string,
  decals: readonly MaterialDecalJSON[]
) => {
  if (isBaking) return 'Baking…';
  if (lastError) return `The bake failed: ${lastError}`;
  const blocker = getBakeBlocker(host, decals);
  if (!editorBake || editorBake.materialId !== materialId) {
    return (
      blocker ??
      'Bakes the decals into textures in the mesh’s UV set: one fetch per texture instead of each decal’s layer.'
    );
  }
  const { size, set, ms, bake } = editorBake;
  const outputs = Object.keys(bake.textures).join(', ');
  const mb = (bake.memoryBytes / 1024 / 1024).toFixed(1);
  const stale =
    editorBake.decalsJson !== JSON.stringify(decals)
      ? ' The decals changed since: bake again.'
      : '';
  const shape =
    editorBake.geometry !== getBakeGeometry(host, materialId)
      ? ' It was baked on another mesh.'
      : '';
  return `Baked ${size}² in ${getSetName(set)} in ${Math.round(ms)} ms: ${outputs} (${mb} MB with mips).${stale}${shape}`;
};

/** Bakes the copy's decals (the previous bake disposed first) and shows the bake on the copy */
const bakeAsync = async (host: MaterialEditorTabHost, materialId: string) => {
  const decals = toDecalList(host.getLayerValue(MATERIAL_DECALS_LAYER_KEY));
  const geometry = getBakeGeometry(host, materialId);
  const type = host.getAsset()?.type;
  if (!geometry || !type || getBakeBlocker(host, decals)) return;
  const set = getBakeSet(geometry, decals);
  disposeEditorDecalBake(host);
  isBaking = true;
  host.refresh();
  const startMs = performance.now();
  try {
    const { bake, decal } = await bakeMaterialDecalsAsync({
      id: `${MATERIAL_EDITOR_DECAL_BAKE_PREFIX}${materialId}_${++bakeCount}`,
      decals: decals as unknown as MaterialDecal[],
      geometry,
      type,
      uvSet: set,
      size: choices.size,
      // The editor's: a scene switch while the view shows doesn't release it
      isPersistent: true,
    });
    // Another material, or the exit, meanwhile: this bake isn't shown
    if (host.getAsset()?.id !== materialId || !host.getCopy()) {
      bake.dispose();
      return;
    }
    editorBake = {
      materialId,
      bake,
      decal,
      decalsJson: JSON.stringify(decals),
      geometry,
      set,
      size: choices.size,
      type,
      ms: performance.now() - startMs,
    };
    host.setLayerPreview(MATERIAL_DECALS_LAYER_KEY, [decal]);
  } catch (error) {
    lastError = (error as Error).message;
    lwarn(`Material editor: the decal bake of "${materialId}" failed.`, error);
    addDebugToast({ type: 'alert', title: 'Decal bake', message: lastError });
  } finally {
    isBaking = false;
    host.refresh();
  }
};

/** Why the export button is off, or null */
const getExportBlocker = (materialId: string, decals: readonly MaterialDecalJSON[]) => {
  if (isExporting) return 'Exporting…';
  if (!editorBake || editorBake.materialId !== materialId) return 'Bake first.';
  if (editorBake.decalsJson !== JSON.stringify(decals)) {
    return 'The decals changed since the bake: bake again first.';
  }
  return null;
};

/** Exports the bake (`exportEditorDecalBakeAsync`), its outcome the note under the button */
const exportAsync = async (host: MaterialEditorTabHost, materialId: string) => {
  const bake = editorBake;
  const decals = toDecalList(host.getLayerValue(MATERIAL_DECALS_LAYER_KEY));
  if (!bake || getExportBlocker(materialId, decals)) return;
  isExporting = true;
  exportNote = null;
  host.refresh();
  let text: string;
  try {
    const result = await exportEditorDecalBakeAsync(host, bake, {
      target: exportChoices.target,
      dir: exportChoices.dir.trim() || undefined,
      overwrite: exportChoices.overwrite,
    });
    if (result.status === 'WRITTEN') {
      const { plan, changed } = result;
      const use = plan.isNewMaterial
        ? ` List "${plan.materialId}" in a scene's materials to use it.`
        : '';
      text = changed.length
        ? `Wrote ${changed.length} of ${result.paths.length} files (${plan.materialPath}, ${plan.textures.map((t) => t.id).join(', ')}); the page reloads after the gather. Run yarn assets before committing them.${use}`
        : `Nothing changed: ${plan.materialPath} and its textures have this bake already.${use}`;
      addDebugToast({ type: 'success', title: 'Decal bake exported', message: plan.materialPath });
    } else if (result.status === 'EXISTS') {
      text = `An earlier export's files are there (${result.paths.join(', ')}): turn Overwrite on to replace them.`;
    } else {
      text = result.reason;
    }
  } catch (error) {
    text = `The export failed: ${(error as Error).message}`;
    lwarn(`Material editor: the decal bake export of "${materialId}" failed.`, error);
  } finally {
    isExporting = false;
  }
  exportNote = { materialId, text };
  host.refresh();
};

/** A baked material's decals it was baked from (its `decalsSource`), while it shows its bake */
const getSourceDecals = (host: MaterialEditorTabHost, decals: readonly MaterialDecalJSON[]) => {
  const source = (host.getAsset() as Record<string, unknown> | null)?.decalsSource;
  const isBaked = decals.length === 1 && decals[0].source.kind === 'BAKED';
  return isBaked && Array.isArray(source) && source.length ? (source as MaterialDecalJSON[]) : null;
};

/** The export's items: the target, the folder, overwrite, the button and its note */
const getExportItems = (host: MaterialEditorTabHost, materialId: string): DebuggerPaneItem[] => {
  const getDecals = () => toDecalList(host.getLayerValue(MATERIAL_DECALS_LAYER_KEY));
  const sourcePath = (host.getAsset() as Record<string, unknown> | null)?.__sourcePath;
  const folder =
    typeof sourcePath === 'string' ? sourcePath.slice(0, sourcePath.lastIndexOf('/')) : '';
  return [
    { type: 'separator' },
    {
      target: exportChoices,
      key: 'target',
      label: 'Export into',
      options: [
        { text: 'This material', value: 'REPLACE' },
        { text: `A new material, ${materialId}Baked`, value: 'NEW' },
      ],
    },
    {
      target: exportChoices,
      key: 'dir',
      label: 'Texture folder',
      hint: `Empty: ${folder}/textures. A folder in src/app/ or src/toolkit/.`,
    },
    {
      target: exportChoices,
      key: 'overwrite',
      kind: 'switch',
      label: 'Overwrite',
      hint: 'Replaces the files an earlier export wrote (they are backed up as any dev files write).',
    },
    {
      type: 'button',
      title: 'Export baked',
      disabled: () => Boolean(getExportBlocker(materialId, getDecals())),
      onClick: () => void exportAsync(host, materialId),
    },
    getNoteItem(() => {
      if (isExporting) return 'Exporting…';
      if (exportNote?.materialId === materialId) return exportNote.text;
      const blocker = getExportBlocker(materialId, getDecals());
      return blocker && blocker !== 'Bake first.'
        ? blocker
        : 'Writes the textures (PNGs and their texture JSONs) and the material: its decals the baked one, the decals as its decalsSource. One dev files commit.';
    }),
  ];
};

/**
 * The Decals tab's Bake folder: a baked material's "Edit the source decals"; the mesh, the UV set
 * and its overlap check, the size, "Bake" and the live ↔ baked switch; the export. A bake of
 * another material is disposed (the tab is made for each).
 */
export const getDecalBakeItems = (host: MaterialEditorTabHost): DebuggerPaneItem => {
  const materialId = host.getAsset()?.id ?? '';
  if (editorBake && editorBake.materialId !== materialId) disposeEditorDecalBake();
  const getDecals = () => toDecalList(host.getLayerValue(MATERIAL_DECALS_LAYER_KEY));
  const getGeometry = () => getBakeGeometry(host, materialId);
  // What the bindings bind to, read again on every refresh
  const target = {
    get mesh() {
      return choices.mesh;
    },
    set mesh(key: string) {
      choices.mesh = key;
    },
    get set() {
      const geometry = getGeometry();
      return geometry ? getBakeSet(geometry, getDecals()) : 0;
    },
    set set(value: number) {
      choices.set = value;
    },
    get size() {
      return choices.size;
    },
    set size(value: number) {
      choices.size = value;
    },
    get showBaked() {
      return host.getLayerPreview(MATERIAL_DECALS_LAYER_KEY) !== undefined;
    },
    set showBaked(_value: boolean) {
      // Written by its onChange
    },
  };
  const getOverlap = () => {
    const geometry = getGeometry();
    return geometry ? getOverlapNote(geometry, target.set) : { text: '', better: null };
  };
  return {
    type: 'folder',
    id: 'decals/bake',
    title: 'Bake',
    content: [
      getNoteItem(() =>
        getSourceDecals(host, getDecals())
          ? 'This material draws baked decals. Edit the decals they were baked from (its decalsSource), then bake and export again.'
          : ''
      ),
      {
        type: 'button',
        title: 'Edit the source decals',
        hidden: () => !getSourceDecals(host, getDecals()),
        onClick: () => {
          const source = getSourceDecals(host, getDecals());
          if (!source) return;
          host.setLayerValue(MATERIAL_DECALS_LAYER_KEY, structuredClone(source), {
            label: 'Decals: the source decals',
            coalesceKey: 'source',
            last: true,
          });
          host.refresh();
        },
      },
      getNoteItem(() => getStatusText(host, materialId, getDecals())),
      {
        target,
        key: 'mesh',
        label: 'Mesh',
        hint: 'The mesh baked on: the stage’s shape (the Settings tab’s), or a mesh of the current scene drawn with this material, which the stage then shows.',
        searchable: true,
        options: () => [
          { text: 'The stage’s shape', value: '' },
          ...getSceneMeshes(materialId).map(({ key, label }) => ({ text: label, value: key })),
        ],
        onChange: () => {
          const scene = getSceneMeshes(materialId).find((m) => m.key === choices.mesh);
          host.setPreviewGeometry(scene?.mesh.geometry ?? null);
          choices.set = null;
          host.refresh();
        },
      },
      {
        target,
        key: 'set',
        label: 'UV set',
        options: () => {
          const geometry = getGeometry();
          return (geometry ? getUvSets(geometry) : [0]).map((set) => ({
            text: getSetName(set),
            value: set,
          }));
        },
        onChange: () => host.refresh(),
      },
      getNoteItem(() => getOverlap().text),
      {
        type: 'button',
        title: 'Use the set without overlaps',
        hidden: () => getOverlap().better === null,
        onClick: () => {
          choices.set = getOverlap().better;
          host.refresh();
        },
      },
      {
        target,
        key: 'size',
        label: 'Size',
        options: BAKE_SIZES.map((size) => ({ text: `${size}²`, value: size })),
      },
      {
        type: 'button',
        title: 'Bake decals',
        variant: 'primary',
        disabled: () => Boolean(getBakeBlocker(host, getDecals())),
        onClick: () => void bakeAsync(host, materialId),
      },
      {
        target,
        key: 'showBaked',
        kind: 'switch',
        label: 'Show the bake',
        hint: 'The copy draws the bake (one BAKED decal) in place of its decals, to compare. Not saved; an edit of the decals ends it.',
        disabled: () => !editorBake || editorBake.materialId !== materialId,
        onChange: (value: unknown) => {
          host.setLayerPreview(
            MATERIAL_DECALS_LAYER_KEY,
            value && editorBake ? [editorBake.decal] : null
          );
        },
      },
      ...getExportItems(host, materialId),
    ],
  };
};
