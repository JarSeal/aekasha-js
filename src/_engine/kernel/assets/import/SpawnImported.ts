import * as THREE from 'three/webgpu';
import { lerror, lwarn } from '../../../utils/Logger';
import { type ECSWorld, getECSWorld, getEntityIdByAppId } from '../../ecs/ECS';
import { ComponentType } from '../../ecs/ECSCoreComponents';
import { addToGroupEntity, createGroupEntity } from '../../scene/Group';
import { getGeometryRegistry } from '../Geometry';
import { getMaterial } from '../Material';
import {
  addMeshEntity,
  createMeshEntity,
  resolveMeshAssets,
  setMeshLod,
  type MeshProps,
} from '../../mesh/Mesh';
import { parseCustomProps } from './CustomProps';
import {
  getImportAnimation,
  getImportInstancesSpawn,
  getImportPhysicsSpawn,
  type ImportAnimationSpawn,
  type ImportInstancesSpawn,
  warnMissingImportExtension,
} from './ImportExtensions';
import { groupImportPhysicsNodes } from './ImportPhysicsGroups';
import { getImportedAnimation, getImportedAsset, retagImportedAsset } from './ImportRegistry';
import type {
  ImportedAssetManifest,
  ImportedGeometryInfo,
  ImportSpawnNode,
  SpawnImportedParams,
  SpawnImportedResult,
} from './ImportTypes';

/** Used for visible pieces when no `material` is given (glTF materials are never imported). */
const DEFAULT_MATERIAL = { id: 'importedAssetDefault', type: 'STANDARD' } as const;

const getRootMatrix = (transform: SpawnImportedParams['transform']) => {
  const position = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();
  if (transform?.position)
    position.set(transform.position.x, transform.position.y, transform.position.z);
  if (transform?.quaternion) {
    const q = transform.quaternion;
    quaternion.set(q.x, q.y, q.z, q.w);
  } else if (transform?.rotation) {
    const r = transform.rotation;
    quaternion.setFromEuler(new THREE.Euler(r.x, r.y, r.z));
  }
  return new THREE.Matrix4().compose(position, quaternion, new THREE.Vector3(1, 1, 1));
};

const toSpawnNodes = (
  manifest: ImportedAssetManifest,
  params: SpawnImportedParams,
  isLeftOut: (index: number) => boolean
): ImportSpawnNode[] => {
  const rootMatrix = getRootMatrix(params.transform);
  const overrides = Array.isArray(params.physicsParams)
    ? params.physicsParams
    : params.physicsParams
      ? [params.physicsParams]
      : [];
  const registry = getGeometryRegistry();
  const nameCounts = new Map<string, number>();
  const nodes: ImportSpawnNode[] = [];

  manifest.geometries.forEach((info, i) => {
    const count = (nameCounts.get(info.nodeName) || 0) + 1;
    nameCounts.set(info.nodeName, count);
    if ((params.filter && !params.filter(info)) || isLeftOut(i)) return;

    const geometry = registry[info.geometryId]?.resource;
    if (!geometry) {
      lerror(
        `spawnImportedAsset: geometry "${info.geometryId}" of import "${manifest.id}" is not registered (released?), node "${info.nodeName}" skipped.`
      );
      return;
    }

    const { position: p, quaternion: q, scale: s } = info.transform;
    const matrix = new THREE.Matrix4()
      .compose(
        new THREE.Vector3(p.x, p.y, p.z),
        new THREE.Quaternion(q.x, q.y, q.z, q.w),
        new THREE.Vector3(s.x, s.y, s.z)
      )
      .premultiply(rootMatrix);
    const position = new THREE.Vector3();
    const quaternion = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    matrix.decompose(position, quaternion, scale);

    nodes.push({
      info,
      geometry,
      props: overrides[i] ? parseCustomProps(info.customProps.raw, overrides[i]) : info.customProps,
      override: overrides[i],
      localName: count > 1 ? `${info.nodeName}#${count - 1}` : info.nodeName,
      position,
      quaternion,
      scale,
    });
  });
  return nodes;
};

