import type { Size } from '@nodebraid/kernel';
import type { Viewport } from '@nodebraid/session-api';

import { SvgRendererError } from './svg-renderer-error';

/** @internal */
export interface AffineMatrix {
  readonly a: number;
  readonly b: number;
  readonly c: number;
  readonly d: number;
  readonly e: number;
  readonly f: number;
}

/** @internal */
export interface TargetMetrics {
  readonly matrix: AffineMatrix;
  readonly size: Size;
}

/** @internal */
export function readTargetMetrics(
  target: SVGSVGElement,
  code: Extract<ConstructorParameters<typeof SvgRendererError>[0], 'INVALID_TARGET' | 'TARGET_UNAVAILABLE'>,
): TargetMetrics {
  const bounds = target.getBoundingClientRect();
  const matrix = target.getScreenCTM();
  const determinant = matrix ? matrix.a * matrix.d - matrix.b * matrix.c : Number.NaN;
  if (
    !target.isConnected ||
    !Number.isFinite(bounds.width) ||
    !Number.isFinite(bounds.height) ||
    bounds.width <= 0 ||
    bounds.height <= 0 ||
    !matrix ||
    !Number.isFinite(determinant) ||
    determinant === 0
  ) {
    throw new SvgRendererError(code, 'SVG Renderer Target must be connected, measurable, and invertible.');
  }
  const inverse: AffineMatrix = {
    a: matrix.d / determinant,
    b: -matrix.b / determinant,
    c: -matrix.c / determinant,
    d: matrix.a / determinant,
    e: (matrix.c * matrix.f - matrix.d * matrix.e) / determinant,
    f: (matrix.b * matrix.e - matrix.a * matrix.f) / determinant,
  };
  const localToUser: AffineMatrix = {
    a: inverse.a,
    b: inverse.b,
    c: inverse.c,
    d: inverse.d,
    e: inverse.a * bounds.left + inverse.c * bounds.top + inverse.e,
    f: inverse.b * bounds.left + inverse.d * bounds.top + inverse.f,
  };
  if (Object.values(localToUser).every(Number.isFinite)) {
    return {
      matrix: localToUser,
      size: Object.freeze({ width: bounds.width, height: bounds.height }),
    };
  }
  throw new SvgRendererError(code, 'SVG Renderer Target coordinate mapping must be finite.');
}

/** @internal */
export function readTargetMatrix(
  target: SVGSVGElement,
  code: Extract<ConstructorParameters<typeof SvgRendererError>[0], 'INVALID_TARGET' | 'TARGET_UNAVAILABLE'>,
): AffineMatrix {
  return readTargetMetrics(target, code).matrix;
}

/** @internal */
export function composeViewportMatrix(localToUser: AffineMatrix, viewport: Viewport): AffineMatrix {
  const { x, y, zoom } = viewport;
  const linear = composeLinearScale(localToUser, zoom);
  return {
    a: linear.a,
    b: linear.b,
    c: linear.c,
    d: linear.d,
    e: composeAffineOffset(localToUser.a, x, localToUser.c, y, localToUser.e),
    f: composeAffineOffset(localToUser.b, x, localToUser.d, y, localToUser.f),
  };
}

/** @internal */
export function formatSvgMatrix(matrix: AffineMatrix): string {
  const a = clampFinite(matrix.a);
  const b = clampFinite(matrix.b);
  const c = clampFinite(matrix.c);
  const d = clampFinite(matrix.d);
  const e = clampFinite(matrix.e);
  const f = clampFinite(matrix.f);
  const col1SnapThreshold = Math.max(Math.abs(a), Math.abs(b)) * 1e-12;
  const col2SnapThreshold = Math.max(Math.abs(c), Math.abs(d)) * 1e-12;
  const formatted = [
    formatMatrixNumber(a, col1SnapThreshold),
    formatMatrixNumber(b, col1SnapThreshold),
    formatMatrixNumber(c, col2SnapThreshold),
    formatMatrixNumber(d, col2SnapThreshold),
    formatMatrixNumber(e, 1e-12),
    formatMatrixNumber(f, 1e-12),
  ];
  return `matrix(${formatted.join(' ')})`;
}

function clampFinite(value: number): number {
  if (Number.isFinite(value)) return value;
  if (value === Number.POSITIVE_INFINITY) return Number.MAX_VALUE;
  if (value === Number.NEGATIVE_INFINITY) return -Number.MAX_VALUE;
  return 0;
}

