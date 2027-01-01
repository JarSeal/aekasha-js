// p383 Phases 3 and 5; p401 Phase 4 (the selected bone's joint limit); p406 Phase 2 (the ragdoll)
/**
 * The skeleton on the animation editor's stage: the model's bones, axis ticks and sockets as the
 * scenes' skeleton overlay draws them (`_dbg__SkeletonLines.ts`), the joint under the pointer named,
 * and the selected bone marked with its children's segments. A click on a joint selects it, a click
 * beside every joint none; a drag is the camera's. A Bone mask's weights can colour it
 * (`_dbg__MaskLines.ts`), in the place of its own lines. The selected bone's joint limit (the rig's
 * as edited over the humanoid defaults) is drawn at it in its rest frame
 * (`_dbg__JointLimitLines.ts`), its length's share of the bone's. While the Skeleton tab's Ragdoll
 * folder shows, the rig's ragdoll plan is drawn at the pose in its place (`_dbg__RagdollLines.ts`),
 * whatever the settings say, and a click picks a joint then too.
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
import type { AnimationData, RigJointLimitDef, RigSocketDef } from '../../AnimationTypes';
import { resolveRigSockets } from '../../BoneSockets';
import type { BoneRoleMap } from '../../graph/AnimGraphTypes';
import { createRigJointLimits, writeBoneLengthAxis } from '../../graph/JointLimits';
import { JOINT_LIMIT_FLOATS } from '../../graph/PoseIK';
import {
  JOINT_FRAME_FLOATS,
  writeJointFrame,
  writeJointLimitShape,
} from '../_dbg__JointLimitLines';
import { MODIFIER_DEBUG_COLORS } from '../_dbg__ModifierDebugDraw';
import { createRagdollLines, type RagdollLines } from '../_dbg__RagdollLines';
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
import type { RagdollDraw } from './_dbg__AnimationEditorRagdollItems';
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
const LIMIT_WIDTH = 2;
/** A limit's size against its bone's length, and at least this (the rig's units) */
const LIMIT_SHARE = 0.8;
const MIN_LIMIT = 0.03;
/** Under 1, so the lines are drawn after the ground, which is transparent */
const OPACITY = 0.95;
/** A press that moved farther than this, in pixels, was a drag */
const CLICK_DISTANCE = 4;

const NO_FLOATS: readonly number[] = [];
const segmentStart = new THREE.Vector3();
const segmentEnd = new THREE.Vector3();