/** A grouped spawn's group entity, at the root transform, with the pieces' app id prefix (none:
 * a generated one) and the spawn's entity options */
const createImportGroup = (
  params: SpawnImportedParams,
  appId: string | undefined,
  world: ECSWorld
) => {
  const { position, rotation, quaternion: q } = params.transform ?? {};
  return createGroupEntity(
    {
      appId,
      position,
      rotation,
      quaternion: q ? new THREE.Quaternion(q.x, q.y, q.z, q.w) : undefined,
    },
    { ...params.entityOpts, appId, world }
  );
};

/** Warns once per spawn about what a grouped spawn leaves out of the nodes' custom props */
const warnGroupedLeftOut = (importId: string, nodes: ImportSpawnNode[]) => {
  const leftOut = nodes
    .filter((node) => node.props.isPhysObj || node.props.merge || node.info.instances)
    .map((node) => node.info.nodeName);
  if (!leftOut.length) return;
  lwarn(
    `spawnImportedAsset: a grouped spawn of "${importId}" leaves out its nodes' physics, GPU instances and merges (${leftOut.join(', ')}): they wouldn't follow the group. Their meshes (a keepMesh one's, an instanced node's once) are in it.`
  );
};

const MATRIX_SIZE = 16;

/** A node's instances in world space: its composed transform applied to each */
const toWorldInstances = (node: ImportSpawnNode, matrices: Float32Array) => {
  const nodeMatrix = new THREE.Matrix4().compose(node.position, node.quaternion, node.scale);
  const instance = new THREE.Matrix4();
  const world = new Float32Array(matrices.length);
  for (let i = 0; i < matrices.length; i += MATRIX_SIZE) {
    instance.fromArray(matrices, i).premultiply(nodeMatrix).toArray(world, i);
  }
  return world;
};

/** A skinned piece's mesh entity: a `SkinnedMesh`, unbound (the animation extension binds it),
 * in its instance's root group at identity (glTF ignores a skinned mesh node's own transform, and
 * so do its `meshProps`' transform fields), never merged */
const createSkinnedMeshEntity = (
  node: ImportSpawnNode,
  meshProps: Partial<MeshProps> | undefined,
  opts: {
    params: SpawnImportedParams;
    material: MeshProps['mat'];
    appId: string | undefined;
    rootEntityId: number;
    world: ECSWorld;
  }
) => {
  const { params, appId, world } = opts;
  const {
    geo,
    mat,
    matOverrides,
    merge: _merge,
    physics: _physics,
    position: _position,
    rotation: _rotation,
    quaternion: _quaternion,
    scale: _scale,
    ...props
  } = meshProps ?? {};
  const assets = resolveMeshAssets(
    { geo: geo ?? node.info.geometryId, mat: mat ?? opts.material, matOverrides, appId },
    appId,
    'spawnImportedAsset'
  );
  const mesh = new THREE.SkinnedMesh(assets.geo, assets.mat);
  const entityId = addMeshEntity(
    mesh,
    {
      ...props,
      castShadow: props.castShadow ?? params.castShadow,
      receiveShadow: props.receiveShadow ?? params.receiveShadow,
      appId,
    },
    { ...params.entityOpts, appId, world, doNotAddToScene: true }
  );
  addToGroupEntity(opts.rootEntityId, mesh, world);
  return { entityId, mesh };
};

/** Warns about an animated import's physics nodes that can't follow their node: one without a
 * mesh entity (a collider-only node), and a body whose colliders' nodes follow different
 * animated nodes (they'd move as one) */
