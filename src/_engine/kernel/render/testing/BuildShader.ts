// A material's WGSL built in Node (p396 Phase 1, shared since Phase 4): three's own
// `WGSLNodeBuilder`, as the renderer's node manager runs it, without a GPU. Only tests import it.
// Two three internals are stood in for, so a three upgrade may break it here (it fails in this
// helper, not in a test's assertion): the renderer's shared bind groups (`_bindings`, made by
// `init()`) and the backend's feature query.
import * as THREE from 'three/webgpu';

/** A stand-in canvas: the renderer is never initialised, only its node library and lighting
 * are used */
const CANVAS = {
  style: {},
  width: 1,
  height: 1,
  addEventListener: () => {},
  removeEventListener: () => {},
  getContext: () => null,
  setAttribute: () => {},
} as unknown as HTMLCanvasElement;

/** The builder's members the build uses, which three's types leave out of `WGSLNodeBuilder` */
type ShaderBuilder = {
  scene: THREE.Scene;
  camera: THREE.Camera;
  material: THREE.Material;
  lightsNode: THREE.LightsNode;
  build: () => void;
  vertexShader: string;
  fragmentShader: string;
};

/**
 * The WGSL a material builds (vertex, then fragment) on a mesh lit by a directional light: three's
 * own `WGSLNodeBuilder`, without a GPU. A classic material is converted as the renderer converts
 * it (`library.fromMaterial`). The backend has no optional feature.
 * @internal
 * @param geometry the mesh's geometry (default a unit box)
 */
export const buildShader = (
  material: THREE.Material,
  geometry: THREE.BufferGeometry = new THREE.BoxGeometry()
) => {
  const renderer = new THREE.WebGPURenderer({ canvas: CANVAS });
  (renderer as unknown as { _bindings: undefined })._bindings = undefined;
  renderer.hasFeature = () => false;
  const scene = new THREE.Scene();
  const light = new THREE.DirectionalLight();
  const mesh = new THREE.Mesh(geometry, material);
  scene.add(light, mesh);
  const builder = new THREE.WGSLNodeBuilder(mesh, renderer) as unknown as ShaderBuilder;
  builder.scene = scene;
  builder.camera = new THREE.PerspectiveCamera();
  const lights = renderer.lighting.createNode();
  lights.setLights([light]);
  builder.lightsNode = lights;
  builder.material = renderer.library.fromMaterial(material) ?? material;
  builder.build();
  return `${builder.vertexShader}\n${builder.fragmentShader}`;
};
