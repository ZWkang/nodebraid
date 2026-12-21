import type {
  EdgeRouteArrow,
  EdgeRouteBounds,
  EdgeRouteCubicSegment,
  EdgeRouteNormal,
  EdgeRoutePoint,
  EdgeRouteResult,
  EdgeRouteSegment,
} from './contracts';

const CUBIC_SAMPLE_STEPS = 32;

export function normalizeZero(value: number): number {
  return value === 0 ? 0 : value;
}

export function freezePoint(x: number, y: number): EdgeRoutePoint {
  return Object.freeze({ x: normalizeZero(x), y: normalizeZero(y) });
}

export function isPointFinite(point: EdgeRoutePoint): boolean {
  return Number.isFinite(point.x) && Number.isFinite(point.y);
}

export function pointsEqual(a: EdgeRoutePoint, b: EdgeRoutePoint): boolean {
  return a.x === b.x && a.y === b.y;
}

export function midpoint(a: EdgeRoutePoint, b: EdgeRoutePoint): EdgeRoutePoint {
  return freezePoint(a.x / 2 + b.x / 2, a.y / 2 + b.y / 2);
}

function normalizeVector(dx: number, dy: number): EdgeRouteNormal | null {
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return null;
  const maxComp = Math.max(Math.abs(dx), Math.abs(dy));
  if (maxComp === 0) return null;
  const sx = dx / maxComp;
  const sy = dy / maxComp;
  const norm = Math.hypot(sx, sy);
  return freezePoint(sx / norm, sy / norm);
}

function normalizeSegmentDirection(from: EdgeRoutePoint, to: EdgeRoutePoint): EdgeRouteNormal | null {
  let dx = to.x - from.x;
  let dy = to.y - from.y;
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) {
    dx = to.x / 2 - from.x / 2;
    dy = to.y / 2 - from.y / 2;
  }
  return normalizeVector(dx, dy);
}

export function normalizeNormal(normal: EdgeRouteNormal): EdgeRouteNormal | null {
  return normalizeVector(normal.x, normal.y);
}

export function cubicPoint(segment: EdgeRouteCubicSegment, t: number): EdgeRoutePoint {
  const mix = (a: EdgeRoutePoint, b: EdgeRoutePoint) => ({
    x: a.x * (1 - t) + b.x * t,
    y: a.y * (1 - t) + b.y * t,
  });
  const a = mix(segment.start, segment.control1);
  const b = mix(segment.control1, segment.control2);
  const c = mix(segment.control2, segment.end);
  const result = mix(mix(a, b), mix(b, c));
  return freezePoint(result.x, result.y);
}

export function computeRouteArrow(
  segments: readonly EdgeRouteSegment[],
  target: EdgeRoutePoint,
  targetNormal: EdgeRouteNormal,
  arrowLength: number,
  arrowHalfWidth: number,
): EdgeRouteArrow {
  const fallback = normalizeVector(-targetNormal.x, -targetNormal.y);
  let ux = fallback?.x ?? 1;
  let uy = fallback?.y ?? 0;

  for (let index = segments.length - 1; index >= 0; index -= 1) {
    const segment = segments[index]!;
    const direction =
      segment.kind === 'line'
        ? normalizeSegmentDirection(segment.start, segment.end)
        : (normalizeSegmentDirection(segment.control2, segment.end) ??
          normalizeSegmentDirection(segment.control1, segment.end) ??
          normalizeSegmentDirection(segment.start, segment.end));
    if (direction !== null) {
      ux = direction.x;
      uy = direction.y;
      break;
    }
  }

  const baseX = target.x - ux * arrowLength;
  const baseY = target.y - uy * arrowLength;
  return Object.freeze({
    tip: freezePoint(target.x, target.y),
    left: freezePoint(baseX + uy * arrowHalfWidth, baseY - ux * arrowHalfWidth),
    right: freezePoint(baseX - uy * arrowHalfWidth, baseY + ux * arrowHalfWidth),
  });
}

interface SpanLength {
  readonly mantissa: number;
  readonly exp: number;
}

interface PolylineSpan {
  readonly start: EdgeRoutePoint;
  readonly end: EdgeRoutePoint;
  readonly rawLength: SpanLength;
  readonly scaledLength: number;
  readonly cubic?: {
    readonly segment: EdgeRouteCubicSegment;
    readonly tStart: number;
    readonly tEnd: number;
  };
}

