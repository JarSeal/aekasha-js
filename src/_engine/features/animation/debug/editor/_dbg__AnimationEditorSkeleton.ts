// p383 Phases 3 and 5
/**
 * The skeleton on the animation editor's stage: the model's bones, axis ticks and sockets as the
 * scenes' skeleton overlay draws them (`_dbg__SkeletonLines.ts`), the joint under the pointer named,
 * and the selected bone marked with its children's segments. A click on a joint selects it, a click
 * beside every joint none; a drag is the camera's. A Bone mask's weights can colour it
 * (`_dbg__MaskLines.ts`), in the place of its own lines.
 *
 * The lines are in the stage's overlay group, which turns with the model, and are made on the first
 * show and kept, as the stage is; without the lines feature there are none. The preview's world has
 * no systems, so the view calls `update` once the model is posed.
 */
import * as THREE from 'three/webgpu';
import { CMP } from '../../../../ui/core/CMP';
import type { CMPHandle } from '../../../../ui/core/CMPTypes';
import { createLines, isLinesInstalledFor } from '../../../lines/Lines';
import type { LineObject } from '../../../lines/LineObject';
import type { AnimationData, RigSocketDef } from '../../AnimationTypes';
import { resolveRigSockets } from '../../BoneSockets';
import type { BoneRoleMap } from '../../graph/AnimGraphTypes';
import {
  createSkeletonLines,
  type SkeletonLines,
  writeSkeletonSegments,
  writeSocketSegments,
} from '../_dbg__SkeletonLines';
import {
  type BoneView,
  type EditorBone,
  getBoneLabel,
  getEditorBones,
  pickBone,
  projectBone,
} from './_dbg__AnimationEditorBones';
import { createMaskLines, type MaskLines } from './_dbg__MaskLines';
import styles from './AnimationEditor.module.scss';

/** How the skeleton is drawn. */
export type SkeletonSettings = {
  isShown: boolean;
  /** Over the model (no depth test) */
  isOnTop: boolean;
  hasSockets: boolean;
  /** The axis ticks' length in metres, 0 for none */
  tickLength: number;
};

export const DEFAULT_SKELETON: Readonly<SkeletonSettings> = {
  isShown: true,
  isOnTop: true,
  hasSockets: true,
  tickLength: 0.02,
};

const SELECTED_COLOR = 0xffffff;
const SELECTED_WIDTH = 3;
/** Under 1, so the lines are drawn after the ground, which is transparent */
const OPACITY = 0.95;
/** A press that moved farther than this, in pixels, was a drag */
const CLICK_DISTANCE = 4;

const segmentStart = new THREE.Vector3();
const segmentEnd = new THREE.Vector3();

/** The model whose bones are drawn. */
export type SkeletonModel = {
  data: AnimationData;
  /** Its import's rig JSON, when the project has one */
  rig?: { roles?: BoneRoleMap; sockets?: Readonly<Record<string, RigSocketDef>> };
  /** Nothing else shows it (a clip library): its skeleton is drawn whatever the settings say */
  isSkeletonOnly: boolean;
};

export type EditorSkeletonOpts = {
  /** Where the lines go: a group that turns with the model. */
  group: THREE.Object3D;
  /** Where the joints' names go: the view's HUD, over the canvas. */
  hud: CMPHandle;
  canvas: HTMLElement;
  getCamera: () => THREE.PerspectiveCamera | null;
  settings: SkeletonSettings;
  /** A bone picked in the stage, null for none. */
  onPick: (bone: EditorBone | null) => void;
};

export type EditorSkeleton = {
  /** The model's bones by index, none without a model. */
  getBones: () => readonly EditorBone[];
  getModel: () => SkeletonModel | null;
  setModel: (model: SkeletonModel | null) => void;
  setSettings: (settings: SkeletonSettings) => void;
  /** Marks a bone by its index, -1 for none. */
  setSelected: (bone: number) => void;
  getSelected: () => EditorBone | null;
  /** Colours the model's bones by a mask's weight each, drawn whatever the settings say, the
   * weight beside a named joint; null: the skeleton as it was. Another model has none. */
  setMaskWeights: (weights: ArrayLike<number> | null) => void;
  /** Draws the pose as it is now. */
  update: () => void;
  /** Listens to the pointer while the view is entered. */
  setActive: (isActive: boolean) => void;
};

