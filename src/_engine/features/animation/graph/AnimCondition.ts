// A Transition table row's condition (p384 G9): a string over the graph's values (`speed > 0.2 &&
// !isCrouching`, `locomotionState == 'JUMP'`), parsed once into a tree (kept for p387's editor)
// and compiled into a postfix program over the value slots, which `evaluateCondition` runs each
// frame on a preallocated stack: no closure, no allocation. Import-free.

/**
 * A parsed condition. `at` is the column (1-based) its token starts at, for the compile's errors.
 * @internal
 */
export type AnimConditionNode =
  | { type: 'NUMBER'; value: number; at: number }
  | { type: 'BOOL'; value: boolean; at: number }
  | { type: 'NAME'; name: string; at: number }
  | { type: 'STRING'; value: string; at: number }
  | { type: 'UNARY'; op: '!' | '-'; operand: AnimConditionNode; at: number }
  | {
      type: 'BINARY';
      op: AnimConditionBinaryOp;
      left: AnimConditionNode;
      right: AnimConditionNode;
      at: number;
    };

/**
 * A binary operator of a condition.
 * @internal
 */
export type AnimConditionBinaryOp =
  | '||'
  | '&&'
  | '=='
  | '!='
  | '<'
  | '<='
  | '>'
  | '>='
  | '+'
  | '-'
  | '*'
  | '/';

/**
 * A compiled condition: `ops` in pairs (an opcode, its argument: a constant's index or a value
 * slot), run on a stack of `stackSize`.
 * @internal
 */
export type AnimConditionProgram = {
  /** The source, for the debug views and errors. */
  readonly source: string;
  readonly ops: Int32Array;
  readonly constants: Float64Array;
  readonly stackSize: number;
};

/**
 * A condition's error: its message names the column.
 * @internal
 */
export class AnimConditionError extends Error {}

/**
 * What a name in a condition is: its value slot, and an enum Fact's names.
 * @internal
 */
export type AnimConditionName = { slot: number; enumNames?: readonly string[] };

const OP = {
  CONST: 0,
  SLOT: 1,
  NOT: 2,
  NEG: 3,
  OR: 4,
  AND: 5,
  EQ: 6,
  NE: 7,
  LT: 8,
  LE: 9,
  GT: 10,
  GE: 11,
  ADD: 12,
  SUB: 13,
  MUL: 14,
  DIV: 15,
} as const;

const BINARY_OPS: Record<AnimConditionBinaryOp, number> = {
  '||': OP.OR,
  '&&': OP.AND,
  '==': OP.EQ,
  '!=': OP.NE,
  '<': OP.LT,
  '<=': OP.LE,
  '>': OP.GT,
  '>=': OP.GE,
  '+': OP.ADD,
  '-': OP.SUB,
  '*': OP.MUL,
  '/': OP.DIV,
};

/** Each binary operator's precedence, higher binding tighter */
const PRECEDENCE: Record<AnimConditionBinaryOp, number> = {
  '||': 1,
  '&&': 2,
  '==': 3,
  '!=': 3,
  '<': 4,
  '<=': 4,
  '>': 4,
  '>=': 4,
  '+': 5,
  '-': 5,
  '*': 6,
  '/': 6,
};

type Token =
  | { kind: 'NUMBER'; value: number; at: number }
  | { kind: 'NAME'; name: string; at: number }
  | { kind: 'STRING'; value: string; at: number }
  | { kind: 'OP'; op: string; at: number }
  | { kind: 'END'; at: number };

const SYMBOLS = ['||', '&&', '==', '!=', '<=', '>=', '<', '>', '+', '-', '*', '/', '!', '(', ')'];

const fail = (source: string, at: number, message: string): never => {
  throw new AnimConditionError(`'${source}' at ${at}: ${message}`);
};