function scaleByPowerOfTwo(value: number, exp: number): number {
  let result = value;
  let remaining = exp;
  while (remaining > 512) {
    result *= 2 ** 512;
    if (!Number.isFinite(result)) return result;
    remaining -= 512;
  }
  while (remaining < -512) {
    result *= 2 ** -512;
    if (result === 0) return 0;
    remaining += 512;
  }
  return result * 2 ** remaining;
}

function measureSpanLength(start: EdgeRoutePoint, end: EdgeRoutePoint): SpanLength {
  let extraExp = 0;
  let dx = end.x - start.x;
  let dy = end.y - start.y;
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) {
    extraExp = 1;
    dx = end.x / 2 - start.x / 2;
    dy = end.y / 2 - start.y / 2;
  }
  const maxComp = Math.max(Math.abs(dx), Math.abs(dy));
  if (!Number.isFinite(maxComp) || maxComp === 0) {
    return { mantissa: 0, exp: 0 };
  }
  const compExp = Math.min(1023, Math.max(-1074, Math.floor(Math.log2(maxComp))));
  const mantissa = (maxComp / 2 ** compExp) * Math.hypot(dx / maxComp, dy / maxComp);
  return { mantissa, exp: compExp + extraExp };
}

function interpolateCoord(start: number, end: number, ratio: number): number {
  if (ratio <= 0) return start;
  if (ratio >= 1) return end;
  const delta = end - start;
  if (Number.isFinite(delta)) {
    return start + delta * ratio;
  }
  return start * (1 - ratio) + end * ratio;
}

function interpolateSpanPoint(span: PolylineSpan, ratio: number, fromEnd: boolean): EdgeRoutePoint {
  const clamped = Math.max(0, Math.min(1, ratio));
  if (span.cubic) {
    const t = fromEnd
      ? span.cubic.tEnd - (span.cubic.tEnd - span.cubic.tStart) * clamped
      : span.cubic.tStart + (span.cubic.tEnd - span.cubic.tStart) * clamped;
    return cubicPoint(span.cubic.segment, t);
  }
  return fromEnd
    ? freezePoint(
        interpolateCoord(span.end.x, span.start.x, clamped),
        interpolateCoord(span.end.y, span.start.y, clamped),
      )
    : freezePoint(
        interpolateCoord(span.start.x, span.end.x, clamped),
        interpolateCoord(span.start.y, span.end.y, clamped),
      );
}

export function computeHandlesAndLabel(
  source: EdgeRoutePoint,
  target: EdgeRoutePoint,
  segments: readonly EdgeRouteSegment[],
  handleInset: number,
  preferredLabelPoint?: EdgeRoutePoint,
): Readonly<{ sourceHandle: EdgeRoutePoint; targetHandle: EdgeRoutePoint; labelPoint: EdgeRoutePoint }> {
  const rawSpans: Array<Omit<PolylineSpan, 'scaledLength'>> = [];
  let maxExp = Number.NEGATIVE_INFINITY;
  const pushSpan = (span: Omit<PolylineSpan, 'scaledLength'>) => {
    rawSpans.push(span);
    if (span.rawLength.mantissa > 0 && span.rawLength.exp > maxExp) {
      maxExp = span.rawLength.exp;
    }
  };

  for (const segment of segments) {
    if (segment.kind === 'line') {
      pushSpan({
        start: segment.start,
        end: segment.end,
        rawLength: measureSpanLength(segment.start, segment.end),
      });
    } else {
      let prev = segment.start;
      for (let step = 1; step <= CUBIC_SAMPLE_STEPS; step += 1) {
        const tStart = (step - 1) / CUBIC_SAMPLE_STEPS;
        const tEnd = step / CUBIC_SAMPLE_STEPS;
        const next = cubicPoint(segment, tEnd);
        pushSpan({
          start: prev,
          end: next,
          rawLength: measureSpanLength(prev, next),
          cubic: { segment, tStart, tEnd },
        });
        prev = next;
      }
    }
  }

  if (rawSpans.length === 0 || !Number.isFinite(maxExp)) {
    return {
      sourceHandle: source,
      targetHandle: target,
      labelPoint: preferredLabelPoint ?? midpoint(source, target),
    };
  }

  const spans: PolylineSpan[] = rawSpans.map((span) => ({
    ...span,
    scaledLength:
      span.rawLength.mantissa === 0 ? 0 : scaleByPowerOfTwo(span.rawLength.mantissa, span.rawLength.exp - maxExp),
  }));

  let totalScaledLength = 0;
  for (const span of spans) {
    totalScaledLength += span.scaledLength;
  }

  if (!Number.isFinite(totalScaledLength) || totalScaledLength === 0) {
    return {
      sourceHandle: source,
      targetHandle: target,
      labelPoint: preferredLabelPoint ?? midpoint(source, target),
    };
  }

  const scaledHandleInset = scaleByPowerOfTwo(handleInset, -maxExp);
  const scaledOffset = Math.min(scaledHandleInset, totalScaledLength / 4);
  const useScaledInset = scaledHandleInset >= totalScaledLength / 4 || maxExp <= 0;
  return {
    sourceHandle: useScaledInset
      ? pointAtScaledDistance(spans, scaledOffset, false)
      : pointAtUnscaledDistance(spans, handleInset, false),
    targetHandle: useScaledInset
      ? pointAtScaledDistance(spans, scaledOffset, true)
      : pointAtUnscaledDistance(spans, handleInset, true),
    labelPoint: preferredLabelPoint ?? pointAtScaledDistance(spans, totalScaledLength / 2, false),
  };
}

