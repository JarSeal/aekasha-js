import { lwarn } from '../../../utils/Logger';
import * as builtIn from './BuiltInIcons';
import '../../styles/kit.scss';

// p607 D12
/**
 * The icon registry: `getSvgIcon` renders only a registered icon, so a build holds the
 * SVGs that something registers and no others. The debug tools register every built-in in
 * InitEngine (debug env and prod test mode); a production build registers none unless the app does.
 */

/** The name of an engine built-in icon (each is exported as `<name>Icon`, `gear` → `gearIcon`). */
export type BuiltInIconName =
  | 'aekasha'
  | 'alert'
  | 'arrowClockwise'
  | 'arrowCounterClockwise'
  | 'assets'
  | 'aspectRatio'
  | 'bone'
  | 'broadcast'
  | 'camera'
  | 'cameraVideo'
  | 'cameraReels'
  | 'circleCheckCutout'
  | 'cloudSun'
  | 'cpu'
  | 'databaseX'
  | 'droplet'
  | 'easel'
  | 'ecs'
  | 'edit'
  | 'eraser'
  | 'external'
  | 'fileAsterix'
  | 'fileCode'
  | 'fog'
  | 'fullscreen'
  | 'fullscreenExit'
  | 'gear'
  | 'geometry'
  | 'gpuCard'
  | 'heartArrow'
  | 'infinity'
  | 'info'
  | 'lightBulb'
  | 'lamp'
  | 'lock'
  | 'lod'
  | 'material'
  | 'memory'
  | 'merge'
  | 'objectsCubes'
  | 'pause'
  | 'personArmsUp'
  | 'personRunning'
  | 'pin'
  | 'playFill'
  | 'plus'
  | 'postFx'
  | 'profiler'
  | 'redo'
  | 'rocket'
  | 'rocketTakeoff'
  | 'runtime'
  | 'spatialGrid'
  | 'speedometer'
  | 'stop'
  | 'streaming'
  | 'text'
  | 'texture'
  | 'thrash'
  | 'tools'
  | 'undo'
  | 'warning'
  | 'x'
  | 'xBold';

/** The built-ins by name (read only by registerBuiltInIcons: a build without it drops them) */
const BUILT_IN_ICONS = {
  aekasha: builtIn.aekashaIcon,
  alert: builtIn.alertIcon,
  arrowClockwise: builtIn.arrowClockwiseIcon,
  arrowCounterClockwise: builtIn.arrowCounterClockwiseIcon,
  assets: builtIn.assetsIcon,
  aspectRatio: builtIn.aspectRatioIcon,
  bone: builtIn.boneIcon,
  broadcast: builtIn.broadcastIcon,
  camera: builtIn.cameraIcon,
  cameraVideo: builtIn.cameraVideoIcon,
  cameraReels: builtIn.cameraReelsIcon,
  circleCheckCutout: builtIn.circleCheckCutoutIcon,
  cloudSun: builtIn.cloudSunIcon,
  cpu: builtIn.cpuIcon,
  databaseX: builtIn.databaseXIcon,
  droplet: builtIn.dropletIcon,
  easel: builtIn.easelIcon,
  ecs: builtIn.ecsIcon,
  edit: builtIn.editIcon,
  eraser: builtIn.eraserIcon,
  external: builtIn.externalIcon,
  fileAsterix: builtIn.fileAsterixIcon,
  fileCode: builtIn.fileCodeIcon,
  fog: builtIn.fogIcon,
  fullscreen: builtIn.fullscreenIcon,
  fullscreenExit: builtIn.fullscreenExitIcon,
  gear: builtIn.gearIcon,
  geometry: builtIn.geometryIcon,
  gpuCard: builtIn.gpuCardIcon,
  heartArrow: builtIn.heartArrowIcon,
  infinity: builtIn.infinityIcon,
  info: builtIn.infoIcon,
  lightBulb: builtIn.lightBulbIcon,
  lamp: builtIn.lampIcon,
  lock: builtIn.lockIcon,
  lod: builtIn.lodIcon,
  material: builtIn.materialIcon,
  memory: builtIn.memoryIcon,
  merge: builtIn.mergeIcon,
  objectsCubes: builtIn.objectsCubesIcon,
  pause: builtIn.pauseIcon,
  personArmsUp: builtIn.personArmsUpIcon,
  personRunning: builtIn.personRunningIcon,
  pin: builtIn.pinIcon,
  playFill: builtIn.playFillIcon,
  plus: builtIn.plusIcon,
  postFx: builtIn.postFxIcon,
  profiler: builtIn.profilerIcon,
  redo: builtIn.redoIcon,
  rocket: builtIn.rocketIcon,
  rocketTakeoff: builtIn.rocketTakeoffIcon,
  runtime: builtIn.runtimeIcon,
  spatialGrid: builtIn.spatialGridIcon,
  speedometer: builtIn.speedometerIcon,
  stop: builtIn.stopIcon,
  streaming: builtIn.streamingIcon,
  text: builtIn.textIcon,
  texture: builtIn.textureIcon,
  thrash: builtIn.thrashIcon,
  tools: builtIn.toolsIcon,
  undo: builtIn.undoIcon,
  warning: builtIn.warningIcon,
  x: builtIn.xIcon,
  xBold: builtIn.xBoldIcon,
} satisfies Record<BuiltInIconName, string>;