const warnAnimatedPhysics = (
  manifest: ImportedAssetManifest,
  nodes: ImportSpawnNode[],
  anchors: Int16Array
) => {
  const anchorOf = (node: ImportSpawnNode) => anchors[manifest.geometries.indexOf(node.info)] ?? -1;
  const headless = nodes.filter(
    (node) => node.props.isPhysObj && !node.props.keepMesh && anchorOf(node) >= 0
  );
  if (headless.length) {
    lwarn(
      `spawnImportedAsset: import "${manifest.id}": an animated node's collider without its mesh doesn't follow its clips (${headless.map(({ info }) => info.nodeName).join(', ')}): give it keepMesh.`
    );
  }
  for (const { rigid, nodes: group } of groupImportPhysicsNodes(nodes).groups) {
    // The nodes whose colliders the body carries (a plain node can join a lone body's group)
    const members = group.filter(
      (node) => node === rigid || (node.props.isPhysObj && node.props.colliderParams)
    );
    const groupAnchors = new Set(members.map(anchorOf));
    if (groupAnchors.size < 2 || ![...groupAnchors].some((anchor) => anchor >= 0)) continue;
    lwarn(
      `spawnImportedAsset: import "${manifest.id}": the body of "${rigid.info.nodeName}" has colliders on nodes that move apart (${members.map(({ info }) => info.nodeName).join(', ')}): they move as one, with its node. Give each animated node a body of its own.`
    );
  }
};

const getMeshProps = (
  params: SpawnImportedParams,
  info: ImportedGeometryInfo,
  index: number
): Partial<MeshProps> | undefined =>
  Array.isArray(params.meshProps) ? params.meshProps[index] : params.meshProps?.[info.geometryId];

/**
 * Spawns an import's mesh and physics entities from its manifest: one mesh entity per visible
 * node (non-physics nodes and `keepMesh` physics nodes), using the registered geometry by id and
 * an engine material, at root transform ∘ node transform (node scale included), and the physics
 * the nodes' Blender custom props (or `physicsParams` overrides) describe, via the Physics API
 * (the `physics()` feature: without it, the physics nodes spawn no bodies, with a warning).
 * A piece is drawn merged into a merge group by its node's `merge` custom prop or the spawn's
 * `merge` (the `merging()` feature), joining at the group's next build.
 *
 * A node of GPU instances (`EXT_mesh_gpu_instancing`, eg. Blender's Geometry Nodes exported with
 * GPU Instances) is drawn as static instances in 16 m cells (`createStaticInstances`, the
 * `instancing()` feature), each cell a mesh entity `<appId>/<node>/<cellX>,<cellZ>`: its
 * `meshProps` entry's geometry, material, shadows and `lod` apply to every cell, its transform
 * fields, `merge` and physics don't; its cells are made once their code has loaded (with the first
 * such node), none when the scene was left meanwhile. Without `instancing()` it warns once and
 * draws the geometry once, at the node. A point cloud (`aekScatterPoints`) spawns nothing: it's a scatter's data.
 * With `group`, the pieces are children of one group entity at the root transform instead (their
 * physics, GPU instances and merges left out), so moving it moves them all.
 * A skinned piece (the `animation()` feature) is a `SkinnedMesh` in the instance's root group (the
 * spawn's group, else one of its own at the root transform, `animationEntityId`) at identity,
 * without physics or a merge; the root gets the `ANIMATION` component (its bones, skeletons and
 * pose), the bones at the rest pose. Without `animation()` it's a plain mesh, unskinned, with a
 * warning. A plain piece whose node (or an ancestor) a clip animates or a skin joins (a prop's
 * lid, a rigid mesh on a joint) follows that node: the import's instance gets the same root and
 * `ANIMATION`, the piece stays where it'd be (in the group with `group`) and is never merged.
 * A skinned mesh named `<mesh>__lod<n>` in the file is a distant level of the skinned mesh
 * `<mesh>`: a skinned mesh of its own, hidden until the instance's `lod` (or `setMeshLod` on
 * `animationEntityId`) shows its level in the base's place.
 * @param manifestOrId an import's manifest, or the id of an imported asset
 * @param params the root transform, the material, the mesh and physics overrides, and the world
 * @returns the created entities (none, with an error logged, for an id that isn't imported)
 * @example
 * ```ts
 * import { spawnImportedAsset } from 'aekasha';
 *
 * // A crate imported earlier (importAssetAsync), as a dynamic body with a box collider
 * const { physicsEntityIds } = await spawnImportedAsset('crate', {
 *   transform: { position: { x: 0, y: 2, z: 0 } },
 *   material: 'crateMaterial',
 *   physicsParams: {
 *     isPhysObj: true,
 *     keepMesh: true,
 *     rigidBody: { rigidType: 'DYNAMIC' },
 *     collider: { type: 'BOX' },
 *   },
 * });
 * ```
 */