function pointAtScaledDistance(
  spans: readonly PolylineSpan[],
  targetDistance: number,
  fromEnd: boolean,
): EdgeRoutePoint {
  let traversed = 0;
  const step = fromEnd ? -1 : 1;
  for (let index = fromEnd ? spans.length - 1 : 0; index >= 0 && index < spans.length; index += step) {
    const span = spans[index]!;
    if (span.scaledLength === 0) continue;
    if (traversed + span.scaledLength >= targetDistance) {
      const ratio = (targetDistance - traversed) / span.scaledLength;
      return interpolateSpanPoint(span, ratio, fromEnd);
    }
    traversed += span.scaledLength;
  }
  return fromEnd ? spans[0]!.start : spans[spans.length - 1]!.end;
}

function pointAtUnscaledDistance(
  spans: readonly PolylineSpan[],
  targetDistance: number,
  fromEnd: boolean,
): EdgeRoutePoint {
  let remaining = targetDistance;
  const step = fromEnd ? -1 : 1;
  for (let index = fromEnd ? spans.length - 1 : 0; index >= 0 && index < spans.length; index += step) {
    const span = spans[index]!;
    if (span.rawLength.mantissa === 0) continue;
    const spanLen = scaleByPowerOfTwo(span.rawLength.mantissa, span.rawLength.exp);
    if (spanLen >= remaining) {
      const ratio =
        remaining === 0
          ? 0
          : Number.isFinite(spanLen)
            ? remaining / spanLen
            : scaleByPowerOfTwo(remaining / span.rawLength.mantissa, -span.rawLength.exp);
      return interpolateSpanPoint(span, ratio, fromEnd);
    }
    remaining -= spanLen;
  }
  return fromEnd ? spans[0]!.start : spans[spans.length - 1]!.end;
}

export function computeRouteBounds(segments: readonly EdgeRouteSegment[], arrow: EdgeRouteArrow): EdgeRouteBounds {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  const include = (point: EdgeRoutePoint) => {
    if (point.x < minX) minX = point.x;
    if (point.y < minY) minY = point.y;
    if (point.x > maxX) maxX = point.x;
    if (point.y > maxY) maxY = point.y;
  };

  for (const segment of segments) {
    include(segment.start);
    include(segment.end);
    if (segment.kind === 'cubic') {
      for (const t of cubicAxisExtrema(segment.start.x, segment.control1.x, segment.control2.x, segment.end.x)) {
        include(cubicPoint(segment, t));
      }
      for (const t of cubicAxisExtrema(segment.start.y, segment.control1.y, segment.control2.y, segment.end.y)) {
        include(cubicPoint(segment, t));
      }
    }
  }

  include(arrow.tip);
  include(arrow.left);
  include(arrow.right);

  return Object.freeze({
    x: normalizeZero(minX),
    y: normalizeZero(minY),
    width: normalizeZero(maxX - minX),
    height: normalizeZero(maxY - minY),
  });
}

