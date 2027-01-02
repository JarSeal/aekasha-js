import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi, type MockInstance } from 'vitest';
import type { AnimationManifest } from '../../src/_engine/schemas/AnimationManifestSchema';
import type { RigAsset } from '../../src/_engine/schemas';
import { gatherSceneData } from '../gatherAppData';
import { SRC_DIR } from '../paths';
import {
  getAnimGraphErrors,
  getClipSetErrors,
  getRigErrors,
} from '../../src/_engine/features/animation/AnimationAssetChecks';
import {
  getAnimGraphModifierBones,
  getAnimGraphModifierRoles,
  getAnimGraphRoles,
  getCharacterAnimationProblems,
} from './animation';
import type { Registries } from './context';
import { GENERATED_APP_DATA_FILENAME } from './output';

// p384 Phase 4: the animation assets through the gather. The checks against an import's animation
// manifest (development data only, from the pipeline's run) on a registry made here; the rest on
// small trees in a temp folder (as characters.test.ts' own, no pipeline). The schemas' own cases:
// src/_engine/features/animation/AnimationSchema.test.ts.

const tempRoots: string[] = [];
let errorSpy: MockInstance<typeof console.error>;
let warnSpy: MockInstance<typeof console.warn>;

type Json = {
  scenes: Record<string, Record<string, unknown> & { __features: string[] }>;
  animGraphs?: Record<string, { id: string; __sourcePath?: string }>;
  clipSets?: Record<string, { id: string }>;
  rigs?: Record<string, { id: string; sockets?: unknown }>;
  __index?: { type: string; id: string }[];
};

/** Gathers a tree (path from src/ → JSON value or text; no pipeline) into a temp folder */
const gather = (files: Record<string, unknown>, opts: { isProduction?: boolean } = {}) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aek-gather-animation-'));
  tempRoots.push(root);
  const srcDir = path.join(root, 'src');
  for (const [file, content] of Object.entries(files)) {
    const fullPath = path.join(srcDir, file);
    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    fs.writeFileSync(fullPath, typeof content === 'string' ? content : JSON.stringify(content));
  }
  const outDir = path.join(root, 'out');
  errorSpy.mockClear();
  warnSpy.mockClear();
  const { isGathered } = gatherSceneData({
    srcDir,
    outDir,
    profiles: [],
    isProduction: !!opts.isProduction,
  });
  const dataFile = path.join(outDir, GENERATED_APP_DATA_FILENAME);
  return {
    isGathered,
    json: fs.existsSync(dataFile)
      ? (JSON.parse(fs.readFileSync(dataFile, 'utf8')) as Json)
      : undefined,
    errors: errorSpy.mock.calls.flat().join('\n'),
    warnings: warnSpy.mock.calls.flat().join('\n'),
  };
};