function formatMatrixNumber(value: number, snapThreshold: number): string {
  const abs = Math.abs(value);
  if (abs === 0 || abs < snapThreshold) return '0';
  if (abs >= 1e-6 && abs * 1e12 <= Number.MAX_SAFE_INTEGER) {
    const rounded = Math.round(value * 1e12) / 1e12;
    return String(rounded === 0 ? 0 : rounded);
  }
  return String(value);
}

function composeLinearScale(
  localToUser: AffineMatrix,
  zoom: number,
): Readonly<{ readonly a: number; readonly b: number; readonly c: number; readonly d: number }> {
  if (zoom === 0) {
    return { a: 0, b: 0, c: 0, d: 0 };
  }
  const rawA = localToUser.a * zoom;
  const rawB = localToUser.b * zoom;
  const rawC = localToUser.c * zoom;
  const rawD = localToUser.d * zoom;
  const overflowed =
    !Number.isFinite(rawA) || !Number.isFinite(rawB) || !Number.isFinite(rawC) || !Number.isFinite(rawD);
  const axisUnderflowed =
    (Math.max(Math.abs(localToUser.a), Math.abs(localToUser.b)) > 0 &&
      Math.max(Math.abs(rawA), Math.abs(rawB)) === 0) ||
    (Math.max(Math.abs(localToUser.c), Math.abs(localToUser.d)) > 0 &&
      Math.max(Math.abs(rawC), Math.abs(rawD)) === 0) ||
    (Math.max(Math.abs(localToUser.a), Math.abs(localToUser.c)) > 0 &&
      Math.max(Math.abs(rawA), Math.abs(rawC)) === 0) ||
    (Math.max(Math.abs(localToUser.b), Math.abs(localToUser.d)) > 0 && Math.max(Math.abs(rawB), Math.abs(rawD)) === 0);
  if (!overflowed && !axisUnderflowed) {
    return {
      a: normalizeZero(rawA),
      b: normalizeZero(rawB),
      c: normalizeZero(rawC),
      d: normalizeZero(rawD),
    };
  }
  const scaledZoom = frexp(clampFinite(zoom));
  const sA = mulScaled(frexp(clampFinite(localToUser.a)), scaledZoom);
  const sB = mulScaled(frexp(clampFinite(localToUser.b)), scaledZoom);
  const sC = mulScaled(frexp(clampFinite(localToUser.c)), scaledZoom);
  const sD = mulScaled(frexp(clampFinite(localToUser.d)), scaledZoom);
  const maxEntry = maxScaledAbs(maxScaledAbs(sA, sB), maxScaledAbs(sC, sD));
  if (maxEntry.m === 0) {
    return { a: 0, b: 0, c: 0, d: 0 };
  }
  const capFactor = divScaledAbs(MAX_SCALED, maxEntry);
  let factor: ScaledFloat;
  if (overflowed) {
    factor = capFactor;
  } else {
    const axes = [maxScaledAbs(sA, sB), maxScaledAbs(sC, sD), maxScaledAbs(sA, sC), maxScaledAbs(sB, sD)].filter(
      (axis) => axis.m !== 0,
    );
    let minAxis = axes[0]!;
    for (let index = 1; index < axes.length; index += 1) {
      if (compareScaledAbs(axes[index]!, minAxis) < 0) {
        minAxis = axes[index]!;
      }
    }
    const liftFactor = divScaledAbs(MIN_SCALED, minAxis);
    factor = compareScaledAbs(liftFactor, capFactor) <= 0 ? liftFactor : capFactor;
  }
  return {
    a: normalizeZero(scaleToFloatClamped(sA, factor)),
    b: normalizeZero(scaleToFloatClamped(sB, factor)),
    c: normalizeZero(scaleToFloatClamped(sC, factor)),
    d: normalizeZero(scaleToFloatClamped(sD, factor)),
  };
}

interface ScaledFloat {
  readonly m: number;
  readonly e: number;
}

const ZERO_SCALED: ScaledFloat = { m: 0, e: 0 };
const MIN_NORMAL = 2 ** -1022;
const SUBNORMAL_SHIFT = 2 ** 54;
const HALF_EXP_DOWN = 2 ** -512;
const HALF_EXP_UP = 2 ** 512;
const MAX_SCALED: ScaledFloat = frexp(Number.MAX_VALUE);
const MIN_SCALED: ScaledFloat = frexp(Number.MIN_VALUE);