function cubicAxisExtrema(p0: number, p1: number, p2: number, p3: number): number[] {
  let d0 = p1 - p0;
  let d1 = p2 - p1;
  let d2 = p3 - p2;
  if (!Number.isFinite(d0) || !Number.isFinite(d1) || !Number.isFinite(d2)) {
    // Half-scaling stays finite for any finite IEEE 754 control coordinates.
    d0 = p1 / 2 - p0 / 2;
    d1 = p2 / 2 - p1 / 2;
    d2 = p3 / 2 - p2 / 2;
  }
  const scale = Math.max(Math.abs(d0), Math.abs(d1), Math.abs(d2));
  if (!Number.isFinite(scale) || scale === 0) return [];

  const u0 = d0 / scale;
  const u1 = d1 / scale;
  const u2 = d2 / scale;
  const a = u2 - 2 * u1 + u0;
  const b = 2 * (u1 - u0);
  const c = u0;
  const roots: number[] = [];
  if (Math.abs(a) < 1e-12) {
    if (Math.abs(b) > 1e-12) {
      const t = -c / b;
      if (t > 0 && t < 1) roots.push(t);
    }
    return roots;
  }
  const discriminant = b * b - 4 * a * c;
  if (discriminant < 0) return roots;
  const sqrtDisc = Math.sqrt(discriminant);
  const q = -0.5 * (b + (b >= 0 ? sqrtDisc : -sqrtDisc));
  if (q === 0) return roots;
  const t1 = q / a;
  const t2 = c / q;
  if (t1 > 0 && t1 < 1) roots.push(t1);
  if (t2 > 0 && t2 < 1 && t2 !== t1) roots.push(t2);
  return roots;
}

function snapshotPoint(point: EdgeRoutePoint): EdgeRoutePoint {
  return { x: point.x, y: point.y };
}

export function distanceToEdgeRoute(point: EdgeRoutePoint, route: Pick<EdgeRouteResult, 'segments' | 'arrow'>): number {
  const targetPoint = snapshotPoint(point);
  const rawArrow = route.arrow;
  const arrow: EdgeRouteArrow = {
    tip: snapshotPoint(rawArrow.tip),
    left: snapshotPoint(rawArrow.left),
    right: snapshotPoint(rawArrow.right),
  };
  let distance = distanceToTriangle(targetPoint, arrow);
  const rawSegments = route.segments;
  const length = rawSegments.length;
  for (const index of Array.prototype.keys.call({ length })) {
    const segment = rawSegments[index]!;
    const kind = segment.kind;
    if (kind === 'line') {
      distance = Math.min(
        distance,
        distanceToSegment(targetPoint, snapshotPoint(segment.start), snapshotPoint(segment.end)),
      );
    } else {
      distance = Math.min(
        distance,
        distanceToCubic(targetPoint, {
          kind: 'cubic',
          start: snapshotPoint(segment.start),
          control1: snapshotPoint(segment.control1),
          control2: snapshotPoint(segment.control2),
          end: snapshotPoint(segment.end),
        }),
      );
    }
  }
  return distance;
}

