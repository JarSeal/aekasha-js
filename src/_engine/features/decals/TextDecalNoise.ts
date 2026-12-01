// The text decals' wear noise (p397 D4): two octaves of value noise over a 2D integer PCG hash
// (pcg2d, Jarzynski and Olano 2020), the toolkit's noise library's hash (`aekasha/toolkit/terrain`,
// which the engine can't import) kept to what the wear needs. Integer maths only, so it's exact
// and the same on WebGPU and WebGL2 (SwiftShader too), unlike a sine hash.
import { float, floor, fract, Fn, int, mix, uint, vec2 } from 'three/tsl';
import type { Node } from 'three/webgpu';

const PCG_MUL = 1664525;
const PCG_INC = 1013904223;
/** The golden ratio's odd 32-bit constant: spreads the seed over every bit */
const SEED_MUL = 0x9e3779b9;
/** A float in [0, 1) from a hash's top 24 bits: exact, never 1 */
const TO_UNIT = 1 / 2 ** 24;
/** The second octave's frequency and offset, off the first's lattice */
const LACUNARITY = 2.03;
const OCTAVE_OFFSET = 17.31;
/** The octaves' weights: the noise stays in 0..1 */
const WEIGHTS = [0.65, 0.35] as const;

type FloatNode = Node<'float'>;
type Vec2Node = Node<'vec2'>;

/** A lattice cell's hash in [0, 1): pcg2d's x of the cell (through int, so a negative one keeps
 * its bits), the seed mixed into x (y's last round, which x doesn't read, left out) */
const hashCell = (cell: Vec2Node, seed: Node<'uint'>): FloatNode => {
  const x = int(cell.x)
    .toUint()
    .bitXor(seed.mul(uint(SEED_MUL)))
    .mul(uint(PCG_MUL))
    .add(uint(PCG_INC))
    .toVar();
  const y = int(cell.y).toUint().mul(uint(PCG_MUL)).add(uint(PCG_INC)).toVar();
  x.addAssign(y.mul(uint(PCG_MUL)));
  y.addAssign(x.mul(uint(PCG_MUL)));
  x.assign(x.bitXor(x.shiftRight(uint(16))));
  y.assign(y.bitXor(y.shiftRight(uint(16))));
  x.addAssign(y.mul(uint(PCG_MUL)));
  x.assign(x.bitXor(x.shiftRight(uint(16))));
  return float(x.shiftRight(uint(8))).mul(TO_UNIT) as unknown as FloatNode;
};

/** One octave: the four corners' hashes, blended by the quintic fade (no creases at the edges) */
const valueNoise = (p: Vec2Node, seed: Node<'uint'>): FloatNode => {
  const cell = floor(p) as unknown as Vec2Node;
  const f = fract(p) as unknown as Vec2Node;
  const u = f
    .mul(f)
    .mul(f)
    .mul(f.mul(f.mul(6).sub(15)).add(10)) as unknown as Vec2Node;
  const corner = (x: number, y: number) => hashCell(cell.add(vec2(x, y)) as Vec2Node, seed);
  return mix(
    mix(corner(0, 0), corner(1, 0), u.x),
    mix(corner(0, 1), corner(1, 1), u.x),
    u.y
  ) as unknown as FloatNode;
};

/**
 * The wear's noise at `p` (in cells), 0..1: two octaves of value noise, the seed an integer.
 * @internal
 */
export const textDecalNoise = Fn(
  ([p, seed]: [Vec2Node, Node<'uint'>]) =>
    valueNoise(p, seed)
      .mul(WEIGHTS[0])
      .add(valueNoise(p.mul(LACUNARITY).add(OCTAVE_OFFSET) as Vec2Node, seed).mul(WEIGHTS[1])),
  {
    name: 'aekTextDecalNoise',
    type: 'float',
    inputs: [
      { name: 'p', type: 'vec2' },
      { name: 'seed', type: 'uint' },
    ],
  }
) as unknown as (p: Vec2Node, seed: Node<'uint'>) => FloatNode;