/**
 * A registered icon's name: a built-in's ({@link BuiltInIconName}, autocompleted) or any name an
 * app registers with {@link registerIcon}.
 */
export type SvgIconKey = BuiltInIconName | (string & {});

const icons = new Map<string, string>();
/** The unregistered names getSvgIcon has warned about, once each */
const warnedNames = new Set<string>();

/**
 * Registers an icon under a name for {@link getSvgIcon} (and every `icon` option that takes an
 * {@link SvgIconKey}, eg. a draggable window's). A name registered again gets the new SVG, so an
 * app can restyle a built-in. The SVG should take the text colour (`fill="currentColor"`).
 * @param svg the SVG markup
 * @example
 * ```ts
 * import { gearIcon, registerIcon } from 'aekasha/ui';
 * import shieldSvg from './icons/shield.svg?raw';
 *
 * registerIcon('gear', gearIcon); // a built-in the app's UI uses
 * registerIcon('shield', shieldSvg); // the app's own
 * ```
 */
export const registerIcon = (name: SvgIconKey, svg: string) => {
  icons.set(name, svg);
};

/**
 * Registers every built-in icon under its {@link BuiltInIconName} (about 10 kB gzip of SVG). The
 * engine does it for the debug tools; an app that wants only some registers those with
 * {@link registerIcon}.
 */
export const registerBuiltInIcons = () => {
  for (const name in BUILT_IN_ICONS) {
    registerIcon(name, BUILT_IN_ICONS[name as BuiltInIconName]);
  }
};

// p803 D5
/**
 * An icon's size from the type scale: `--aek-icon-size-sm`, `-md` or `-lg` (12, 16 and
 * 20 px at the defaults, smaller in the compact density). Without one an icon is `1em`: it follows
 * its text.
 */
export type SvgIconSize = 'sm' | 'md' | 'lg';

/**
 * A registered icon as HTML: `<span class="aekIcon">` around the SVG, `1em` square so it follows its text, or at a `size` from the type scale (`data-size`). An
 * unregistered name renders `??` and warns once.
 * - Parts: `.aekIcon` (`data-size`) and its SVG, which takes the text colour when it's drawn with
 *   `currentColor` (the built-ins are).
 * - Custom properties: `--aek-icon-size-sm`, `-md`, `-lg`.
 * @param size `'sm'`, `'md'` or `'lg'` (default: `1em`)
 * @example
 * ```ts
 * import { CMP, getSvgIcon } from 'aekasha/ui';
 *
 * const button = CMP({ tag: 'button', html: `${getSvgIcon('shield')} Defend` });
 * const badge = CMP({ html: getSvgIcon('shield', 'lg') });
 * ```
 */
export const getSvgIcon = (name: SvgIconKey, size?: SvgIconSize) => {
  let icon = icons.get(name);
  if (icon === undefined) {
    if (!warnedNames.has(name)) {
      warnedNames.add(name);
      lwarn(`No icon "${name}" is registered (registerIcon, or registerBuiltInIcons).`);
    }
    icon = '??';
  }
  if (!size) return `<span class="aekIcon">${icon}</span>`;
  return `<span class="aekIcon" data-size="${size}">${icon}</span>`;
};