function crossSign(ux: number, uy: number, vx: number, vy: number): -1 | 0 | 1 {
  const p1Zero = ux === 0 || vy === 0;
  const p2Zero = uy === 0 || vx === 0;
  if (p1Zero && p2Zero) return 0;
  if (p1Zero) return uy > 0 === vx > 0 ? -1 : 1;
  if (p2Zero) return ux > 0 === vy > 0 ? 1 : -1;

  const s1: -1 | 1 = ux > 0 === vy > 0 ? 1 : -1;
  const s2: -1 | 1 = uy > 0 === vx > 0 ? 1 : -1;
  if (s1 !== s2) return s1;

  // Normalize each nonzero factor by a clamped power of 2 (exact exponent shift, zero mantissa rounding).
  const eux = Math.min(1023, Math.max(-1074, Math.floor(Math.log2(Math.abs(ux)))));
  const evy = Math.min(1023, Math.max(-1074, Math.floor(Math.log2(Math.abs(vy)))));
  const euy = Math.min(1023, Math.max(-1074, Math.floor(Math.log2(Math.abs(uy)))));
  const evx = Math.min(1023, Math.max(-1074, Math.floor(Math.log2(Math.abs(vx)))));
  const diff = eux + evy - (euy + evx);
  if (diff > 2) return s1;
  if (diff < -2) return s1 === 1 ? -1 : 1;

  const m1 = (Math.abs(ux) / 2 ** eux) * (Math.abs(vy) / 2 ** evy);
  const m2 = (Math.abs(uy) / 2 ** euy) * (Math.abs(vx) / 2 ** evx);
  const scaled1 = diff > 0 ? m1 * 2 ** diff : m1;
  const scaled2 = diff < 0 ? m2 * 2 ** -diff : m2;
  if (scaled1 === scaled2) return 0;
  return scaled1 > scaled2 ? s1 : s1 === 1 ? -1 : 1;
}

export function distanceToTriangle(point: EdgeRoutePoint, arrow: EdgeRouteArrow): number {
  const { tip: a, left: b, right: c } = arrow;
  let bx = b.x - a.x;
  let by = b.y - a.y;
  let cx = c.x - a.x;
  let cy = c.y - a.y;
  let px = point.x - a.x;
  let py = point.y - a.y;
  let bcx = c.x - b.x;
  let bcy = c.y - b.y;
  let bpx = point.x - b.x;
  let bpy = point.y - b.y;
  if (
    !Number.isFinite(bx) ||
    !Number.isFinite(by) ||
    !Number.isFinite(cx) ||
    !Number.isFinite(cy) ||
    !Number.isFinite(px) ||
    !Number.isFinite(py) ||
    !Number.isFinite(bcx) ||
    !Number.isFinite(bcy) ||
    !Number.isFinite(bpx) ||
    !Number.isFinite(bpy)
  ) {
    // Half-scaling stays finite for any pair of finite IEEE 754 coordinates.
    bx = b.x / 2 - a.x / 2;
    by = b.y / 2 - a.y / 2;
    cx = c.x / 2 - a.x / 2;
    cy = c.y / 2 - a.y / 2;
    px = point.x / 2 - a.x / 2;
    py = point.y / 2 - a.y / 2;
    bcx = c.x / 2 - b.x / 2;
    bcy = c.y / 2 - b.y / 2;
    bpx = point.x / 2 - b.x / 2;
    bpy = point.y / 2 - b.y / 2;
  }
  if (
    Number.isFinite(bx) &&
    Number.isFinite(by) &&
    Number.isFinite(cx) &&
    Number.isFinite(cy) &&
    Number.isFinite(px) &&
    Number.isFinite(py) &&
    Number.isFinite(bcx) &&
    Number.isFinite(bcy) &&
    Number.isFinite(bpx) &&
    Number.isFinite(bpy) &&
    px >= Math.min(0, bx, cx) &&
    px <= Math.max(0, bx, cx) &&
    py >= Math.min(0, by, cy) &&
    py <= Math.max(0, by, cy)
  ) {
    const areaSign = crossSign(bx, by, cx, cy);
    if (areaSign !== 0) {
      const s1 = crossSign(bx, by, px, py);
      const s2 = crossSign(bcx, bcy, bpx, bpy);
      const s3 = crossSign(px, py, cx, cy);
      if ((areaSign > 0 && s1 >= 0 && s2 >= 0 && s3 >= 0) || (areaSign < 0 && s1 <= 0 && s2 <= 0 && s3 <= 0)) {
        return 0;
      }
    }
  }
  return Math.min(distanceToSegment(point, a, b), distanceToSegment(point, b, c), distanceToSegment(point, c, a));
}

interface Dyadic {
  readonly mantissa: bigint;
  readonly exp: number;
}

interface ScaledMagnitude {
  readonly mantissa: bigint;
  readonly exp: number;
}

const EXACT_PRECISION_BITS = 80;
const f64Scratch = new Float64Array(1);
const u64Scratch = new BigUint64Array(f64Scratch.buffer);