/** Whether the skeleton can be drawn: the lines feature is installed. */
export const canDrawSkeleton = () => isLinesInstalledFor("animation editor's skeleton");

/** A ring on a joint with the bone's name beside it */
const createMarker = (hud: CMPHandle, kind: 'hovered' | 'selected') => {
  const cmp = hud.add({
    class: styles.boneMarker,
    attr: { 'data-kind': kind, hidden: '', 'aria-hidden': 'true' },
  });
  const label = CMP({ tag: 'span', class: styles.boneName, text: '' });
  cmp.add(label);
  const at = new THREE.Vector2();
  let shown = '';
  return (
    bone: EditorBone | null,
    model: SkeletonModel | null,
    view: BoneView,
    weights: ArrayLike<number> | null
  ) => {
    const isShown = bone && model && projectBone(model.data.worldMatrices, bone.index, view, at);
    if (cmp.elem.hidden === Boolean(isShown)) cmp.elem.toggleAttribute('hidden', !isShown);
    if (!isShown) return;
    cmp.elem.style.transform = `translate(${at.x.toFixed(1)}px, ${at.y.toFixed(1)}px)`;
    const weight = weights ? ` · ${Number(weights[bone.index].toFixed(3))}` : '';
    const text = getBoneLabel(bone) + weight;
    if (shown !== text) label.updateText((shown = text));
  };
};

/** Tells a click on the canvas from a drag, and where the pointer hovers */
const listenPointer = (canvas: HTMLElement, onClick: (at: { x: number; y: number }) => void) => {
  const hover = { isOver: false, x: 0, y: 0 };
  let press: { id: number; x: number; y: number } | null = null;
  const listeners: Record<string, (e: PointerEvent) => void> = {
    pointermove: (e) => {
      // A drag turns the camera; a finger has no hover
      hover.isOver = e.buttons === 0 && e.pointerType !== 'touch';
      hover.x = e.offsetX;
      hover.y = e.offsetY;
    },
    pointerleave: () => (hover.isOver = false),
    pointerdown: (e) => {
      hover.isOver = false;
      press =
        e.button === 0 && e.isPrimary ? { id: e.pointerId, x: e.offsetX, y: e.offsetY } : null;
    },
    pointerup: (e) => {
      const from = press?.id === e.pointerId ? press : null;
      press = null;
      if (!from || Math.hypot(e.offsetX - from.x, e.offsetY - from.y) > CLICK_DISTANCE) return;
      onClick({ x: e.offsetX, y: e.offsetY });
    },
    pointercancel: () => (press = null),
  };
  return {
    hover,
    setActive: (isActive: boolean) => {
      hover.isOver = false;
      press = null;
      for (const [type, listener] of Object.entries(listeners)) {
        if (isActive) canvas.addEventListener(type, listener as EventListener);
        else canvas.removeEventListener(type, listener as EventListener);
      }
    },
  };
};

/**
 * Creates the stage's skeleton (see the file comment).
 */
