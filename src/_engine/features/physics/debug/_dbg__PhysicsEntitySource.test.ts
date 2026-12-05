import { describe, expect, it, vi } from 'vitest';

const SCENE_PATH = 'src/app/scenes/jsonScene/jsonScene.scene.json';

// The development data as the gather writes it: the scene's meshes resolved (a listed one's
// `appId` its id), its own `physicsBodies` as written
const data = vi.hoisted(() => ({
  scenes: {
    jsonScene: {
      meshes: [
        { props: { appId: 'inlineCrate', geo: 'crateGeo', physics: { colliders: [] } } },
        { props: { appId: 'listedBox', geo: 'boxGeo', physics: { colliders: [] } } },
      ],
      physicsBodies: [{ id: 'wall', colliders: [] }],
      __sourcePath: 'src/app/scenes/jsonScene/jsonScene.scene.json',
    },
    // Gathered before the scenes had their file
    oldScene: { physicsBodies: [{ id: 'wall', colliders: [] }] },
  },
  meshes: { listedBox: { __sourcePath: 'src/app/meshes/listedBox.mesh.json' } },
}));
vi.mock(import('../../../kernel/scene/Scene'), async (importOriginal) => ({
  ...(await importOriginal()),
  getGeneratedAppData: () => data as never,
}));

import { findPhysicsEntitySource } from './_dbg__PhysicsEntitySource';

describe('a physics entity’s source JSON (p845 D6)', () => {
  it('opens the scene JSON at a physicsBodies entry', () => {
    expect(findPhysicsEntitySource('jsonScene', 'wall')).toEqual({
      path: SCENE_PATH,
      search: '"id": "wall"',
    });
  });

  it('opens a listed mesh’s own file, an inline one’s scene JSON at its app id', () => {
    expect(findPhysicsEntitySource('jsonScene', 'listedBox')).toEqual({
      path: 'src/app/meshes/listedBox.mesh.json',
    });
    expect(findPhysicsEntitySource('jsonScene', 'inlineCrate')).toEqual({
      path: SCENE_PATH,
      search: '"appId": "inlineCrate"',
    });
  });

  it('has none for a body made in code, another scene or data without paths', () => {
    expect(findPhysicsEntitySource('jsonScene', 'codeBall')).toBeNull();
    expect(findPhysicsEntitySource('gone', 'wall')).toBeNull();
    expect(findPhysicsEntitySource('oldScene', 'wall')).toBeNull();
  });
});