function numberToDyadic(value: number): Dyadic {
  if (value === 0) return { mantissa: 0n, exp: 0 };
  f64Scratch[0] = value;
  const bits = u64Scratch[0]!;
  const negative = bits >> 63n !== 0n;
  const rawExp = Number((bits >> 52n) & 0x7ffn);
  const rawFrac = bits & 0xfffffffffffffn;
  const magnitude = rawExp === 0 ? rawFrac : rawFrac | (1n << 52n);
  const exp = rawExp === 0 ? -1074 : rawExp - 1075;
  return { mantissa: negative ? -magnitude : magnitude, exp };
}

function subDyadic(left: Dyadic, right: Dyadic): Dyadic {
  if (right.mantissa === 0n) return left;
  if (left.mantissa === 0n) return { mantissa: -right.mantissa, exp: right.exp };
  if (left.exp >= right.exp) {
    return { mantissa: (left.mantissa << BigInt(left.exp - right.exp)) - right.mantissa, exp: right.exp };
  }
  return { mantissa: left.mantissa - (right.mantissa << BigInt(right.exp - left.exp)), exp: left.exp };
}

function addDyadic(left: Dyadic, right: Dyadic): Dyadic {
  return subDyadic(left, { mantissa: -right.mantissa, exp: right.exp });
}

function mulDyadic(left: Dyadic, right: Dyadic): Dyadic {
  if (left.mantissa === 0n || right.mantissa === 0n) return { mantissa: 0n, exp: 0 };
  return { mantissa: left.mantissa * right.mantissa, exp: left.exp + right.exp };
}

function bigIntSqrt(value: bigint): bigint {
  if (value < 2n) return value;
  let estimate = 1n << BigInt((value.toString(2).length + 1) >> 1);
  for (;;) {
    const next = (estimate + value / estimate) >> 1n;
    if (next >= estimate) return estimate;
    estimate = next;
  }
}

function scaleDyadicMagnitude(value: Dyadic, targetBits: number): ScaledMagnitude | null {
  if (value.mantissa === 0n) return null;
  const abs = value.mantissa < 0n ? -value.mantissa : value.mantissa;
  const bitLen = abs.toString(2).length;
  const shift = bitLen - targetBits;
  if (shift > 0) {
    return { mantissa: abs >> BigInt(shift), exp: value.exp + shift };
  }
  return { mantissa: abs << BigInt(-shift), exp: value.exp + shift };
}

function dyadicNorm(x: Dyadic, y: Dyadic): ScaledMagnitude | null {
  const nx = scaleDyadicMagnitude(x, EXACT_PRECISION_BITS);
  const ny = scaleDyadicMagnitude(y, EXACT_PRECISION_BITS);
  if (nx === null) return ny;
  if (ny === null) return nx;
  const [hi, lo] = nx.exp >= ny.exp ? [nx, ny] : [ny, nx];
  const diff = hi.exp - lo.exp;
  if (diff > EXACT_PRECISION_BITS + 4) return hi;
  const mx = hi.mantissa << BigInt(diff);
  const root = bigIntSqrt(mx * mx + lo.mantissa * lo.mantissa);
  return scaleDyadicMagnitude({ mantissa: root, exp: lo.exp }, EXACT_PRECISION_BITS);
}

function roundBigIntToNumber(mantissa: bigint, exp: number): number {
  if (mantissa === 0n) return 0;
  const bitLen = mantissa.toString(2).length;
  const msbExp = exp + bitLen - 1;
  if (msbExp > 1023) return Number.POSITIVE_INFINITY;
  if (msbExp < -1075) return 0;
  const targetExp = Math.max(-1074, msbExp - 52);
  const shift = targetExp - exp;
  let significand: bigint;
  if (shift <= 0) {
    significand = mantissa << BigInt(-shift);
  } else {
    const half = 1n << BigInt(shift - 1);
    const remainder = mantissa & ((1n << BigInt(shift)) - 1n);
    significand = mantissa >> BigInt(shift);
    if (remainder > half || (remainder === half && (significand & 1n) === 1n)) {
      significand += 1n;
    }
  }
  return significand === 0n ? 0 : scaleByPowerOfTwo(Number(significand), targetExp);
}

