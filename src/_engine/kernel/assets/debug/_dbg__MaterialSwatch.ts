// p843 D7: a material's swatch from its JSON, for the id pickers and the material editor's cards:
// its colour, else the average colour of a texture set it samples.
import * as THREE from 'three/webgpu';
import { getGeneratedAppData } from '../../scene/Scene';

/** What a swatch reads of a material asset */
export type MaterialSwatchAsset = {
  params?: unknown;
  inputs?: unknown;
  nodes?: unknown;
};

type SetData = { id?: string; averageColor?: string };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** A texture set's measured average colour (`#rrggbb`): the dev data's sets, else a scene's */
export const getTextureSetAverageColor = (id: string): string | undefined => {
  const data = getGeneratedAppData() as unknown as {
    textureSets?: Record<string, SetData>;
    scenes?: Record<string, { textureSets?: SetData[] }>;
  };
  const listed = data.textureSets?.[id];
  if (listed) return listed.averageColor;
  for (const scene of Object.values(data.scenes ?? {})) {
    const set = scene.textureSets?.find((entry) => entry.id === id);
    if (set) return set.averageColor;
  }
  return undefined;
};

/** A TSL material's input values: its `setup` inputs first, then each socket's */
const getInputValues = (asset: MaterialSwatchAsset) => [
  ...(isRecord(asset.inputs) ? Object.values(asset.inputs) : []),
  ...(isRecord(asset.nodes)
    ? Object.values(asset.nodes).flatMap((socket) =>
        isRecord(socket) ? Object.values(socket) : []
      )
    : []),
];

const toCssColor = (value: unknown) => {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  try {
    return `#${new THREE.Color(value).getHexString()}`;
  } catch {
    return null;
  }
};

/**
 * A CSS colour for a material: `params.color`, else its first `#` input, else the average colour
 * of the first texture set an input names (`{ textureSet }`); null without one.
 */
export const getMaterialSwatch = (
  asset: MaterialSwatchAsset,
  getSetColor: (id: string) => string | undefined = getTextureSetAverageColor
) => {
  const color = isRecord(asset.params) ? asset.params.color : undefined;
  if (color !== undefined) return toCssColor(color);
  const values = getInputValues(asset);
  const hex = values.find((value) => typeof value === 'string' && value.startsWith('#'));
  if (hex !== undefined) return toCssColor(hex);
  for (const value of values) {
    if (isRecord(value) && typeof value.textureSet === 'string') {
      const average = getSetColor(value.textureSet);
      if (average) return toCssColor(average);
    }
  }
  return null;
};