/** The model whose bones are drawn. */
export type SkeletonModel = {
  data: AnimationData;
  /** Its import's rig JSON, when the project has one */
  rig?: {
    roles?: BoneRoleMap;
    sockets?: Readonly<Record<string, RigSocketDef>>;
    limits?: Readonly<Record<string, Readonly<RigJointLimitDef>>>;
  };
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
  /** The ragdoll plan to draw at the pose, read at each update; null for none. */
  getRagdoll?: () => RagdollDraw | null;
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
  let limitLine: LineObject | null = null;
  let ragdollLines: RagdollLines | null = null;
  /** The ragdoll drawn at the last update, null for none */
  let ragdoll: RagdollDraw | null = null;
  /** The model's joint limit records (the rig's over the defaults) and the selected bone's length
   * in its own frame */
  let limits: Float64Array | null = null;
  const lengthAxis: [number, number, number] = [0, 1, 0];
  /** The bone `lengthAxis` is of, -1 for none */
  let axisBone = -1;
  const limitFrame = new Float64Array(JOINT_FRAME_FLOATS);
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

  /** A joint can be picked: the skeleton or the ragdoll is drawn */
  const isPickable = () => isDrawn() || Boolean(model && ragdoll);
  const pickAt = (at: { x: number; y: number }) =>
    model && isPickable() ? bones[pickBone(model.data.worldMatrices, view, at)] ?? null : null;

  // As it was last drawn, which is what was clicked; a hidden skeleton has nothing to click
  const pointer = listenPointer(opts.canvas, (at) => isPickable() && opts.onPick(pickAt(at)));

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
    limitLine = createLines({
      name: 'animationEditorSkeleton_limit',
      width: LIMIT_WIDTH,
      color: MODIFIER_DEBUG_COLORS.limit,
      opacity: OPACITY,
      depthTest: false,
      renderOrder: 1000,
      persistent: true,
      attach,
    });
    ragdollLines = createRagdollLines({
      name: 'animationEditorSkeleton_ragdoll',
      attach,
      isOnTop: settings.isOnTop,
      opacity: OPACITY,
    });
  };

  /** The selected bone's limit at it: its share of the bone's length (its longest child's, else
   * half its own), in the group's units */
  const writeLimit = (line: LineObject, data: AnimationData) => {
    const writer = line.beginWrite();
    const bone = selected?.index ?? -1;
    // A free joint (kind 0) has nothing to draw; the ragdoll's joint is drawn in its place
    const isLimitShown = isDrawn() && !maskWeights && !ragdoll;
    if (bone >= 0 && limits?.[bone * JOINT_LIMIT_FLOATS] && isLimitShown) {
      // The bone's length in its own frame, for a hinge's arc: once per bone picked
      if (axisBone !== bone) {
        writeBoneLengthAxis(data.rig, model?.rig?.roles, bone, lengthAxis);
        axisBone = bone;
      }
      const { restTRS, parents } = data.rig;
      let length = 0;
      for (const child of selected!.children) {
        const o = child.index * 10;
        length = Math.max(length, Math.hypot(restTRS[o], restTRS[o + 1], restTRS[o + 2]));
      }
      if (!length)
        length =
          0.5 * Math.hypot(restTRS[bone * 10], restTRS[bone * 10 + 1], restTRS[bone * 10 + 2]);
      // The rig's units in the group's: the bone's x column through the group's linear part
      const w = data.worldMatrices;
      const e = toGroup.elements;
      const [x, y, z] = [w[bone * 16], w[bone * 16 + 1], w[bone * 16 + 2]];
      const scale = Math.hypot(
        e[0] * x + e[4] * y + e[8] * z,
        e[1] * x + e[5] * y + e[9] * z,
        e[2] * x + e[6] * y + e[10] * z
      );
      writeJointFrame(limitFrame, toGroup.elements, data.worldMatrices, parents, restTRS, bone);
      writeJointLimitShape(
        writer,
        limits,
        bone * JOINT_LIMIT_FLOATS,
        limitFrame,
        lengthAxis,
        0,
        Math.max(MIN_LIMIT, length) * LIMIT_SHARE * scale
      );
    }
    line.endWrite();
    line.setVisible(line.segmentCount > 0);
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
    writeLimit(limitLine!, data);
    ragdollLines!.write(
      ragdoll?.plan ?? null,
      data.worldMatrices,
      toGroup.elements,
      ragdoll?.selected ?? -1
    );
  };

  return {
    getBones: () => bones,
    getModel: () => model,
    setModel: (next) => {
      model = next;
      sockets = next ? resolveRigSockets(next.data, next.rig ?? {}) : [];
      bones = next ? getEditorBones(next.data.rig, next.rig?.roles, sockets) : [];
      selected = null;
      limits = next ? createRigJointLimits(next.data.rig, next.rig?.roles, next.rig?.limits) : null;
      axisBone = -1;
      lines?.setVisible(Boolean(next));
      selectedLine?.setVisible(false);
      limitLine?.setVisible(false);
      ragdoll = null;
      ragdollLines?.write(null, NO_FLOATS, NO_FLOATS, -1);
      maskWeights = null;
      maskLines?.hide();
    },
    setSettings: (next) => {
      settings = next;
      lines?.setOnTop(next.isOnTop);
      maskLines?.setOnTop(next.isOnTop);
      ragdollLines?.setOnTop(next.isOnTop);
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
        ragdoll = opts.getRagdoll?.() ?? null;
        writeLines(model);
      }
      const hovered = pointer.hover.isOver ? pickAt(pointer.hover) : null;
      drawHovered(hovered === selected ? null : hovered, model, view, maskWeights);
      drawSelected(selected, model, view, maskWeights);
    },
    setActive: pointer.setActive,
  };
};