function exactDistanceToSegment(point: EdgeRoutePoint, start: EdgeRoutePoint, end: EdgeRoutePoint): number {
  const sx = numberToDyadic(start.x);
  const sy = numberToDyadic(start.y);
  const ex = numberToDyadic(end.x);
  const ey = numberToDyadic(end.y);
  const px = numberToDyadic(point.x);
  const py = numberToDyadic(point.y);

  const ux = subDyadic(ex, sx);
  const uy = subDyadic(ey, sy);
  const vx = subDyadic(px, sx);
  const vy = subDyadic(py, sy);

  const uNorm = dyadicNorm(ux, uy);
  if (uNorm === null) {
    const vNorm = dyadicNorm(vx, vy);
    return vNorm === null ? 0 : roundBigIntToNumber(vNorm.mantissa, vNorm.exp);
  }
  const dotStart = addDyadic(mulDyadic(vx, ux), mulDyadic(vy, uy));
  if (dotStart.mantissa <= 0n) {
    const vNorm = dyadicNorm(vx, vy);
    return vNorm === null ? 0 : roundBigIntToNumber(vNorm.mantissa, vNorm.exp);
  }
  const wx = subDyadic(px, ex);
  const wy = subDyadic(py, ey);
  const dotEnd = addDyadic(mulDyadic(wx, ux), mulDyadic(wy, uy));
  if (dotEnd.mantissa >= 0n) {
    const wNorm = dyadicNorm(wx, wy);
    return wNorm === null ? 0 : roundBigIntToNumber(wNorm.mantissa, wNorm.exp);
  }
  const det = subDyadic(mulDyadic(ux, vy), mulDyadic(uy, vx));
  const detScaled = scaleDyadicMagnitude(det, EXACT_PRECISION_BITS * 2);
  if (detScaled === null) return 0;
  return roundBigIntToNumber(detScaled.mantissa / uNorm.mantissa, detScaled.exp - uNorm.exp);
}

export function distanceToSegment(point: EdgeRoutePoint, start: EdgeRoutePoint, end: EdgeRoutePoint): number {
  if (
    !Number.isFinite(point.x) ||
    !Number.isFinite(point.y) ||
    !Number.isFinite(start.x) ||
    !Number.isFinite(start.y) ||
    !Number.isFinite(end.x) ||
    !Number.isFinite(end.y)
  ) {
    return Number.POSITIVE_INFINITY;
  }
  const maxCoord = Math.max(
    Math.abs(point.x),
    Math.abs(point.y),
    Math.abs(start.x),
    Math.abs(start.y),
    Math.abs(end.x),
    Math.abs(end.y),
  );
  if (maxCoord <= 1e5) {
    if (start.x === end.x && start.y === end.y) {
      return Math.hypot(point.x - start.x, point.y - start.y);
    }
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const squaredLength = dx * dx + dy * dy;
    if (squaredLength >= 1e-12) {
      const px = point.x - start.x;
      const py = point.y - start.y;
      const projection = Math.max(0, Math.min(1, (px * dx + py * dy) / squaredLength));
      const distance = Math.hypot(px - projection * dx, py - projection * dy);
      if (distance >= maxCoord * 1e-3 && distance > 0) {
        return distance;
      }
    }
  }
  return exactDistanceToSegment(point, start, end);
}

