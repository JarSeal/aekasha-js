export type { AppData, GeneratedAppJson } from './kernel/scene/AppData';
export { resolveAssetUrl } from './kernel/assets/AssetUrl';
export type { GeneratedAssetUrls } from './kernel/assets/AssetUrl';
export {
  cameraLookAtPoint,
  createCameraEntity,
  getActiveCamera,
  getActiveCameraId,
  getCameraByAppId,
  setMainCamera,
} from './kernel/camera/Camera';
export { IS_DEBUG_ENV } from './kernel/config/Config';
export type {
  AppConfig,
  DebugPhysicsWireframeConfig,
  PhysicsWireframeColors,
} from './kernel/config/Config';
export {
  clearStoredDeviceCapabilityReport,
  evaluateDeviceCapabilities,
  runDeviceCapabilityCheckAsync,
} from './kernel/deviceCapabilities/DeviceCapabilities';
export type { DeviceCapabilityCheckOpts } from './kernel/deviceCapabilities/DeviceCapabilities';
export {
  getDeviceCapabilityReport,
  onDeviceCapabilityReport,
} from './kernel/deviceCapabilities/DeviceCapabilityReports';
export type { DeviceCapabilityListener } from './kernel/deviceCapabilities/DeviceCapabilityReports';
export type {
  DeviceBenchmarkMeasurements,
  DeviceCapabilitiesConfig,
  DeviceCapabilityCheck,
  DeviceCapabilityCheckPhase,
  DeviceCapabilityChecks,
  DeviceCapabilityMeasurements,
  DeviceCapabilityRecommendations,
  DeviceCapabilityReport,
  DeviceCapabilityTargets,
  DeviceCapabilityVerdict,
  DeviceCheckResult,
  DeviceGpuBenchmark,
  DeviceGpuMeasurements,
  DeviceGpuMemorySource,
  DeviceLevelBands,
  DeviceLevelCategory,
  DeviceLevels,
  DeviceLevelSource,
  DeviceLevelThresholds,
  DeviceObservation,
  DeviceObservationLimit,
  DeviceObserveConfig,
  DeviceReferenceFrame,
  ResolvedDeviceCapabilityTargets,
} from './kernel/deviceCapabilities/DeviceCapabilitiesTypes';
export { ECSWorld, getECSWorld, getEntityIdByAppId } from './kernel/ecs/ECS';
export type {
  ComponentHook,
  ECSSystem,
  ECSWorldOptions,
  TransformResetListener,
  WorldPlugin,
} from './kernel/ecs/ECS';
export type { ECSStorageMode, IComponentStorage } from './kernel/ecs/ECSComponentStorage';
export { ComponentType, Transform } from './kernel/ecs/ECSCoreComponents';
export type {
  ComponentData,
  ComponentDataMap,
  CoreComponentData,
  ECSPosition,
  ECSRotation,
  ECSTransformProp,
  LifetimeData,
} from './kernel/ecs/ECSCoreComponents';
export type { EntityDebugData, ManagedByData } from './kernel/ecs/ECSRegistry';
export { APP_RENDER_SYNC_ORDER, ECSSystemStage } from './kernel/loop/SystemStages';
export type {
  EngineFeature,
  FeatureContext,
  FeatureDebugHook,
  FeatureUnmountHook,
} from './kernel/init/Features';
export {
  createGeometry,
  decGeometryRef,
  deleteGeometry,
  getGeometry,
  getGeometryRegistry,
  incGeometryRef,
  saveBufferGeometry,
} from './kernel/assets/Geometry';
export type {
  GeoBaseProps,
  GeoDebugData,
  GeoProps,
  GeoTypes,
  MergedGeoPart,
  MergedGeoProps,
} from './kernel/assets/Geometry';
export {
  mergeGeometryParts,
  mergeGeometryPartsAsync,
  registerMergedGeometry,
  registerMergedGeometryAsync,
} from './kernel/assets/GeometryMerge';
export type { MergePart, RegisterMergedGeometryOptions } from './kernel/assets/GeometryMerge';
export type {
  MergedGeometry,
  MergeGeometryOptions,
  MergePartRange,
} from './kernel/assets/GeometryMergeCore';
export {
  addToGroupEntity,
  createGroupEntity,
  getGroupByAppId,
  removeFromGroupEntity,
} from './kernel/scene/Group';
export type { GroupProps } from './kernel/scene/Group';
export { configureDraco, disposeDracoLoader } from './kernel/assets/import/DracoDecoder';
export type { DracoConfig } from './kernel/assets/import/DracoDecoder';
export type {
  TransferableAttribute,
  TransferableGeometry,
} from './kernel/assets/import/GeometryTransfer';
export { importAssetAsync, releaseImportedAsset } from './kernel/assets/import/ImportRegistry';
export type {
  ImportAssetParams,
  ImportedAssetManifest,
  ImportedGeometryInfo,
  ImportedInstances,
  ImportedPointCloudInfo,
  ImportPhysicsParams,
  ParsedCustomProps,
  QuatLike,
  SpawnImportedParams,
  SpawnImportedResult,
  Vector3Like,
} from './kernel/assets/import/ImportTypes';
export { disposeKTX2Loader } from './kernel/assets/import/KTX2';
export { spawnImportedAsset } from './kernel/assets/import/SpawnImported';
export { playActionRecording, recordActions } from './kernel/input/ActionRecording';
export type {
  ActionPlayback,
  ActionPlaybackOpts,
  ActionRecorder,
} from './kernel/input/ActionRecording';
export type {
  ActionBinding,
  ActionBindingOf,
  ActionBindings,
  ActionContext,
  ActionDef,
  ActionDefs,
  ActionEventFn,
  ActionFrame,
  ActionFrameState,
  ActionKeys,
  ActionMap,
  ActionMapById,
  ActionMapId,
  ActionMapOpts,
  ActionRecording,
  ActionState,
  ActionType,
  GamepadAxisActionBinding,
  GamepadButtonActionBinding,
  GamepadStickActionBinding,
  InputMapDefs,
  KeyActionBinding,
  KeyActionBindingBase,
  KeyAxisActionBinding,
  KeyCompositeActionBinding,
  MouseButtonActionBinding,
  MouseDeltaActionBinding,
  TouchDragActionBinding,
  TouchTapActionBinding,
} from './kernel/input/ActionTypes';
export {
  createActionMap,
  getActionMap,
  getActionMaps,
  isActionContextEnabled,
  setActionContextEnabled,
} from './kernel/input/Actions';
export { getInputHelp, getInputMapDef } from './kernel/input/InputMapData';
export { applyBindingOverrides, getBindingOverrides } from './kernel/input/BindingOverrides';
export type { BindingOverrides } from './kernel/input/BindingOverrides';
export type {
  InputHelp,
  InputHelpAction,
  InputHelpMap,
  InputMapDefById,
  InputMapDefOf,
} from './kernel/input/InputMapData';
export { resolveBrowserBehavior } from './kernel/input/BrowserBehaviorConfig';
export type {
  BrowserBehaviorMode,
  BrowserBehaviorSetting,
  DefaultBrowserBehaviorConfig,
} from './kernel/input/BrowserBehaviorConfig';
export {
  BROWSER_BEHAVIORS,
  getBrowserBehaviorBlockable,
  getBrowserBehaviorChords,
  isBrowserBehaviorOnPlatform,
  isMetaModPlatform,
} from './kernel/input/BrowserBehaviors';
export type {
  BrowserBehavior,
  BrowserBehaviorBlockable,
  BrowserBehaviorHow,
  BrowserBehaviorId,
  BrowserBlockableException,
  BrowserChord,
  BrowserFamily,
  BrowserPlatform,
} from './kernel/input/BrowserBehaviors';
export {
  getBrowserFamily,
  getBrowserPlatform,
  getPreventedBrowserBehaviors,
  isBrowserKeyboardLockOn,
  loadBrowserBehaviorNotesAsync,
  setPreventedBrowserBehaviors,
} from './kernel/input/BrowserBehavior';
export {
  isFullscreen,
  isFullscreenAvailable,
  onFullscreenChange,
  setFullscreenAsync,
  toggleFullscreenAsync,
} from './kernel/render/Fullscreen';
export {
  GAMEPAD_BUTTON_NAMES,
  getConnectedGamepads,
  onGamepadConnected,
  onGamepadDisconnected,
} from './kernel/input/GamepadInput';
export type {
  GamepadAxisName,
  GamepadButtonName,
  GamepadInfo,
  GamepadStickName,
} from './kernel/input/GamepadInput';
export { getGamepadFamily } from './kernel/input/GamepadFamily';
export type { GamepadFamily } from './kernel/input/GamepadFamily';
export { getLastInputDevice, onLastInputDeviceChange } from './kernel/input/InputDevice';
export type { InputDeviceKind, LastInputDevice } from './kernel/input/InputDevice';
export type { PickOpts } from './kernel/input/InputPicking';
export type {
  BindingMeta,
  EnabledInDebugCam,
  InputGroupDef,
  Modifiers,
  TargetList,
} from './kernel/input/InputSharedTypes';
export {
  createKeyBinding,
  deleteKeyBinding,
  getKeyChordLabel,
  setKeyBindingEnabled,
} from './kernel/input/KeyboardInput';
export type {
  KeyBinding,
  KeyBindingBase,
  KeyBindingType,
  KeyChord,
  KeyHeldBinding,
  KeyUpDownBinding,
} from './kernel/input/KeyboardInput';
export {
  createMouseBinding,
  deleteMouseBinding,
  setMouseBindingEnabled,
} from './kernel/input/MouseInput';
export type {
  MouseBinding,
  MouseBindingBase,
  MouseBindingType,
  MouseButton,
  MouseClickBinding,
  MouseDblClickBinding,
  MouseHoverBinding,
  MouseWheelBinding,
} from './kernel/input/MouseInput';
export {
  createTouchBinding,
  deleteTouchBinding,
  setTouchBindingEnabled,
} from './kernel/input/TouchInput';
export type {
  TouchBinding,
  TouchBindingBase,
  TouchBindingType,
  TouchDragBinding,
  TouchPinchBinding,
  TouchTapBinding,
} from './kernel/input/TouchInput';
export {
  createLightEntity,
  getLightByAppId,
  getLightTargetId,
  setLightEnabled,
} from './kernel/light/Light';
export type { LightProps } from './kernel/light/Light';
export {
  getAppDelta,
  getDelta,
  getElapsedTime,
  transformAppSpeedValue,
  transformMainSpeedValue,
} from './kernel/loop/MainLoop';
export type { FixedStepDriver, LoopState } from './kernel/loop/MainLoop';
export {
  createMaterial,
  decMaterialRef,
  deleteMaterial,
  getMaterial,
  getMaterialVariant,
  incMaterialRef,
  saveMaterial,
} from './kernel/assets/Material';
export type {
  AllowTextureStrings,
  Materials,
  MaterialVariantOverrides,
  MatProps,
  TextureMapKeys,
  TslMaterialProps,
} from './kernel/assets/Material';
export { loadTslMaterialFileAsync, registerTslMaterial } from './kernel/assets/MaterialTsl';
export { registerMaterialInputResolver } from './kernel/assets/MaterialInputResolvers';
export { ensureMaterialDependencies } from './kernel/assets/MaterialDependencies';
export { registerMaterialLayer } from './kernel/assets/MaterialLayers';
export type {
  MaterialLayer,
  MaterialLayerContext,
  MaterialLayerProps,
} from './kernel/assets/MaterialLayers';
export type {
  MaterialInputContext,
  MaterialInputResolver,
  ResolvedInput,
  ResolvedInputNode,
} from './kernel/assets/MaterialInputResolvers';
export type {
  AtlasCellInputRef,
  MaterialInputDependency,
  TextureArrayInputRef,
  TextureInputRef,
} from './kernel/assets/MaterialInputRefs';
export type {
  TslInputs,
  TslMaterialFns,
  TslSetupFn,
  TslSocketFn,
} from './kernel/assets/MaterialTsl';
export {
  createMeshEntity,
  getMeshByAppId,
  removeMeshLod,
  setMeshLod,
  setMeshMaterial,
} from './kernel/mesh/Mesh';
export type { MeshProps } from './kernel/mesh/Mesh';
export type {
  AfterRenderHook,
  RenderPipelineCompiler,
  RenderPipelineProvider,
} from './kernel/render/RenderHooks';
export {
  createRenderer,
  deleteRenderer,
  getRenderer,
  isWebGPURenderer,
} from './kernel/render/Renderer';
export type {
  CreateRendererOptions,
  RendererCanvasOptions,
  RendererOptions,
} from './kernel/render/Renderer';
export { getCanvasSize } from './kernel/render/CanvasSize';
export type { CanvasSize } from './kernel/render/CanvasSize';
export {
  createSceneAppLooper,
  createSceneMainLooper,
  deleteSceneAppLooper,
  deleteSceneMainLooper,
  getCurrentSceneId,
  getGeneratedAppData,
  getGeneratedSceneData,
  getRootScene,
  getScene,
  registerOnAllSceneEnters,
  registerOnAllSceneExits,
  registerOnSceneEnter,
  registerOnSceneExit,
} from './kernel/scene/Scene';
export type { Looper, SceneData } from './kernel/scene/Scene';
export {
  emitEvent,
  getEventChannel,
  hasEventListeners,
  onEvent,
} from './kernel/events/EventChannel';
export type {
  EngineEventListener,
  EngineEventMap,
  EventChannel,
  EventChannelName,
  EventDomain,
  EventListenerOptions,
  EventOf,
} from './kernel/events/EventTypes';
export { createSceneLoader, getLoaderStatusUpdater, loadScene } from './kernel/scene/SceneLoader';
export type {
  LoadSceneProps,
  SceneLoadBakeStatus,
  SceneLoader,
  ScenePrimitiveAssets,
  UpdateLoaderStatusFn,
} from './kernel/scene/SceneLoader';
export type { SceneHooks } from './kernel/scene/SceneHooks';
export { snapshotToBlobAsync, takeSnapshotAsync } from './kernel/render/Snapshot';
export type { Snapshot, SnapshotBlobOpts, SnapshotOpts } from './kernel/render/Snapshot';
export { bakeTexture, exportBakedTexture, getTextureBakeStats } from './kernel/render/TextureBaker';
export type {
  BakeBuildContext,
  BakedTexture,
  BakedTextureExport,
  BakeMesh,
  BakeOutput,
  BakeTextureOpts,
  ExportBakedTextureOpts,
  TextureBakeStats,
} from './kernel/render/TextureBaker';
export { getBakedTextureMemoryBytes } from './kernel/render/TextureBakeMemory';
export type { BakedTextureMemoryOpts, BakeOutputType } from './kernel/render/TextureBakeMemory';
export type { RayDebugOpts } from './kernel/render/RayDebugTypes';
export {
  deleteTexture,
  getAllTextures,
  getTexture,
  loadTextureAsync,
  saveTexture,
} from './kernel/assets/Texture';
export type { TexOpts, TextureProps } from './kernel/assets/Texture';
export {
  buildTextureArray,
  getArrayLayerIndex,
  getTextureArray,
  getTextureArrayInfo,
  sampleArrayLayer,
  setTextureArrayLayer,
} from './kernel/assets/TextureArray';
export type {
  BuildTextureArrayProps,
  TextureArray,
  TextureArrayInfo,
  TextureArrayMember,
} from './kernel/assets/TextureArray';
export {
  getAtlasCell,
  getTextureAtlasInfo,
  remapUVsToAtlasCell,
  sampleAtlasCell,
} from './kernel/assets/TextureAtlas';
export type {
  AtlasCellRect,
  RemapUVsToAtlasCellOpts,
  SampleAtlasCellOpts,
  TextureAtlasInfo,
} from './kernel/assets/TextureAtlas';
export type { AssetsWorkerTarget } from './kernel/assets/AssetsAPITypes';
export {
  addViewChangeListener,
  addViewFrameListener,
  isRuntimeViewActive,
  registerView,
  setActiveView,
  unregisterView,
} from './kernel/render/Views';
export type {
  ViewCameraRig,
  ViewChangeListener,
  ViewDef,
  ViewFrameListener,
  ViewFrameListenerPhase,
} from './kernel/render/Views';
export { InitEngine } from './kernel/init/InitEngine';
export type { InitEngineOptions } from './kernel/init/InitEngine';
export { mountAekasha } from './kernel/init/Mount';
export type { AekashaMount, MountAekashaOptions } from './kernel/init/Mount';
export { existsOrThrow } from './utils/Assert';
export { deepMerge } from './utils/DeepMerge';
export {
  addComponent,
  createEntity,
  deleteEntity,
  getComponent,
  getPosition,
  getRotation,
  getScale,
  getStorage,
  getTransform,
  hasComponent,
  removeComponent,
  setTransform,
  teleport,
} from './kernel/ecs/ECSHelpers';
export type { CreateEntityOpts } from './kernel/ecs/ECSHelpers';
export { initECSStressTest } from './kernel/ecs/ECSStressTest';
export type { TypedArrayTransformStore } from './kernel/ecs/TypedArrayTransformStore';
export { getQuatFromAngle, smoothDampVec3 } from './kernel/render/ThreeMath';
export { compareQualityLevels, minQualityLevel, QUALITY_LEVELS } from './utils/QualityLevel';
export type { QualityLevel } from './utils/QualityLevel';
export { toUniqueJsIdentifier } from './utils/JsIdentifier';
export { getLogger, lerror, llog, lwarn } from './utils/Logger';
export { getRandomSeed, getRandomStream, setRandomSeed } from './utils/RandomStreams';
export { createSeededRandom } from './utils/SeededRandom';
export { textureMapKeys } from './utils/Constants';
