import type { CanvasNode } from '@nodebraid/kernel';

import type { GroupBounds, GroupPadding } from './contracts';
import { GroupingError } from './grouping-error';
import { captureIndexedArray, isRecord } from './grouping-input';

interface ResolvedPadding {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

interface Dyadic {
  readonly sig: bigint;
  readonly exp: number;
}

const FLOAT64_BUFFER = new ArrayBuffer(8);
const FLOAT64_VIEW = new Float64Array(FLOAT64_BUFFER);
const UINT64_VIEW = new BigUint64Array(FLOAT64_BUFFER);
const FRAC_MASK = 0xfffffffffffffn;
const IMPLICIT_BIT = 0x10000000000000n;
const CARRY_BIT = 0x20000000000000n;
const ZERO_DYADIC: Dyadic = { sig: 0n, exp: 0 };
const MAX_VALUE_DYADIC = toDyadic(Number.MAX_VALUE);
const NEG_MAX_VALUE_DYADIC = toDyadic(-Number.MAX_VALUE);

/** Computes a frozen world bounding box with optional padding from sized member Nodes. */
export function computeGroupBounds(nodes: readonly CanvasNode[], padding?: GroupPadding): GroupBounds {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX: Dyadic | undefined;
  let maxY: Dyadic | undefined;

  captureIndexedArray(
    nodes,
    'computeGroupBounds member Nodes',
    (entry) => {
      if (!isRecord(entry)) {
        throw new GroupingError('INVALID_INPUT', 'Each member Node must be an object with position and size.');
      }
      const position = entry.position;
      if (!isRecord(position)) {
        throw new GroupingError('INVALID_INPUT', 'Each member Node requires a finite position.');
      }
      const x = position.x;
      const y = position.y;
      if (typeof x !== 'number' || !Number.isFinite(x) || typeof y !== 'number' || !Number.isFinite(y)) {
        throw new GroupingError('INVALID_INPUT', 'Each member Node position must have finite x and y coordinates.');
      }
      const size = entry.size;
      if (!isRecord(size)) {
        throw new GroupingError('INVALID_INPUT', 'computeGroupBounds requires every member Node to have a size.');
      }
      const width = size.width;
      const height = size.height;
      if (
        typeof width !== 'number' ||
        !Number.isFinite(width) ||
        width < 0 ||
        typeof height !== 'number' ||
        !Number.isFinite(height) ||
        height < 0
      ) {
        throw new GroupingError(
          'INVALID_INPUT',
          'Each member Node size must have finite non-negative width and height.',
        );
      }
      const right = addDyadic(toDyadic(x), toDyadic(width));
      const bottom = addDyadic(toDyadic(y), toDyadic(height));
      if (compareDyadic(right, MAX_VALUE_DYADIC) > 0 || compareDyadic(bottom, MAX_VALUE_DYADIC) > 0) {
        throw new GroupingError('INVALID_INPUT', 'Member Node bounds exceed finite coordinate range.');
      }
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (maxX === undefined || compareDyadic(right, maxX) > 0) maxX = right;
      if (maxY === undefined || compareDyadic(bottom, maxY) > 0) maxY = bottom;
    },
    { nonEmptyMessage: 'computeGroupBounds requires at least one member Node.' },
  );

  if (maxX === undefined || maxY === undefined) {
    throw new GroupingError('INVALID_INPUT', 'computeGroupBounds requires at least one member Node.');
  }

  const resolvedPadding = capturePadding(padding);
  const exactStartX = subDyadic(toDyadic(minX), toDyadic(resolvedPadding.left));
  const exactStartY = subDyadic(toDyadic(minY), toDyadic(resolvedPadding.top));
  const exactEndX = addDyadic(maxX, toDyadic(resolvedPadding.right));
  const exactEndY = addDyadic(maxY, toDyadic(resolvedPadding.bottom));

  if (
    compareDyadic(exactStartX, NEG_MAX_VALUE_DYADIC) < 0 ||
    compareDyadic(exactStartY, NEG_MAX_VALUE_DYADIC) < 0 ||
    compareDyadic(exactEndX, MAX_VALUE_DYADIC) > 0 ||
    compareDyadic(exactEndY, MAX_VALUE_DYADIC) > 0
  ) {
    throw new GroupingError('INVALID_INPUT', 'Computed group bounds exceed finite coordinate range.');
  }

  const x = roundDyadicDown(exactStartX);
  const y = roundDyadicDown(exactStartY);
  const width = roundDyadicUp(subDyadic(exactEndX, toDyadic(x)));
  const height = roundDyadicUp(subDyadic(exactEndY, toDyadic(y)));

  if (
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    !Number.isFinite(width) ||
    width < 0 ||
    !Number.isFinite(height) ||
    height < 0 ||
    compareDyadic(addDyadic(toDyadic(x), toDyadic(width)), MAX_VALUE_DYADIC) > 0 ||
    compareDyadic(addDyadic(toDyadic(y), toDyadic(height)), MAX_VALUE_DYADIC) > 0
  ) {
    throw new GroupingError('INVALID_INPUT', 'Computed group bounds exceed finite coordinate range.');
  }

  return Object.freeze({
    position: Object.freeze({ x, y }),
    size: Object.freeze({ width, height }),
  });
}

function toDyadic(value: number): Dyadic {
  FLOAT64_VIEW[0] = value;
  const bits = UINT64_VIEW[0]!;
  const negative = bits >> 63n !== 0n;
  const rawExp = Number((bits >> 52n) & 0x7ffn);
  const frac = bits & FRAC_MASK;
  if (rawExp === 0) {
    if (frac === 0n) return ZERO_DYADIC;
    return { sig: negative ? -frac : frac, exp: -1074 };
  }
  const sig = IMPLICIT_BIT | frac;
  return { sig: negative ? -sig : sig, exp: rawExp - 1075 };
}

function addDyadic(left: Dyadic, right: Dyadic): Dyadic {
  if (left.sig === 0n) return right;
  if (right.sig === 0n) return left;
  let sig: bigint;
  let exp: number;
  if (left.exp === right.exp) {
    sig = left.sig + right.sig;
    exp = left.exp;
  } else if (left.exp > right.exp) {
    sig = (left.sig << BigInt(left.exp - right.exp)) + right.sig;
    exp = right.exp;
  } else {
    sig = left.sig + (right.sig << BigInt(right.exp - left.exp));
    exp = left.exp;
  }
  return sig === 0n ? ZERO_DYADIC : { sig, exp };
}

function subDyadic(left: Dyadic, right: Dyadic): Dyadic {
  if (right.sig === 0n) return left;
  return addDyadic(left, { sig: -right.sig, exp: right.exp });
}

function compareDyadic(left: Dyadic, right: Dyadic): -1 | 0 | 1 {
  if (left.sig === 0n && right.sig === 0n) return 0;
  if (left.sig <= 0n && right.sig > 0n) return -1;
  if (left.sig >= 0n && right.sig < 0n) return 1;
  if (left.sig > 0n && right.sig === 0n) return 1;
  if (left.sig < 0n && right.sig === 0n) return -1;
  const diff =
    left.exp === right.exp
      ? left.sig - right.sig
      : left.exp > right.exp
        ? (left.sig << BigInt(left.exp - right.exp)) - right.sig
        : left.sig - (right.sig << BigInt(right.exp - left.exp));
  return diff < 0n ? -1 : diff > 0n ? 1 : 0;
}

function roundDyadicDown(value: Dyadic): number {
  if (value.sig === 0n) return 0;
  if (value.sig > 0n) return roundPositiveDyadic(value.sig, value.exp, false);
  return -roundPositiveDyadic(-value.sig, value.exp, true);
}

function roundDyadicUp(value: Dyadic): number {
  if (value.sig === 0n) return 0;
  if (value.sig > 0n) return roundPositiveDyadic(value.sig, value.exp, true);
  const rounded = roundPositiveDyadic(-value.sig, value.exp, false);
  return rounded === 0 ? 0 : -rounded;
}

function roundPositiveDyadic(mag: bigint, exp: number, roundAwayFromZero: boolean): number {
  const bitLen = mag.toString(2).length;
  let exponent = exp + bitLen - 1;
  if (exponent > 1023) {
    return roundAwayFromZero ? Number.POSITIVE_INFINITY : Number.MAX_VALUE;
  }
  if (exponent < -1022) {
    // Every sum/difference of finite binary64 values is an exact integer multiple of 2^-1074.
    UINT64_VIEW[0] = mag << BigInt(exp + 1074);
    return FLOAT64_VIEW[0]!;
  }
  const shift = bitLen - 53;
  let q: bigint;
  if (shift <= 0) {
    q = mag << BigInt(-shift);
  } else {
    const quotient = mag >> BigInt(shift);
    const hasRemainder = quotient << BigInt(shift) !== mag;
    q = roundAwayFromZero && hasRemainder ? quotient + 1n : quotient;
  }
  if (q === CARRY_BIT) {
    exponent += 1;
    q = IMPLICIT_BIT;
    if (exponent > 1023) return Number.POSITIVE_INFINITY;
  }
  UINT64_VIEW[0] = (BigInt(exponent + 1023) << 52n) | (q & FRAC_MASK);
  return FLOAT64_VIEW[0]!;
}

function capturePadding(padding: unknown): ResolvedPadding {
  if (padding === undefined) return { top: 0, right: 0, bottom: 0, left: 0 };
  if (typeof padding === 'number') {
    if (!Number.isFinite(padding) || padding < 0) {
      throw new GroupingError('INVALID_INPUT', 'Group bounds padding must be a finite non-negative number.');
    }
    return { top: padding, right: padding, bottom: padding, left: padding };
  }
  if (!isRecord(padding)) {
    throw new GroupingError('INVALID_INPUT', 'Group bounds padding must be a non-negative number or side object.');
  }
  return {
    top: readPaddingSide(padding.top, 'top'),
    right: readPaddingSide(padding.right, 'right'),
    bottom: readPaddingSide(padding.bottom, 'bottom'),
    left: readPaddingSide(padding.left, 'left'),
  };
}

function readPaddingSide(value: unknown, side: string): number {
  if (value === undefined) return 0;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new GroupingError('INVALID_INPUT', `Group bounds padding.${side} must be a finite non-negative number.`);
  }
  return value;
}