function distanceToCubic(point: EdgeRoutePoint, segment: EdgeRouteCubicSegment): number {
  const controls = [segment.start, segment.control1, segment.control2, segment.end];
  let factor = 1;
  let translated = controls.map((control) => ({ x: control.x - point.x, y: control.y - point.y }));
  let scale = Math.max(...translated.flatMap((control) => [Math.abs(control.x), Math.abs(control.y)]));
  if (!Number.isFinite(scale)) {
    // Half-scaling stays finite for any pair of finite IEEE 754 coordinates.
    factor = 2;
    translated = controls.map((control) => ({ x: control.x / 2 - point.x / 2, y: control.y / 2 - point.y / 2 }));
    scale = Math.max(...translated.flatMap((control) => [Math.abs(control.x), Math.abs(control.y)]));
    if (!Number.isFinite(scale)) return Number.POSITIVE_INFINITY;
  }
  if (scale === 0) return 0;
  const [p0, p1, p2, p3] = translated.map((control) => ({ x: control.x / scale, y: control.y / scale })) as [
    EdgeRoutePoint,
    EdgeRoutePoint,
    EdgeRoutePoint,
    EdgeRoutePoint,
  ];
  const subtract = (a: EdgeRoutePoint, b: EdgeRoutePoint) => ({ x: a.x - b.x, y: a.y - b.y });
  const d0 = subtract(p1, p0);
  const d1 = subtract(p2, p1);
  const d2 = subtract(p3, p2);
  const a = { x: d2.x - 2 * d1.x + d0.x, y: d2.y - 2 * d1.y + d0.y };
  const b = { x: 3 * (d1.x - d0.x), y: 3 * (d1.y - d0.y) };
  const c = { x: 3 * d0.x, y: 3 * d0.y };
  const dot = (left: EdgeRoutePoint, right: EdgeRoutePoint) => left.x * right.x + left.y * right.y;
  // Stationary squared-distance points: (B(t) - point) · B'(t) = 0.
  const polynomial = [
    dot(p0, c),
    dot(c, c) + 2 * dot(p0, b),
    3 * dot(p0, a) + 3 * dot(c, b),
    4 * dot(c, a) + 2 * dot(b, b),
    5 * dot(a, b),
    3 * dot(a, a),
  ];
  const scaledSegment: EdgeRouteCubicSegment = {
    kind: 'cubic',
    start: p0,
    control1: p1,
    control2: p2,
    end: p3,
  };
  let distance = Number.POSITIVE_INFINITY;
  for (const t of [0, 1, ...polynomialRoots(polynomial)]) {
    const value = cubicPoint(scaledSegment, t);
    distance = Math.min(distance, Math.hypot(value.x, value.y) * scale * factor);
  }
  return distance;
}

function polynomialRoots(coefficients: readonly number[]): number[] {
  let degree = coefficients.length - 1;
  while (degree > 0 && coefficients[degree] === 0) degree -= 1;
  if (degree === 0) return [];
  if (degree === 1) {
    const root = -coefficients[0]! / coefficients[1]!;
    return root > 0 && root < 1 ? [root] : [];
  }
  const derivative = coefficients.slice(1, degree + 1).map((value, index) => value * (index + 1));
  const boundaries = [0, ...polynomialRoots(derivative), 1];
  const evaluate = (t: number): number => {
    let value = coefficients[degree]!;
    for (let index = degree - 1; index >= 0; index -= 1) value = value * t + coefficients[index]!;
    return value;
  };
  const roots: number[] = [];
  for (let index = 1; index < boundaries.length; index += 1) {
    let left = boundaries[index - 1]!;
    let right = boundaries[index]!;
    let leftValue = evaluate(left);
    const rightValue = evaluate(right);
    if (leftValue === 0) roots.push(left);
    if (rightValue === 0) {
      roots.push(right);
      continue;
    }
    if (leftValue === 0 || Math.sign(leftValue) === Math.sign(rightValue)) continue;
    while (true) {
      const middle = left + (right - left) / 2;
      if (middle === left || middle === right) {
        roots.push(middle);
        break;
      }
      const value = evaluate(middle);
      if (value === 0) {
        roots.push(middle);
        break;
      }
      if (Math.sign(value) === Math.sign(leftValue)) {
        left = middle;
        leftValue = value;
      } else {
        right = middle;
      }
    }
  }
  return roots;
}

export function formatEdgeRouteSvgPath(segments: readonly EdgeRouteSegment[]): string {
  const length = segments.length;
  let startText = '';
  const commands: string[] = [];
  for (const index of Array.prototype.keys.call({ length })) {
    const segment = segments[index]!;
    if (index === 0) startText = pointText(segment.start);
    commands.push(
      segment.kind === 'line'
        ? `L ${pointText(segment.end)}`
        : `C ${pointText(segment.control1)} ${pointText(segment.control2)} ${pointText(segment.end)}`,
    );
  }
  if (commands.length === 0) return '';
  return `M ${startText} ${commands.join(' ')}`;
}

export function formatEdgeRouteArrowSvgPath(arrow: EdgeRouteArrow): string {
  return `M ${pointText(arrow.tip)} L ${pointText(arrow.left)} L ${pointText(arrow.right)} Z`;
}

function pointText(point: EdgeRoutePoint): string {
  return `${normalizeZero(point.x)} ${normalizeZero(point.y)}`;
}