function compareScaledAbs(left: ScaledFloat, right: ScaledFloat): number {
  const leftZero = left.m === 0;
  const rightZero = right.m === 0;
  if (leftZero && rightZero) return 0;
  if (leftZero) return -1;
  if (rightZero) return 1;
  if (left.e !== right.e) return left.e - right.e;
  return Math.abs(left.m) - Math.abs(right.m);
}

function maxScaledAbs(left: ScaledFloat, right: ScaledFloat): ScaledFloat {
  const winner = compareScaledAbs(left, right) >= 0 ? left : right;
  return winner.m === 0 ? ZERO_SCALED : { m: Math.abs(winner.m), e: winner.e };
}

function divScaledAbs(numerator: ScaledFloat, denominator: ScaledFloat): ScaledFloat {
  if (numerator.m === 0 || denominator.m === 0) return ZERO_SCALED;
  const normalized = frexp(Math.abs(numerator.m) / Math.abs(denominator.m));
  return { m: normalized.m, e: numerator.e - denominator.e + normalized.e };
}

function scaleToFloatClamped(value: ScaledFloat, factor: ScaledFloat): number {
  if (value.m === 0 || factor.m === 0) return 0;
  const scaled = mulScaled(value, factor);
  return ldexpClamped(scaled.m, scaled.e);
}

function frexp(value: number): ScaledFloat {
  if (value === 0 || !Number.isFinite(value)) return ZERO_SCALED;
  let abs = Math.abs(value);
  let e: number;
  let m: number;
  if (abs < MIN_NORMAL) {
    const scaled = value * SUBNORMAL_SHIFT;
    e = Math.floor(Math.log2(Math.abs(scaled))) + 1;
    m = scaled * 2 ** -e;
    e -= 54;
  } else {
    e = Math.floor(Math.log2(abs)) + 1;
    m = e > 1022 ? value * HALF_EXP_DOWN * 2 ** -(e - 512) : value * 2 ** -e;
  }
  abs = Math.abs(m);
  while (abs >= 1) {
    m *= 0.5;
    e += 1;
    abs = Math.abs(m);
  }
  while (abs < 0.5) {
    m *= 2;
    e -= 1;
    abs = Math.abs(m);
  }
  return { m, e };
}

function mulScaled(left: ScaledFloat, right: ScaledFloat): ScaledFloat {
  if (left.m === 0 || right.m === 0) return ZERO_SCALED;
  const product = left.m * right.m;
  const normalized = frexp(product);
  return { m: normalized.m, e: left.e + right.e + normalized.e };
}

function addScaled(left: ScaledFloat, right: ScaledFloat): ScaledFloat {
  if (left.m === 0) return right;
  if (right.m === 0) return left;
  const [hi, lo] = left.e >= right.e ? [left, right] : [right, left];
  const diff = hi.e - lo.e;
  if (diff > 60) return hi;
  const sumM = hi.m + ldexpClamped(lo.m, -diff);
  if (sumM === 0) return ZERO_SCALED;
  const normalized = frexp(sumM);
  return { m: normalized.m, e: hi.e + normalized.e };
}

function ldexpClamped(m: number, e: number): number {
  if (m === 0) return 0;
  const normalized = frexp(m);
  const totalE = e + normalized.e;
  if (totalE > 1024) return normalized.m < 0 ? -Number.MAX_VALUE : Number.MAX_VALUE;
  if (totalE < -1074) return 0;
  if (totalE > 1022) return normalized.m * HALF_EXP_UP * 2 ** (totalE - 512);
  if (totalE < -1022) return normalized.m * HALF_EXP_DOWN * 2 ** (totalE + 512);
  return normalized.m * 2 ** totalE;
}

function composeAffineOffset(m1: number, v1: number, m2: number, v2: number, bias: number): number {
  const p1 = m1 * v1;
  const p2 = m2 * v2;
  const direct = p1 + p2 + bias;
  if (Number.isFinite(p1) && Number.isFinite(p2) && Number.isFinite(direct)) {
    return normalizeZero(direct);
  }
  const terms = [
    mulScaled(frexp(clampFinite(m1)), frexp(clampFinite(v1))),
    mulScaled(frexp(clampFinite(m2)), frexp(clampFinite(v2))),
    frexp(clampFinite(bias)),
  ].sort((a, b) => compareScaledAbs(b, a));
  const sum = addScaled(addScaled(terms[0]!, terms[1]!), terms[2]!);
  return normalizeZero(ldexpClamped(sum.m, sum.e));
}

function normalizeZero(value: number): number {
  return value === 0 ? 0 : value;
}