export const spawnImportedAsset = async (
  manifestOrId: ImportedAssetManifest | string,
  params: SpawnImportedParams = {}
): Promise<SpawnImportedResult> => {
  const manifest = typeof manifestOrId === 'string' ? getImportedAsset(manifestOrId) : manifestOrId;
  if (!manifest) {
    lerror(`spawnImportedAsset: no imported asset with id "${manifestOrId}" (import it first).`);
    return { meshEntityIds: [], physicsEntityIds: [] };
  }
  // Claimed for the scene spawning it (its collider-only geometries take no refs), see AssetOwners
  retagImportedAsset(manifest.id);

  // The animated pieces (the animation extension, `animation()`): the skinned meshes, and the
  // plain meshes that follow a rig node (a prop's). Its instance spawn is loaded before anything
  // is made, so they're bound as they're made, never drawn unbound
  const animationExtension = getImportAnimation();
  const animation = animationExtension ? getImportedAnimation(manifest.id) : null;
  const skinnedGeometries = new Set(animation?.skins.flatMap(({ primitives }) => primitives));

  const { group: isGrouped, world = getECSWorld() } = params;
  // A group is at the root transform, its pieces under it at their own. A skinned mesh's distant
  // level the extraction refused (warned there) is never drawn
  const refusedLevels = animation?.primitiveLevels;
  const nodes = toSpawnNodes(
    manifest,
    isGrouped ? { ...params, transform: undefined } : params,
    (i) => (refusedLevels ? refusedLevels[i] < 0 : false)
  );
  const skinnedNodes = new Set(
    nodes.filter(
      (node) =>
        !node.info.instances && skinnedGeometries.has(manifest.geometries.indexOf(node.info))
    )
  );
  // A collider-only node has no mesh entity to follow its node
  const animatedPieceNodes = new Set(
    nodes.filter(
      (node) =>
        !node.info.instances &&
        !skinnedNodes.has(node) &&
        !(node.props.isPhysObj && !node.props.keepMesh) &&
        (animation?.primitiveAnchors[manifest.geometries.indexOf(node.info)] ?? -1) >= 0
    )
  );
  const spawner =
    animationExtension && (skinnedNodes.size || animatedPieceNodes.size)
      ? await animationExtension.loadSpawnInstanceAsync()
      : null;
  if (!animationExtension && nodes.some((node) => node.geometry.getAttribute('skinIndex'))) {
    warnMissingImportExtension(
      'animation',
      'spawnImportedAsset (a skinned mesh; spawned unskinned, in its bind pose)'
    );
  }
  let appIdPrefix: string | undefined = params.entityOpts?.appId ?? manifest.id;
  if (
    (nodes.length &&
      getEntityIdByAppId(`${appIdPrefix}/${nodes[0].localName}`, world) !== undefined) ||
    ((isGrouped || skinnedNodes.size || animatedPieceNodes.size) &&
      getEntityIdByAppId(appIdPrefix, world) !== undefined)
  ) {
    lwarn(
      `spawnImportedAsset: entities with the appId prefix "${appIdPrefix}" already exist, so this spawn of "${manifest.id}" gets generated appIds. Pass a distinct entityOpts.appId for stable ones.`
    );
    appIdPrefix = undefined;
  }

  let material: MeshProps['mat'] = DEFAULT_MATERIAL;
  if (typeof params.material === 'string') {
    const registered = getMaterial(params.material);
    if (registered) material = registered;
    else lerror(`spawnImportedAsset: material "${params.material}" not found, using the default.`);
  } else if (params.material) {
    material = params.material;
  }

  // The spawn's `merge` leaves out the nodes of a physics group whose body moves: their anchor's
  // mesh moves with it
  const movingNodes = new Set(
    groupImportPhysicsNodes(nodes)
      .groups.filter(({ rigid }) => rigid.props.rigidType !== 'FIXED')
      .flatMap(({ nodes: group }) => group)
  );

  const groupEntityId = isGrouped ? createImportGroup(params, appIdPrefix, world) : undefined;
  if (isGrouped) warnGroupedLeftOut(manifest.id, nodes);
  // The animated instance's root: the spawn's group, else a group of its own at the root
  // transform
  const animationEntityId =
    skinnedNodes.size || animatedPieceNodes.size
      ? groupEntityId ?? createImportGroup(params, appIdPrefix, world)
      : undefined;
  const skinnedMeshes: ImportAnimationSpawn['meshes'] = [];
  const animatedPieces: ImportAnimationSpawn['pieces'] = [];

  const meshEntityIds: number[] = [];
  const spawnInstances = isGrouped ? null : getImportInstancesSpawn();
  const instancedNodes = new Set<ImportSpawnNode>();
  /** The GPU instances' spawns, each with its place in `meshEntityIds` */
  const instanceSpawns: { at: number; spawn: ImportInstancesSpawn }[] = [];
  nodes.forEach((node) => {
    const index = manifest.geometries.indexOf(node.info);
    const meshProps = getMeshProps(params, node.info, index);
    const appId =
      meshProps?.appId ?? (appIdPrefix ? `${appIdPrefix}/${node.localName}` : undefined);
    const { instances } = node.info;
    if (instances && spawnInstances) {
      instancedNodes.add(node);
      if (node.props.isPhysObj || node.props.merge) {
        lwarn(
          `spawnImportedAsset: node "${node.info.nodeName}" of import "${manifest.id}" has GPU instances, which get no physics or merge (its custom props ask for them): ignored.`
        );
      }
      const { appId: _appId, ...entityOpts } = params.entityOpts ?? {};
      instanceSpawns.push({
        at: meshEntityIds.length,
        spawn: {
          // Generated app ids (a spawn whose prefix is taken) are unique, as a mesh's UUID
          id: appId ?? `${manifest.id}/${node.localName}/${THREE.MathUtils.generateUUID()}`,
          geometry: meshProps?.geo ?? node.info.geometryId,
          material: meshProps?.mat ?? material,
          matrices: toWorldInstances(node, instances.matrices),
          colors: instances.colors,
          castShadow: meshProps?.castShadow ?? params.castShadow,
          receiveShadow: meshProps?.receiveShadow ?? params.receiveShadow,
          lod: meshProps?.lod,
          entityOpts,
          world,
        },
      });
      return;
    }
    if (instances && !isGrouped) {
      warnMissingImportExtension(
        'instancing',
        'spawnImportedAsset (a node of GPU instances; drawn once, at the node)'
      );
    }
    if (skinnedNodes.has(node) && animationEntityId !== undefined) {
      if (node.props.isPhysObj || node.props.merge) {
        lwarn(
          `spawnImportedAsset: node "${node.info.nodeName}" of import "${manifest.id}" is skinned, which gets no physics or merge (its custom props ask for them): ignored.`
        );
      }
      const { entityId, mesh } = createSkinnedMeshEntity(node, meshProps, {
        params,
        material,
        appId,
        rootEntityId: animationEntityId,
        world,
      });
      node.entityId = entityId;
      meshEntityIds.push(entityId);
      skinnedMeshes.push({ entityId, mesh, geometryIndex: index });
      return;
    }
    if (node.props.isPhysObj && !node.props.keepMesh) return;
    // An animated piece moves: never merged
    const isAnimatedPiece = animatedPieceNodes.has(node) && animationEntityId !== undefined;
    if (isAnimatedPiece && (meshProps?.merge || node.props.merge)) {
      lwarn(
        `spawnImportedAsset: node "${node.info.nodeName}" of import "${manifest.id}" is animated, which gets no merge (its custom props or meshProps ask for one): ignored.`
      );
    }
    const hasTransformOverride = Boolean(meshProps?.rotation || meshProps?.quaternion);
    node.entityId = createMeshEntity(
      {
        ...meshProps,
        geo: meshProps?.geo ?? node.info.geometryId,
        mat: meshProps?.mat ?? material,
        castShadow: meshProps?.castShadow ?? params.castShadow,
        receiveShadow: meshProps?.receiveShadow ?? params.receiveShadow,
        position: meshProps?.position ?? node.position,
        quaternion: hasTransformOverride ? meshProps?.quaternion : node.quaternion,
        scale: meshProps?.scale ?? node.scale,
        merge:
          isGrouped || isAnimatedPiece
            ? undefined
            : meshProps?.merge ??
              node.props.merge ??
              (movingNodes.has(node) ? undefined : params.merge),
        appId,
      },
      { ...params.entityOpts, appId, world, ...(isGrouped ? { doNotAddToScene: true } : {}) }
    );
    meshEntityIds.push(node.entityId);
    const object = world.getComponent(node.entityId, ComponentType.OBJECT3D)?.value;
    if (object && groupEntityId !== undefined) addToGroupEntity(groupEntityId, object, world);
    if (object && isAnimatedPiece) {
      animatedPieces.push({ entityId: node.entityId, object, geometryIndex: index });
    }
  });
  // Right after they're made, before any await: no frame draws them unbound or at rest
  if (spawner && animation && animationEntityId !== undefined) {
    spawner.spawnInstance({
      importId: manifest.id,
      animation,
      rootEntityId: animationEntityId,
      meshes: skinnedMeshes,
      pieces: animatedPieces,
      manifest,
      world,
    });
    // The instance's levels: a LOD on its root (the mesh levels' target)
    if (params.lod && skinnedMeshes.length) void setMeshLod(animationEntityId, params.lod, world);
  }
  if (spawnInstances && instanceSpawns.length) {
    // Their code loads with the first: each node's cells go in at its place, the last first
    const cells = await Promise.all(instanceSpawns.map(({ spawn }) => spawnInstances(spawn)));
    for (let i = instanceSpawns.length - 1; i >= 0; i--) {
      meshEntityIds.splice(instanceSpawns[i].at, 0, ...cells[i]);
    }
  }

  // The physics extension (`physics()`) spawns the bodies and colliders the nodes describe
  let physicsEntityIds: number[] = [];
  const physicsNodes =
    instancedNodes.size || skinnedNodes.size
      ? nodes.filter((node) => !instancedNodes.has(node) && !skinnedNodes.has(node))
      : nodes;
  if (!isGrouped && physicsNodes.some((node) => node.props.isPhysObj)) {
    const spawnPhysics = getImportPhysicsSpawn();
    if (spawnPhysics) {
      physicsEntityIds = await spawnPhysics({
        nodes: physicsNodes,
        params,
        appIdPrefix,
        importId: manifest.id,
        world,
      });
    } else warnMissingImportExtension('physics', 'spawnImportedAsset (a node with physics)');
    if (animation) warnAnimatedPhysics(manifest, physicsNodes, animation.primitiveAnchors);
  }
  // The pieces' kinematic bodies follow the clips at the steps (the scene may have been left
  // while the bodies were made)
  if (
    spawner &&
    animatedPieces.length &&
    physicsEntityIds.length &&
    animationEntityId !== undefined &&
    world.isAlive(animationEntityId)
  ) {
    spawner.attachBodies(animationEntityId, world);
  }
  return {
    meshEntityIds,
    physicsEntityIds,
    ...(groupEntityId !== undefined ? { groupEntityId } : {}),
    ...(animationEntityId !== undefined ? { animationEntityId } : {}),
  };
};