const tokenize = (source: string): Token[] => {
  const tokens: Token[] = [];
  let i = 0;
  while (i < source.length) {
    const c = source[i];
    if (c === ' ' || c === '\t' || c === '\n' || c === '\r') {
      i++;
      continue;
    }
    const at = i + 1;
    const number = /^(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?/.exec(source.slice(i));
    if (number) {
      tokens.push({ kind: 'NUMBER', value: Number(number[0]), at });
      i += number[0].length;
      continue;
    }
    const name = /^[A-Za-z_][A-Za-z0-9_]*/.exec(source.slice(i));
    if (name) {
      tokens.push({ kind: 'NAME', name: name[0], at });
      i += name[0].length;
      continue;
    }
    if (c === "'" || c === '"') {
      const end = source.indexOf(c, i + 1);
      if (end < 0) fail(source, at, 'a string without its closing quote');
      tokens.push({ kind: 'STRING', value: source.slice(i + 1, end), at });
      i = end + 1;
      continue;
    }
    const symbol = SYMBOLS.find((s) => source.startsWith(s, i));
    if (!symbol) fail(source, at, `unexpected '${c}'`);
    tokens.push({ kind: 'OP', op: symbol!, at });
    i += symbol!.length;
  }
  tokens.push({ kind: 'END', at: source.length + 1 });
  return tokens;
};

const describeToken = (token: Token) =>
  token.kind === 'END'
    ? 'the end'
    : `'${token.kind === 'NUMBER' ? token.value : token.kind === 'NAME' ? token.name : token.kind === 'STRING' ? token.value : token.op}'`;

/**
 * Parses a condition into its tree.
 * @internal
 * @throws AnimConditionError naming the column
 */
export const parseAnimCondition = (source: string): AnimConditionNode => {
  const tokens = tokenize(source);
  let index = 0;
  const peek = () => tokens[index];

  const parsePrimary = (): AnimConditionNode => {
    const token = tokens[index++];
    if (token.kind === 'NUMBER') return { type: 'NUMBER', value: token.value, at: token.at };
    if (token.kind === 'STRING') return { type: 'STRING', value: token.value, at: token.at };
    if (token.kind === 'NAME') {
      if (token.name === 'true' || token.name === 'false') {
        return { type: 'BOOL', value: token.name === 'true', at: token.at };
      }
      return { type: 'NAME', name: token.name, at: token.at };
    }
    if (token.kind === 'OP' && (token.op === '!' || token.op === '-')) {
      return { type: 'UNARY', op: token.op, operand: parsePrimary(), at: token.at };
    }
    if (token.kind === 'OP' && token.op === '(') {
      const inner = parseBinary(0);
      const close = tokens[index++];
      if (close.kind !== 'OP' || close.op !== ')') {
        fail(source, close.at, `expected ')', found ${describeToken(close)}`);
      }
      return inner;
    }
    return fail(source, token.at, `unexpected ${describeToken(token)}`);
  };

  // Precedence climbing: left-associative operators above `minPrecedence`
  const parseBinary = (minPrecedence: number): AnimConditionNode => {
    let left = parsePrimary();
    for (;;) {
      const token = peek();
      if (token.kind !== 'OP' || !(token.op in PRECEDENCE)) return left;
      const op = token.op as AnimConditionBinaryOp;
      const precedence = PRECEDENCE[op];
      if (precedence <= minPrecedence) return left;
      index++;
      const right = parseBinary(precedence);
      left = { type: 'BINARY', op, left, right, at: token.at };
    }
  };

  const tree = parseBinary(0);
  const rest = peek();
  if (rest.kind !== 'END') fail(source, rest.at, `unexpected ${describeToken(rest)}`);
  return tree;
};

/**
 * Compiles a parsed condition into a program over the value slots `resolve` gives each name. A
 * quoted name is allowed only beside an enum Fact in `==` or `!=`, and becomes its index.
 * @internal
 * @param resolve a name's slot (and an enum Fact's names), or undefined for an unknown name
 * @throws AnimConditionError naming the column
 */
export const compileAnimCondition = (
  source: string,
  tree: AnimConditionNode,
  resolve: (name: string) => AnimConditionName | undefined
): AnimConditionProgram => {
  const ops: number[] = [];
  const constants: number[] = [];
  let depth = 0;
  let stackSize = 0;
  const push = (op: number, arg: number) => {
    ops.push(op, arg);
    if (op === OP.CONST || op === OP.SLOT) stackSize = Math.max(stackSize, ++depth);
    else if (op !== OP.NOT && op !== OP.NEG) depth--;
  };
  const pushConstant = (value: number) => {
    let index = constants.indexOf(value);
    if (index < 0) index = constants.push(value) - 1;
    push(OP.CONST, index);
  };
  const resolveName = (node: { name: string; at: number }) =>
    resolve(node.name) ?? fail(source, node.at, `no Fact, Var or built-in '${node.name}'`);

  /** An enum name beside an enum Fact (either side), as the Fact's slot and the name's index */
  const compileEnumComparison = (
    name: { name: string; at: number },
    value: { value: string; at: number }
  ) => {
    const resolved = resolveName(name);
    if (!resolved.enumNames) {
      fail(source, value.at, `'${name.name}' isn't an enum Fact: compare it with a number`);
    }
    const index = resolved.enumNames!.indexOf(value.value);
    if (index < 0) {
      fail(
        source,
        value.at,
        `'${value.value}' isn't one of ${name.name}'s names (${resolved.enumNames!.join(', ')})`
      );
    }
    push(OP.SLOT, resolved.slot);
    pushConstant(index);
  };

  const visit = (node: AnimConditionNode): void => {
    switch (node.type) {
      case 'NUMBER':
        pushConstant(node.value);
        return;
      case 'BOOL':
        pushConstant(node.value ? 1 : 0);
        return;
      case 'STRING':
        fail(source, node.at, `a quoted name goes beside an enum Fact in '==' or '!='`);
        return;
      case 'NAME':
        push(OP.SLOT, resolveName(node).slot);
        return;
      case 'UNARY':
        visit(node.operand);
        push(node.op === '!' ? OP.NOT : OP.NEG, 0);
        return;
      case 'BINARY': {
        const { left, right, op } = node;
        const isEquality = op === '==' || op === '!=';
        if (isEquality && right.type === 'STRING' && left.type === 'NAME') {
          compileEnumComparison(left, right);
        } else if (isEquality && left.type === 'STRING' && right.type === 'NAME') {
          compileEnumComparison(right, left);
        } else {
          visit(left);
          visit(right);
        }
        push(BINARY_OPS[op], 0);
      }
    }
  };

  visit(tree);
  return {
    source,
    ops: Int32Array.from(ops),
    constants: Float64Array.from(constants),
    stackSize,
  };
};

/**
 * Runs a compiled condition on the graph's values: true when its result isn't 0.
 * @internal
 * @param stack scratch of at least the program's `stackSize`
 */
export const evaluateCondition = (
  program: AnimConditionProgram,
  values: Float64Array,
  stack: Float64Array
): boolean => {
  const { ops, constants } = program;
  let top = -1;
  for (let i = 0; i < ops.length; i += 2) {
    const op = ops[i];
    if (op === OP.CONST) {
      stack[++top] = constants[ops[i + 1]];
      continue;
    }
    if (op === OP.SLOT) {
      stack[++top] = values[ops[i + 1]];
      continue;
    }
    if (op === OP.NOT) {
      stack[top] = stack[top] === 0 ? 1 : 0;
      continue;
    }
    if (op === OP.NEG) {
      stack[top] = -stack[top];
      continue;
    }
    const b = stack[top--];
    const a = stack[top];
    let result: number;
    switch (op) {
      case OP.OR:
        result = a !== 0 || b !== 0 ? 1 : 0;
        break;
      case OP.AND:
        result = a !== 0 && b !== 0 ? 1 : 0;
        break;
      case OP.EQ:
        result = a === b ? 1 : 0;
        break;
      case OP.NE:
        result = a !== b ? 1 : 0;
        break;
      case OP.LT:
        result = a < b ? 1 : 0;
        break;
      case OP.LE:
        result = a <= b ? 1 : 0;
        break;
      case OP.GT:
        result = a > b ? 1 : 0;
        break;
      case OP.GE:
        result = a >= b ? 1 : 0;
        break;
      case OP.ADD:
        result = a + b;
        break;
      case OP.SUB:
        result = a - b;
        break;
      case OP.MUL:
        result = a * b;
        break;
      default:
        result = a / b;
    }
    stack[top] = result;
  }
  return stack[0] !== 0;
};