export const createEditorSkeleton = (opts: EditorSkeletonOpts): EditorSkeleton => {
  let settings = opts.settings;
  let model: SkeletonModel | null = null;
  let bones: EditorBone[] = [];
  let sockets: ReturnType<typeof resolveRigSockets> = [];
  let selected: EditorBone | null = null;
  let lines: SkeletonLines | null = null;
  let selectedLine: LineObject | null = null;
  let maskLines: MaskLines | null = null;
  let maskWeights: ArrayLike<number> | null = null;
  /** The model's bones in the lines' group, and in the camera's view */
  const toGroup = new THREE.Matrix4();
  const view: BoneView = { toClip: new THREE.Matrix4(), width: 1, height: 1 };
  const drawHovered = createMarker(opts.hud, 'hovered');
  const drawSelected = createMarker(opts.hud, 'selected');

  const isDrawn = () => Boolean(model && (settings.isShown || model.isSkeletonOnly || maskWeights));

  const readView = (camera: THREE.PerspectiveCamera, frame: THREE.Object3D) => {
    camera.updateMatrixWorld();
    view.toClip
      .multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
      .multiply(frame.matrixWorld);
    view.width = opts.canvas.clientWidth;
    view.height = opts.canvas.clientHeight;
  };

  const pickAt = (at: { x: number; y: number }) =>
    model && isDrawn() ? bones[pickBone(model.data.worldMatrices, view, at)] ?? null : null;

  // As it was last drawn, which is what was clicked; a hidden skeleton has nothing to click
  const pointer = listenPointer(opts.canvas, (at) => isDrawn() && opts.onPick(pickAt(at)));

  const makeLines = () => {
    const attach = { to: 'PARENT', parent: opts.group } as const;
    lines = createSkeletonLines({
      name: 'animationEditorSkeleton',
      attach,
      isOnTop: settings.isOnTop,
      opacity: OPACITY,
    });
    selectedLine = createLines({
      name: 'animationEditorSkeleton_selected',
      width: SELECTED_WIDTH,
      color: SELECTED_COLOR,
      opacity: OPACITY,
      depthTest: false,
      renderOrder: 1000,
      persistent: true,
      attach,
    });
    maskLines = createMaskLines(opts.group, settings.isOnTop, OPACITY);
  };

  const writeSelected = (line: LineObject, worldMatrices: Float32Array) => {
    const writer = line.beginWrite();
    const from = (selected?.index ?? 0) * 16 + 12;
    const a = segmentStart;
    const b = segmentEnd;
    for (const child of selected?.children ?? []) {
      a.fromArray(worldMatrices, from).applyMatrix4(toGroup);
      b.fromArray(worldMatrices, child.index * 16 + 12).applyMatrix4(toGroup);
      writer.segment(a.x, a.y, a.z, b.x, b.y, b.z);
    }
    line.endWrite();
    line.setVisible(line.segmentCount > 0);
  };

  const writeLines = ({ data }: SkeletonModel) => {
    if (!lines) {
      if (!canDrawSkeleton()) return;
      makeLines();
    }
    const writers = lines!.beginWrite();
    if (isDrawn() && !maskWeights) {
      writeSkeletonSegments(data, toGroup.elements, settings.tickLength, writers);
      if (settings.hasSockets) {
        writeSocketSegments(data, sockets, toGroup.elements, settings.tickLength, writers);
      }
    }
    lines!.endWrite();
    maskLines!.write(data, maskWeights, toGroup);
    writeSelected(selectedLine!, data.worldMatrices);
  };

  return {
    getBones: () => bones,
    getModel: () => model,
    setModel: (next) => {
      model = next;
      sockets = next ? resolveRigSockets(next.data, next.rig ?? {}) : [];
      bones = next ? getEditorBones(next.data.rig, next.rig?.roles, sockets) : [];
      selected = null;
      lines?.setVisible(Boolean(next));
      selectedLine?.setVisible(false);
      maskWeights = null;
      maskLines?.hide();
    },
    setSettings: (next) => {
      settings = next;
      lines?.setOnTop(next.isOnTop);
      maskLines?.setOnTop(next.isOnTop);
    },
    setSelected: (bone) => (selected = bones[bone] ?? null),
    getSelected: () => selected,
    setMaskWeights: (weights) => (maskWeights = weights),
    update: () => {
      const camera = opts.getCamera();
      if (model && camera) {
        const frame = model.data.skinFrame;
        frame.updateWorldMatrix(true, false);
        opts.group.updateWorldMatrix(true, false);
        toGroup.copy(opts.group.matrixWorld).invert().multiply(frame.matrixWorld);
        readView(camera, frame);
        writeLines(model);
      }
      const hovered = pointer.hover.isOver ? pickAt(pointer.hover) : null;
      drawHovered(hovered === selected ? null : hovered, model, view, maskWeights);
      drawSelected(selected, model, view, maskWeights);
    },
    setActive: pointer.setActive,
  };
};