beforeAll(() => {
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

afterAll(() => {
  vi.restoreAllMocks();
  for (const root of tempRoots) fs.rmSync(root, { recursive: true, force: true });
});

/** idle and walk, a mask from the spine */
const GRAPH = {
  facts: { speed: { type: 'NUMBER' } },
  masks: { upper: [{ role: 'SPINE_1', weight: 1 }] },
  layers: [
    {
      name: 'base',
      entry: 'idle',
      states: [
        { name: 'idle', motion: { slot: 'idle' } },
        { name: 'walk', motion: { slot: 'walk' } },
      ],
      transitions: [{ from: 'idle', to: 'walk', when: 'speed > 0.2', duration: 0.2 }],
    },
  ],
};

describe('the checks against an import’s animation manifest', () => {
  const manifest = {
    version: 2,
    nodes: [
      { name: 'pelvis', index: 0, parent: -1 },
      { name: 'spine_01', index: 1, parent: 0 },
    ],
    skins: [],
    root: 0,
    clips: [
      { name: 'Walk', duration: 1, frameRate: 30, frames: 30, tracks: 2 },
      { name: 'Idle', duration: 2, frameRate: 30, frames: 60, tracks: 2 },
    ],
  } as unknown as AnimationManifest;
  const reg = {
    importedAssets: {
      library: { __animation: manifest },
      mannequin: { __animation: manifest },
      noManifest: {},
    },
    animGraphs: {
      walkRun: GRAPH,
      warped: {
        ...GRAPH,
        masks: {},
        modifiers: [{ type: 'ORIENTATION_WARP', direction: { left: 'speed', forward: 'speed' } }],
      },
      // p401: by role and by name, and a tip's socket
      reaching: {
        ...GRAPH,
        masks: {},
        targets: { reach: { type: 'POINT' } },
        modifiers: [
          { type: 'TWO_BONE_IK', root: 'HIPS', mid: 'spine_01', end: 'hand', target: 'reach' },
          {
            type: 'CHAIN_IK',
            from: 'pelvis',
            to: 'arm',
            solver: 'CCD',
            target: 'reach',
            tip: 'grip',
          },
        ],
      },
      // p404 Phase 2: a HAND_IK whose tip the rig hasn't, one whose it has
      gripping: {
        ...GRAPH,
        masks: {},
        targets: { t: { type: 'TRANSFORM' } },
        modifiers: [
          { type: 'HAND_IK', side: 'LEFT', target: 't', tip: 'gripL' },
          { type: 'HAND_IK', side: 'LEFT', target: 't', tip: 'grip' },
        ],
      },
    },
    clipSets: {
      base: { id: 'base', importId: 'library', clips: { idle: 'Idle', walk: 'Walk' } },
      idleOnly: { id: 'idleOnly', importId: 'library', clips: { idle: 'Idle' } },
    },
    rigs: {
      mannequinRig: {
        id: 'mannequinRig',
        importedAsset: 'mannequin',
        roles: {
          HIPS: 'pelvis',
          LEFT_UPPER_ARM: 'pelvis',
          LEFT_LOWER_ARM: 'spine_01',
          LEFT_HAND: 'spine_01',
        },
        sockets: { grip: { bone: 'spine_01' } },
      },
    },
    rigsByImport: { mannequin: 'mannequinRig' },
  } as unknown as Registries;

  it('refuses a rig’s import no JSON has and a bone its skeleton lacks', () => {
    expect(getRigErrors(reg, { importedAsset: 'x', roles: {} })).toEqual([
      'importedAsset: no *.importedAsset.json has the id "x"',
    ]);
    expect(
      getRigErrors(reg, { importedAsset: 'mannequin', roles: { HIPS: 'pelvis', HEAD: 'head' } })
    ).toEqual(['roles.HEAD: the import "mannequin" has no bone "head"']);
    // No manifest (a production gather, no run): the import alone
    expect(getRigErrors(reg, { importedAsset: 'noManifest', roles: { HEAD: 'head' } })).toEqual([]);
  });

  it('refuses a socket’s role the rig lacks and a bone its skeleton lacks', () => {
    const sockets = {
      weaponR: { role: 'RIGHT_HAND' as const },
      hip: { role: 'HIPS' as const, position: { x: 0.2, y: 0, z: 0 } },
      back: { bone: 'spine_03' },
      chest: { bone: 'pelvis', role: 'SPINE_3' as const },
    };
    expect(
      getRigErrors(reg, { importedAsset: 'mannequin', roles: { HIPS: 'pelvis' }, sockets })
    ).toEqual([
      'sockets.weaponR.role: the rig has no role RIGHT_HAND',
      'sockets.back.bone: the import "mannequin" has no bone "spine_03"',
    ]);
    // Without a manifest, the roles still
    expect(
      getRigErrors(reg, { importedAsset: 'noManifest', roles: { HIPS: 'pelvis' }, sockets })
    ).toEqual(['sockets.weaponR.role: the rig has no role RIGHT_HAND']);
  });

  // p401 Phase 2
  it('refuses a limit’s role the rig lacks, a bone its skeleton lacks and a bone two limits name', () => {
    const limits: NonNullable<RigAsset['limits']> = {
      HIPS: { swing: 30 },
      SPINE_1: { swing: 45, twist: [-30, 30] },
      LEFT_LOWER_LEG: { hinge: 'X', twist: [0, 150] },
      ['spine_01']: { swing: 20 },
      pelvis: {},
      ['tail_01']: { swing: 60 },
    };
    const roles = { HIPS: 'pelvis', SPINE_1: 'spine_01' };
    expect(getRigErrors(reg, { importedAsset: 'mannequin', roles, limits })).toEqual([
      'limits.LEFT_LOWER_LEG: the rig has no role LEFT_LOWER_LEG',
      'limits.spine_01: the bone "spine_01" has a limit already (limits.SPINE_1)',
      'limits.pelvis: the bone "pelvis" has a limit already (limits.HIPS)',
      'limits.tail_01: the import "mannequin" has no bone "tail_01"',
    ]);
    // Two roles on one bone name it twice too
    expect(
      getRigErrors(reg, {
        importedAsset: 'mannequin',
        roles: { HIPS: 'pelvis', ROOT: 'pelvis' },
        limits: { ROOT: {}, HIPS: { swing: 30 } },
      })
    ).toEqual(['limits.HIPS: the bone "pelvis" has a limit already (limits.ROOT)']);
    // Without a manifest, everything but a bone's name
    expect(getRigErrors(reg, { importedAsset: 'noManifest', roles, limits })).toEqual([
      'limits.LEFT_LOWER_LEG: the rig has no role LEFT_LOWER_LEG',
      'limits.spine_01: the bone "spine_01" has a limit already (limits.SPINE_1)',
      'limits.pelvis: the bone "pelvis" has a limit already (limits.HIPS)',
    ]);
  });

  // p406 Phase 2
  it('refuses a ragdoll’s required segment off, a joint of the other kind, a segment without its role and a rig without a ragdoll’s roles', () => {
    const roles = {
      HIPS: 'pelvis',
      SPINE_1: 'spine_01',
      HEAD: 'head',
      LEFT_UPPER_ARM: 'upperarm_l',
      LEFT_LOWER_ARM: 'lowerarm_l',
      RIGHT_UPPER_ARM: 'upperarm_r',
      RIGHT_LOWER_ARM: 'lowerarm_r',
      LEFT_UPPER_LEG: 'thigh_l',
      LEFT_LOWER_LEG: 'calf_l',
      RIGHT_UPPER_LEG: 'thigh_r',
      RIGHT_LOWER_LEG: 'calf_r',
    };
    const ragdoll: NonNullable<RigAsset['ragdoll']> = {
      segments: {
        PELVIS: { joint: { AngX: [-10, 10] } },
        HEAD: { enabled: false, joint: { hinge: [0, 90] } },
        LEFT_LOWER_ARM: { joint: { AngY: [-10, 10], hinge: [0, 130] } },
        LEFT_HAND: { enabled: true },
        LEFT_FOOT: { enabled: false },
      },
    };
    const errors = [
      'ragdoll.segments.PELVIS.joint: PELVIS has no joint (it’s the root)',
      'ragdoll.segments.HEAD.enabled: HEAD can’t be off: a ragdoll needs it',
      'ragdoll.segments.HEAD.joint.hinge: HEAD’s joint is a ball joint: give AngX, AngY or AngZ',
      'ragdoll.segments.LEFT_LOWER_ARM.joint.AngY: LEFT_LOWER_ARM’s joint is a hinge: give hinge',
      'ragdoll.segments.LEFT_HAND.enabled: the rig has no role LEFT_HAND',
    ].map((line) => line.replaceAll('’', "'"));
    // No manifest: the ragdoll's checks need none
    expect(getRigErrors(reg, { importedAsset: 'noManifest', roles, ragdoll })).toEqual(errors);
    expect(
      getRigErrors(reg, { importedAsset: 'noManifest', roles: { HIPS: 'pelvis' }, ragdoll: {} })
    ).toEqual([
      'ragdoll: the rig lacks the roles SPINE_3 or SPINE_2 or SPINE_1, NECK or HEAD, LEFT_UPPER_ARM, LEFT_LOWER_ARM, RIGHT_UPPER_ARM, RIGHT_LOWER_ARM, LEFT_UPPER_LEG, LEFT_LOWER_LEG, RIGHT_UPPER_LEG, RIGHT_LOWER_LEG',
    ]);
    // A rig without a ragdoll isn't a humanoid's
    expect(getRigErrors(reg, { importedAsset: 'noManifest', roles: { HIPS: 'pelvis' } })).toEqual(
      []
    );
  });

  it('refuses a clip set’s unknown import, a clip the import lacks and a time past its end', () => {
    expect(
      getClipSetErrors(reg, {
        importId: 'library',
        clips: {
          walk: {
            clip: 'Walk',
            markers: [{ name: 'footL', time: 1.0005 }],
            notifies: [{ name: 'step', time: 1.2 }],
            contacts: [{ foot: 'LEFT_FOOT', start: 0.6, end: 1.1 }],
            ik: [{ name: 'handL', from: 0.5, peak: 0.9, to: 1.3 }],
          },
          run: 'Run',
          other: { importId: 'gone', name: 'X' },
          idle: { variants: [{ clip: 'Idle' }, { clip: { clip: 'Wave' } }] },
        },
      })
    ).toEqual([
      'clips.walk.notifies.0.time: 1.2 s is past the end of "Walk" (1.000 s)',
      'clips.walk.contacts.0.end: 1.1 s is past the end of "Walk" (1.000 s)',
      'clips.walk.ik.0.to: 1.3 s is past the end of "Walk" (1.000 s)',
      'clips.run: the import "library" has no clip "Run"',
      'clips.other: no *.importedAsset.json has the id "gone"',
      'clips.idle.variants.1.clip.clip: the import "library" has no clip "Wave"',
    ]);
    expect(getClipSetErrors(reg, { importId: 'gone', clips: { idle: 'Idle' } })).toEqual([
      'importId: no *.importedAsset.json has the id "gone"',
    ]);
    // A bare name without the set's importId is the instance's import's: unchecked here
    expect(getClipSetErrors(reg, { clips: { idle: 'Anything' } })).toEqual([]);
  });

  it('names a graph’s compile problems with their paths', () => {
    expect(getAnimGraphErrors(GRAPH as never)).toEqual([]);
    const broken = {
      ...GRAPH,
      layers: [{ ...GRAPH.layers[0], transitions: [{ from: 'idle', to: 'run', duration: 0 }] }],
    };
    expect(getAnimGraphErrors(broken as never)).toEqual([
      expect.stringMatching(/^layers\[0\]\.transitions\[0\]\.to: .*'run'/),
    ]);
  });

  it('checks a character’s animation: its ids, its visual, the slots and the rig’s roles', () => {
    const check = (animation: unknown, visual: unknown = { mesh: 'mannequin' }) =>
      getCharacterAnimationProblems(reg, { animation, visual } as never);
    expect(check({ graph: 'walkRun', clipSets: ['base'] })).toEqual({
      errors: [],
      warnings: [
        'animation: the rig "mannequinRig" of "mannequin" has no bone for the graph\'s mask role(s) SPINE_1 (left out of the masks)',
      ],
    });
    expect(check({ graph: 'walkRun', clipSets: ['idleOnly'] }).errors).toEqual([
      'animation.clipSets: no clip set fills the graph "walkRun"\'s slot(s) walk',
    ]);
    expect(check({ graph: 'gone', clipSets: ['nope'] }, { factory: 'capsule' }).errors).toEqual([
      'animation: the visual must be an imported asset ({ mesh: <import id> }), whose group the graph poses',
      'animation.graph: no *.animGraph.json has the id "gone"',
      'animation.clipSets.0: no *.clipSet.json has the id "nope"',
    ]);
    expect(check({ graph: 'walkRun', clipSets: ['base'] }, { mesh: 'library' }).warnings).toEqual([
      'animation: "library" has no *.rig.json, so the graph\'s mask roles (SPINE_1) name no bone',
    ]);
    // A pose modifier's roles: the attach would refuse the graph
    expect(check({ graph: 'warped', clipSets: ['base'] })).toEqual({
      errors: [
        'animation: the rig "mannequinRig" of "mannequin" has no bone for the role(s) SPINE_1 the graph\'s pose modifiers need',
      ],
      warnings: [],
    });
    expect(check({ graph: 'warped', clipSets: ['base'] }, { mesh: 'library' }).errors).toEqual([
      'animation: "library" has no *.rig.json, so the graph\'s pose modifiers find none of their roles (HIPS, SPINE_1)',
    ]);
    expect(getAnimGraphRoles(reg.animGraphs.warped)).toEqual([
      'HIPS',
      'SPINE_1',
      'SPINE_2',
      'SPINE_3',
    ]);
    // p401: an IK modifier's roles counted, its bones by name in the manifest, its tip's socket
    expect(getAnimGraphRoles(reg.animGraphs.reaching)).toEqual(['HIPS']);
    // p403: a LOOK_AT needs the head, the rest when mapped (the eyes too)
    const looking = { ...reg.animGraphs.reaching, modifiers: [{ type: 'LOOK_AT', target: 't' }] };
    expect(getAnimGraphModifierRoles(looking as never)).toEqual({
      required: ['HEAD'],
      optional: ['SPINE_1', 'SPINE_2', 'SPINE_3', 'NECK', 'LEFT_EYE', 'RIGHT_EYE'],
    });
    // p403 Phase 2: an AIM_IK the spine, as AIM_YAW
    const aiming = {
      ...reg.animGraphs.reaching,
      modifiers: [{ type: 'AIM_IK', target: 't', barrel: 'b' }],
    };
    expect(getAnimGraphModifierRoles(aiming as never)).toEqual({
      required: ['SPINE_1'],
      optional: ['SPINE_2', 'SPINE_3'],
    });
    expect(getAnimGraphModifierBones(reg.animGraphs.reaching)).toEqual({
      bones: ['spine_01', 'hand', 'pelvis', 'arm'],
      sockets: ['grip'],
      handSockets: [],
    });
    // p404: a HAND_IK its side's arm, required, its tip a socket
    const gripping = {
      ...reg.animGraphs.reaching,
      modifiers: [
        { type: 'HAND_IK', side: 'LEFT', target: 't', tip: 'gripL' },
        { type: 'HAND_IK', side: 'RIGHT', target: 't' },
      ],
    };
    expect(getAnimGraphModifierRoles(gripping as never)).toEqual({
      required: [
        'LEFT_UPPER_ARM',
        'LEFT_LOWER_ARM',
        'LEFT_HAND',
        'RIGHT_UPPER_ARM',
        'RIGHT_LOWER_ARM',
        'RIGHT_HAND',
      ],
      optional: [],
    });
    expect(getAnimGraphModifierBones(gripping as never)).toEqual({
      bones: [],
      sockets: [],
      handSockets: ['gripL'],
    });
    // p405: a SPRING_CHAIN's from, to and colliders' bones (roles required, names checked), its
    // tip a socket as a CHAIN_IK's
    const swinging = {
      ...reg.animGraphs.reaching,
      modifiers: [
        {
          type: 'SPRING_CHAIN',
          from: 'tail_01',
          to: 'tail_04',
          tip: 'tailTip',
          colliders: [
            { bone: 'LEFT_UPPER_LEG', end: 'LEFT_LOWER_LEG', radius: 0.1 },
            { bone: 'pelvis', radius: 0.2 },
          ],
        },
      ],
    };
    expect(getAnimGraphModifierRoles(swinging as never)).toEqual({
      required: ['LEFT_UPPER_LEG', 'LEFT_LOWER_LEG'],
      optional: [],
    });
    expect(getAnimGraphModifierBones(swinging as never)).toEqual({
      bones: ['tail_01', 'tail_04', 'pelvis'],
      sockets: ['tailTip'],
      handSockets: [],
    });
    // p405 Phase 2: a JIGGLE's bone (a role required, a name checked), its tip a socket
    const jiggling = {
      ...reg.animGraphs.reaching,
      modifiers: [
        { type: 'JIGGLE', bone: 'HEAD' },
        { type: 'JIGGLE', bone: 'ear_L', tip: 'earTip' },
      ],
    };
    expect(getAnimGraphModifierRoles(jiggling as never)).toEqual({
      required: ['HEAD'],
      optional: [],
    });
    expect(getAnimGraphModifierBones(jiggling as never)).toEqual({
      bones: ['ear_L'],
      sockets: ['earTip'],
      handSockets: [],
    });
    expect(check({ graph: 'reaching', clipSets: ['base'] })).toEqual({
      errors: [
        'animation: "mannequin" has no bone "hand", "arm", which the graph\'s IK modifiers name',
      ],
      warnings: [],
    });
    expect(check({ graph: 'reaching', clipSets: ['base'] }, { mesh: 'library' }).errors).toEqual([
      'animation: "library" has no *.rig.json, so the graph\'s pose modifiers find none of their roles (HIPS)',
      'animation: "library" has no bone "hand", "arm", which the graph\'s IK modifiers name',
      'animation: "library" has no *.rig.json, so it has no socket "grip", which a CHAIN_IK\'s, a SPRING_CHAIN\'s or a JIGGLE\'s tip names',
    ]);
    // p404 Phase 2: a HAND_IK's tip socket the rig lacks leaves that hand off, a warning
    expect(check({ graph: 'gripping', clipSets: ['base'] })).toEqual({
      errors: [],
      warnings: [
        'animation: the rig "mannequinRig" has no socket "gripL", which a HAND_IK\'s tip names (that HAND_IK is off)',
      ],
    });
  });
});

const SCENE_FILE = { 'app/scenes/a/a.ts': 'export const scene = async () => {};\n' };
/** A mannequin import with its rig, a clip library, a graph, two sets and a character on them */
const FILES = {
  ...SCENE_FILE,
  'app/scenes/a/a.scene.json': {
    id: 'a',
    sceneFile: 'scenes/a/a.ts',
    clipSets: ['tired'],
    characters: [{ id: 'hero', character: 'hero' }],
  },
  'toolkit/mannequin/mannequin.importedAsset.json': { id: 'mannequin', fileName: 'm.glb' },
  'toolkit/mannequin/m.glb': '',
  'toolkit/mannequin/mannequin.rig.json': {
    importedAsset: 'mannequin',
    roles: { HIPS: 'pelvis', SPINE_1: 'spine_01' },
  },
  'toolkit/library/library.importedAsset.json': { id: 'library', fileName: 'l.glb' },
  'toolkit/library/l.glb': '',
  'toolkit/library/extra.importedAsset.json': { id: 'extra', fileName: 'e.glb' },
  'toolkit/library/e.glb': '',
  'app/animation/walkRun.animGraph.json': {
    name: 'Walk and run',
    ...GRAPH,
    // The animation editor's machine view's (p387 N13)
    __layout: { base: { idle: [0, 0], walk: [160, 0] } },
  },
  'app/animation/base.clipSet.json': {
    importId: 'library',
    clips: { idle: 'Idle', walk: { clip: 'Walk', markers: [{ name: 'footL', time: 0 }] } },
  },
  'app/animation/tired.clipSet.json': {
    clips: { idle: { importId: 'extra', name: 'Idle_Tired' } },
  },
  'app/characters/hero.character.json': {
    controller: { kind: 'DYNAMIC_CHARACTER' },
    visual: { mesh: 'mannequin' },
    animation: { graph: 'walkRun', clipSets: ['base', 'tired'] },
  },
};

describe('the gather', () => {
  it('lists a character’s graph and sets in its scene once, their imports and the rig', () => {
    const { isGathered, json, errors } = gather(FILES);
    expect(errors).toBe('');
    expect(isGathered).toBe(true);
    const scene = json!.scenes.a;
    expect(scene.animGraphs).toEqual(['walkRun']);
    // The scene's own set first, then the character's (the listed one once)
    expect(scene.clipSets).toEqual(['tired', 'base']);
    expect((scene.importedAssets as { id: string }[]).map(({ id }) => id).sort()).toEqual([
      'extra',
      'library',
      'mannequin',
    ]);
    expect(scene.rigs).toEqual(['mannequin']);
    expect(scene.__features).toContain('animation');
    expect((scene.characters as { animation: unknown }[])[0].animation).toEqual({
      graph: 'walkRun',
      clipSets: ['base', 'tired'],
    });
  });

  it('writes no rigs for a scene whose graphs name no mask role', () => {
    const { masks, ...noMasks } = GRAPH;
    const { json, errors } = gather({
      ...FILES,
      'app/animation/walkRun.animGraph.json': {
        ...noMasks,
        layers: [GRAPH.layers[0]],
      },
    });
    expect(errors).toBe('');
    expect(json!.scenes.a).not.toHaveProperty('rigs');
  });

  it('writes the rigs with sockets for a scene whose graphs name no role', () => {
    const { masks, ...noMasks } = GRAPH;
    const { json, errors } = gather({
      ...FILES,
      'app/animation/walkRun.animGraph.json': { ...noMasks, layers: [GRAPH.layers[0]] },
      'toolkit/mannequin/mannequin.rig.json': {
        importedAsset: 'mannequin',
        roles: { HIPS: 'pelvis', SPINE_1: 'spine_01' },
        sockets: { holster: { role: 'HIPS', rotation: { x: 0, y: 90, z: 0 } } },
      },
    });
    expect(errors).toBe('');
    expect(json!.scenes.a.rigs).toEqual(['mannequin']);
    expect(json!.rigs!.mannequin).toMatchObject({
      sockets: { holster: { role: 'HIPS', rotation: { x: 0, y: 90, z: 0 } } },
    });
  });

  // p401 Phase 3
  it('writes the rigs for a scene whose graph has an IK modifier, roles or not', () => {
    const { masks, ...noMasks } = GRAPH;
    const { json, errors } = gather({
      ...FILES,
      'app/animation/walkRun.animGraph.json': {
        ...noMasks,
        targets: { reach: { type: 'POINT' } },
        modifiers: [
          { type: 'CHAIN_IK', from: 'pelvis', to: 'spine_01', solver: 'CCD', target: 'reach' },
        ],
      },
    });
    expect(errors).toBe('');
    expect(json!.scenes.a.rigs).toEqual(['mannequin']);
  });

  // p401 Phase 2
  it('writes a rig’s limits into the data, and fails on a limit’s role the rig lacks', () => {
    const limits = {
      HIPS: { swing: [30, 20], twist: [-15, 15] },
      ['spine_01']: { hinge: 'X', twist: [-10, 60] },
    };
    const rig = { importedAsset: 'mannequin', roles: { HIPS: 'pelvis', SPINE_1: 'spine_01' } };
    const { json, errors } = gather({
      ...FILES,
      'toolkit/mannequin/mannequin.rig.json': { ...rig, limits },
    });
    expect(errors).toBe('');
    expect(json!.scenes.a.rigs).toEqual(['mannequin']);
    expect(json!.rigs!.mannequin).toMatchObject({ limits });
    const failed = gather({
      ...FILES,
      'toolkit/mannequin/mannequin.rig.json': { ...rig, limits: { HEAD: { swing: 60 } } },
    });
    expect(failed.isGathered).toBe(false);
    expect(failed.errors).toContain('mannequin.rig.json: limits.HEAD: the rig has no role HEAD');
  });

  it("writes the rigs for a scene whose sets' notifies name a bone by role", () => {
    const { masks, ...noMasks } = GRAPH;
    const { json, errors } = gather({
      ...FILES,
      'app/animation/walkRun.animGraph.json': { ...noMasks, layers: [GRAPH.layers[0]] },
      'app/animation/base.clipSet.json': {
        importId: 'library',
        clips: {
          idle: 'Idle',
          walk: {
            clip: 'Walk',
            notifies: [
              { name: 'footL', time: 0, bone: 'LEFT_FOOT' },
              { name: 'scuff', time: 0.1, bone: 'foot_l' },
            ],
          },
        },
      },
    });
    expect(errors).toBe('');
    expect(json!.scenes.a.rigs).toEqual(['mannequin']);
  });

  it('keeps each file in the development data and the dev index, and neither in production', () => {
    const { json } = gather(FILES);
    expect(json!.animGraphs!.walkRun.__sourcePath).toBe('src/app/animation/walkRun.animGraph.json');
    expect((json!.animGraphs!.walkRun as { __layout?: unknown }).__layout).toEqual({
      base: { idle: [0, 0], walk: [160, 0] },
    });
    expect(Object.keys(json!.clipSets!)).toEqual(['base', 'tired']);
    expect(Object.keys(json!.rigs!)).toEqual(['mannequin']);
    expect(
      json!.__index!.filter(({ type }) => ['rig', 'clipSet', 'animGraph'].includes(type))
    ).toEqual([
      expect.objectContaining({ type: 'rig', id: 'mannequin' }),
      expect.objectContaining({ type: 'clipSet', id: 'base' }),
      expect.objectContaining({ type: 'clipSet', id: 'tired' }),
      expect.objectContaining({ type: 'animGraph', id: 'walkRun', name: 'Walk and run' }),
    ]);
    // Production: the definitions the scenes list, once however many list them, without the
    // file, the name, the description and the machine view's layout (the debug views')
    const production = gather(
      {
        ...FILES,
        'app/scenes/b/b.ts': SCENE_FILE['app/scenes/a/a.ts'],
        'app/scenes/b/b.scene.json': {
          id: 'b',
          sceneFile: 'scenes/b/b.ts',
          animGraphs: ['walkRun'],
          clipSets: ['base'],
        },
        'app/animation/unused.animGraph.json': GRAPH,
      },
      { isProduction: true }
    ).json!;
    expect(production.scenes.b.animGraphs).toEqual(['walkRun']);
    expect(Object.keys(production.animGraphs!)).toEqual(['walkRun']);
    expect(Object.keys(production.clipSets!)).toEqual(['base', 'tired']);
    expect(Object.keys(production.rigs!)).toEqual(['mannequin']);
    for (const key of ['__sourcePath', 'name', 'description', '__layout']) {
      expect(production.animGraphs!.walkRun).not.toHaveProperty(key);
      expect(production.rigs!.mannequin).not.toHaveProperty(key);
    }
    expect(production).not.toHaveProperty('__index');
  });

  it('fails on a graph’s compile problem, a second rig of an import and an unknown id', () => {
    const { isGathered, errors } = gather({
      ...FILES,
      'app/animation/walkRun.animGraph.json': {
        ...GRAPH,
        layers: [{ ...GRAPH.layers[0], entry: 'sprint' }],
      },
      'app/animation/other.rig.json': { importedAsset: 'mannequin', roles: {} },
      'app/scenes/a/a.scene.json': {
        id: 'a',
        sceneFile: 'scenes/a/a.ts',
        animGraphs: ['missing'],
      },
    });
    expect(isGathered).toBe(false);
    expect(errors).toContain("walkRun.animGraph.json: layers[0].entry: no AnimState 'sprint'");
    // The walk reads app/ before toolkit/: the first file keeps the import
    expect(errors).toContain(
      'mannequin.rig.json: importedAsset: the import "mannequin" has a rig already ("other", src/app/animation/other.rig.json)'
    );
    expect(errors).toContain('Scene "a" lists the animation graph "missing"');
  });

  // p406 Phase 4 (H9)
  it('lists the rig of a character with a ragdoll, and fails one without its animation or its rig’s roles', () => {
    const { masks, ...noMasks } = GRAPH;
    const { roles } = JSON.parse(
      fs.readFileSync(
        path.join(SRC_DIR, 'toolkit/models/characters/aekashaMannequin/aekashaMannequin.rig.json'),
        'utf8'
      )
    ) as { roles: Record<string, string> };
    const hero = FILES['app/characters/hero.character.json'];
    const files = {
      ...FILES,
      // A graph naming no role: the ragdoll's rig is listed for the ragdoll alone
      'app/animation/walkRun.animGraph.json': { ...noMasks, layers: [GRAPH.layers[0]] },
      'toolkit/mannequin/mannequin.rig.json': { importedAsset: 'mannequin', roles },
      'app/characters/hero.character.json': {
        ...hero,
        ragdoll: { mode: 'SIMULATED', totalMass: 80, getUp: 'AT_REST' },
      },
    };
    const { json, errors } = gather(files);
    expect(errors).toBe('');
    const scene = json!.scenes.a;
    expect(scene.rigs).toEqual(['mannequin']);
    expect((scene.characters as { ragdoll: unknown }[])[0].ragdoll).toEqual({
      mode: 'SIMULATED',
      totalMass: 80,
      getUp: 'AT_REST',
    });

    const { animation, ...notAnimated } = files['app/characters/hero.character.json'];
    const unanimated = gather({ ...files, 'app/characters/hero.character.json': notAnimated });
    expect(unanimated.isGathered).toBe(false);
    expect(unanimated.errors).toContain(
      "hero.character.json: ragdoll: needs the character's animation (the ragdoll is its visual's animated instance's)"
    );
    const lacking = gather({
      ...files,
      'toolkit/mannequin/mannequin.rig.json': FILES['toolkit/mannequin/mannequin.rig.json'],
    });
    expect(lacking.isGathered).toBe(false);
    expect(lacking.errors).toContain(
      'ragdoll: the rig "mannequin" of "mannequin" lacks the roles NECK or HEAD, LEFT_UPPER_ARM,'
    );
    // An inline character's, on an import without a rig
    const inline = gather({
      ...files,
      'app/scenes/a/a.scene.json': {
        id: 'a',
        sceneFile: 'scenes/a/a.ts',
        characters: [
          {
            id: 'plain',
            character: {
              ...files['app/characters/hero.character.json'],
              visual: { mesh: 'library' },
            },
          },
        ],
      },
    });
    expect(inline.isGathered).toBe(false);
    expect(inline.errors).toContain(
      'Scene "a": the character "plain": ragdoll: "library" has no *.rig.json, whose roles the ragdoll\'s body plan is made from'
    );
    // A save entry's, giving the ragdoll
    const saved = gather({
      ...files,
      'app/characters/hero.character.json': {
        ...hero,
        visual: { mesh: 'library' },
        __saveData: { a: [{ ragdoll: { mode: 'VISUAL' } }] },
      },
    });
    expect(saved.isGathered).toBe(false);
    expect(saved.errors).toContain('__saveData.a[0].ragdoll: "library" has no *.rig.json');
  });

  // p406 Phase 5 (T8)
  it('fails a death’s slot the graph doesn’t play, a notify its clip lacks and variants for a SIMULATED one', () => {
    const { roles } = JSON.parse(
      fs.readFileSync(
        path.join(SRC_DIR, 'toolkit/models/characters/aekashaMannequin/aekashaMannequin.rig.json'),
        'utf8'
      )
    ) as { roles: Record<string, string> };
    const hero = FILES['app/characters/hero.character.json'];
    const withDeath = (ragdoll: object, extra: Record<string, unknown> = {}) =>
      gather({
        ...FILES,
        'toolkit/mannequin/mannequin.rig.json': { importedAsset: 'mannequin', roles },
        'app/animation/base.clipSet.json': {
          importId: 'library',
          clips: {
            idle: 'Idle',
            walk: { clip: 'Walk', notifies: [{ name: 'limp', time: 0.2 }] },
          },
        },
        'app/characters/hero.character.json': { ...hero, ragdoll },
        ...extra,
      });
    // The slot and the notify given; the tumble bound too
    const given = withDeath({
      mode: 'VISUAL',
      onTumble: 'VISUAL',
      onDeath: { slot: 'walk', notify: 'limp', rest: 'SLEEP', atRest: { minTime: 2 } },
    });
    expect(given.errors).toBe('');
    expect((given.json!.scenes.a.characters as { ragdoll: unknown }[])[0].ragdoll).toEqual({
      mode: 'VISUAL',
      onTumble: 'VISUAL',
      onDeath: { slot: 'walk', notify: 'limp', rest: 'SLEEP', atRest: { minTime: 2 } },
    });
    // No onDeath: nothing checked (a death from code falls back to straight away)
    expect(withDeath({ mode: 'VISUAL' }).errors).toBe('');
    // The defaults: the graph has no slot death
    const noSlot = withDeath({ mode: 'VISUAL', onDeath: {} });
    expect(noSlot.isGathered).toBe(false);
    expect(noSlot.errors).toContain(
      'hero.character.json: ragdoll.onDeath.slot: the graph "walkRun" plays no clip slot "death" (its death AnimState\'s)'
    );
    const noNotify = withDeath({ mode: 'VISUAL', onDeath: { slot: 'walk' } });
    expect(noNotify.isGathered).toBe(false);
    expect(noNotify.errors).toContain(
      'hero.character.json: ragdoll.onDeath.notify: no clip set of the character gives the slot "walk"\'s clip "Walk" the notify "ragdoll" (where its ragdoll starts)'
    );
    // A later set's variants fill the slot: their first clip's notify (another set's registration
    // of the clip counts), one clip for a SIMULATED death
    const variants = {
      'app/animation/dying.clipSet.json': {
        importId: 'library',
        clips: { walk: { variants: [{ clip: 'Walk' }, { clip: 'Walk_Limp' }] } },
      },
      'app/characters/hero.character.json': {
        ...hero,
        animation: { graph: 'walkRun', clipSets: ['base', 'tired', 'dying'] },
        ragdoll: { mode: 'SIMULATED', onDeath: { slot: 'walk', notify: 'limp' } },
      },
    };
    const simulated = withDeath({}, variants);
    expect(simulated.isGathered).toBe(false);
    expect(simulated.errors).toContain(
      'hero.character.json: ragdoll.onDeath.slot: the clip set "dying"\'s slot "walk" has variants, and a SIMULATED death needs one clip (its steps are counted from the clip\'s notify)'
    );
    expect(simulated.errors).not.toContain('ragdoll.onDeath.notify');
    const visual = withDeath(
      {},
      {
        ...variants,
        'app/characters/hero.character.json': {
          ...variants['app/characters/hero.character.json'],
          ragdoll: { mode: 'VISUAL', onDeath: { slot: 'walk', notify: 'limp' } },
        },
      }
    );
    expect(visual.errors).toBe('');
    // A save entry's
    const saved = withDeath(
      { mode: 'VISUAL' },
      {
        'app/characters/hero.character.json': {
          ...hero,
          ragdoll: { mode: 'VISUAL' },
          __saveData: { a: [{ ragdoll: { mode: 'VISUAL', onDeath: { notify: 'limp' } } }] },
        },
      }
    );
    expect(saved.isGathered).toBe(false);
    expect(saved.errors).toContain(
      '__saveData.a[0].ragdoll.onDeath.slot: the graph "walkRun" plays no clip slot "death"'
    );
  });

  it('checks an inline character’s animation, and a save entry’s', () => {
    const inline = gather({
      ...FILES,
      'app/scenes/a/a.scene.json': {
        id: 'a',
        sceneFile: 'scenes/a/a.ts',
        characters: [
          {
            id: 'capsule',
            character: {
              controller: { kind: 'DYNAMIC_CHARACTER' },
              visual: { factory: 'beakedCapsule' },
              animation: { graph: 'walkRun', clipSets: ['base'] },
            },
          },
        ],
      },
    });
    expect(inline.isGathered).toBe(false);
    expect(inline.errors).toContain(
      'Scene "a": the character "capsule": animation: the visual must be an imported asset'
    );
    const saved = gather({
      ...FILES,
      'app/characters/hero.character.json': {
        ...FILES['app/characters/hero.character.json'],
        __saveData: { a: [{ animation: { graph: 'walkRun', clipSets: ['tired'] } }] },
      },
    });
    expect(saved.errors).toContain(
      '__saveData.a[0].animation.clipSets: no clip set fills the graph "walkRun"\'s slot(s) walk'
    );
  });
});
