// The material editor's layer tabs (p398 D1): a feature's tab in the editor's drawer that edits a
// material layer's value (`decals`), registered by the feature's own debug module from its
// `onDebug` hook, since the editor imports no feature code. The editor keeps the value as an
// override of the material's record (its whole value, as the JSON's own key), makes the copy with
// it, records each change for undo and saves it with the material's other overrides. This module
// stays small (types only from the editor), so registering doesn't load the editor.
import type * as THREE from 'three/webgpu';
import type { AnyDebuggerTabDef } from '../../DebuggerGUI';
import type { MaterialAsset } from '../../../schemas/MaterialSchema';

/**
 * How a tab edits its layer's value. `next` is the whole value, a new object (never the one
 * {@link MaterialEditorTabHost.getLayerValue} returned, changed in place).
 * @internal
 */
export type MaterialEditorLayerEdit = {
  /** The undo entry's label after the material's name ("Decal 2: centre"). */
  label: string;
  /** The ticks of one gesture with this key coalesce into one undo entry ("2.uv.center"). */
  coalesceKey: string;
  /** The gesture's last change: the value is saved to the record (a change the copy can't take
   * live is saved and the copy made again whatever this says). */
  last: boolean;
};

/**
 * What the editor gives a layer tab: the selected material, its copy, and its layer's value with
 * the edit that sets it.
 * @internal
 */
export type MaterialEditorTabHost = {
  /** The selected material as the editor shows it (the current scene's, else its file), or null. */
  getAsset: () => MaterialAsset | null;
  /** The selected material's editor copy, when it is on the stage. */
  getCopy: () => THREE.Material | null;
  /** What the editor is doing with the selected material (loading, failed), null when it shows. */
  getStatus: () => string | null;
  /** The layer's value the copy shows (the record's override, else the material's own; undefined:
   * none). Read it, don't change it. */
  getLayerValue: (key: string) => unknown;
  /** The material's own value of the layer, without the editor's override. */
  getLayerBaseValue: (key: string) => unknown;
  /** Sets the layer's value: on the copy (live, or by making it again), in the record, and for
   * undo. Nothing when no copy is on the stage. */
  setLayerValue: (key: string, value: unknown, edit: MaterialEditorLayerEdit) => void;
  /** Ends the record's override of the layer (not recorded for undo) and makes the copy again
   * with the material's own value: a tool that wrote the value into the material's file (the
   * decal bake's export). */
  clearLayerOverride: (key: string) => void;
  /** The layer's preview value on the copy (`setLayerPreview`), undefined without one. */
  getLayerPreview: (key: string) => unknown;
  /** Shows another value of the layer on the copy (made again with it), outside the record, the
   * undo and the save: a comparison (the decal bake's). Null ends it; so do an edit of the layer,
   * another material and the editor's exit. */
  setLayerPreview: (key: string, value: unknown) => void;
  /** Refreshes the drawer's mounted tab (its values, not its build). */
  refresh: () => void;
  /** The stage's mesh preview (the settings' shape), what a pick on the stage hits. */
  getPreviewMesh: () => THREE.Mesh | null;
  /** Shows a geometry on the mesh preview in place of the shape (fitted to the ball's size), null
   * for the shape again; another material and the editor's exit end it. The editor never disposes
   * it (a scene mesh's). */
  setPreviewGeometry: (geometry: THREE.BufferGeometry | null) => void;
  /** The editor view's camera, once the view was entered. */
  getCamera: () => THREE.Camera | null;
  /** The renderer's canvas the stage is drawn on (the view's input element). */
  getCanvas: () => HTMLCanvasElement | null;
};

/**
 * A feature's tab in the material editor's drawer, after Params, before Settings (by `orderNr`,
 * then registration order).
 * @internal
 */
export type MaterialEditorLayerTab = {
  /** Unique: registering the same id again replaces it. Also the tab's id. */
  id: string;
  /** Its place among the layer tabs, lower first. Default 0. */
  orderNr?: number;
  /** The tab, made again for every material and every copy of it (the editor's own tabs are
   * too). Cheap and without side effects: the test bridge asks for the tabs to read their ids. */
  createTab: (host: MaterialEditorTabHost) => AnyDebuggerTabDef;
  /** The material layer it edits. */
  layer: {
    /** The layer's props key (`decals`). */
    key: string;
    /** Sets a change of the value on the copy without making it again (its uniforms): true when
     * done, false when the copy must be made again (the editor does then). */
    updateCopy: (copy: THREE.Material, prev: unknown, next: unknown) => boolean;
  };
};

const tabs = new Map<string, MaterialEditorLayerTab>();

/**
 * Registers a layer tab (a feature's debug module, from its `onDebug` hook).
 * @internal
 * @returns its remover
 */
export const registerMaterialEditorLayerTab = (tab: MaterialEditorLayerTab) => {
  tabs.set(tab.id, tab);
  return () => {
    if (tabs.get(tab.id) === tab) tabs.delete(tab.id);
  };
};

/**
 * The registered layer tabs in their order.
 * @internal
 */
export const getMaterialEditorLayerTabs = () =>
  [...tabs.values()]
    .map((tab, index) => ({ tab, index }))
    .sort((a, b) => (a.tab.orderNr ?? 0) - (b.tab.orderNr ?? 0) || a.index - b.index)
    .map(({ tab }) => tab);

/**
 * The layer keys a registered tab edits: the only overrides the editor applies and saves.
 * @internal
 */
export const getMaterialEditorLayerKeys = () =>
  new Set([...tabs.values()].map((tab) => tab.layer.key));

/**
 * The registered tab of a layer key.
 * @internal
 */
export const getMaterialEditorLayerTab = (key: string) =>
  [...tabs.values()].find((tab) => tab.layer.key === key);

const isEmptyLayerValue = (value: unknown) =>
  value === undefined || value === null || (Array.isArray(value) && !value.length);

const isDeepEqual = (a: unknown, b: unknown): boolean => {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const aKeys = Object.keys(a).filter((key) => (a as Record<string, unknown>)[key] !== undefined);
  const bKeys = Object.keys(b).filter((key) => (b as Record<string, unknown>)[key] !== undefined);
  if (aKeys.length !== bKeys.length) return false;
  return aKeys.every((key) =>
    isDeepEqual((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key])
  );
};

/**
 * Whether two values of a layer are the same: equal by value (key order and undefined keys
 * aside), and none, null and an empty list all the same (no decals).
 * @internal
 */
export const isSameLayerValue = (a: unknown, b: unknown) =>
  isEmptyLayerValue(a) ? isEmptyLayerValue(b) : isDeepEqual(a, b);
