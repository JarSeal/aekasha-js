import { describe, expect, it } from 'vitest';
import { getMaterialSwatch } from './_dbg__MaterialSwatch';

const sets: Record<string, string> = { sand01: '#c2b280' };
const getSetColor = (id: string) => sets[id];

describe('getMaterialSwatch', () => {
  it('takes params.color first, in any form three reads', () => {
    expect(getMaterialSwatch({ params: { color: '#C9A66B' } }, getSetColor)).toBe('#c9a66b');
    expect(getMaterialSwatch({ params: { color: 0xff0000 } }, getSetColor)).toBe('#ff0000');
    expect(getMaterialSwatch({ params: { roughness: 1 } }, getSetColor)).toBeNull();
  });

  it('else the first # input, the setup inputs before the sockets', () => {
    const asset = {
      inputs: { tint: '#00ff00' },
      nodes: { colorNode: { color: '#0000ff' } },
    };
    expect(getMaterialSwatch(asset, getSetColor)).toBe('#00ff00');
    expect(getMaterialSwatch({ nodes: asset.nodes }, getSetColor)).toBe('#0000ff');
  });

  it('else the average colour of the first texture set an input names', () => {
    const asset = { inputs: { macro: { texture: 'x' }, surface: { textureSet: 'sand01' } } };
    expect(getMaterialSwatch(asset, getSetColor)).toBe('#c2b280');
    expect(
      getMaterialSwatch({ inputs: { surface: { textureSet: 'unmeasured' } } }, getSetColor)
    ).toBeNull();
  });
});
