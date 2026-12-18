import type {
  ElkContainerPadding,
  ElkEdgeRouting,
  ElkHierarchyHandling,
  ElkLayoutAlgorithm,
  ElkLayoutConfig,
  ElkLayoutDirection,
  ElkPortConstraints,
} from './contracts';

const DEFAULT_CONTAINER_PADDING = 24;
const INT32_MIN = -2_147_483_648;
const INT32_MAX = 2_147_483_647;

export interface ResolvedElkContainerPadding {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

export interface EffectiveElkLayoutConfig {
  readonly algorithm: ElkLayoutAlgorithm;
  readonly direction: ElkLayoutDirection;
  readonly nodeSpacing: number;
  readonly layerSpacing: number;
  readonly padding: number;
  readonly randomSeed: number;
  readonly hierarchyHandling?: ElkHierarchyHandling;
  readonly portConstraints?: ElkPortConstraints;
  readonly edgeRouting?: ElkEdgeRouting;
  readonly containerPadding: ResolvedElkContainerPadding;
  readonly emitWaypoints: boolean;
}

export function resolveElkLayoutAlgorithm(config: ElkLayoutConfig): ElkLayoutAlgorithm {
  if (typeof config !== 'object' || config === null || Array.isArray(config)) {
    throw new TypeError('ELK layout config must be an object.');
  }
  const rawAlgorithm = config.algorithm;
  const algorithm = rawAlgorithm === undefined ? 'layered' : rawAlgorithm;
  if (!(['layered', 'stress'] as const).includes(algorithm)) {
    throw new TypeError('ELK algorithm must be layered or stress.');
  }
  return algorithm;
}

export function resolveElkLayoutConfig(config: ElkLayoutConfig): EffectiveElkLayoutConfig {
  const algorithm = resolveElkLayoutAlgorithm(config);
  const rawDirection = config.direction;
  const direction = rawDirection === undefined ? 'DOWN' : rawDirection;
  if (!(['UP', 'DOWN', 'LEFT', 'RIGHT'] as const).includes(direction)) {
    throw new TypeError('ELK direction must be UP, DOWN, LEFT, or RIGHT.');
  }
  const nodeSpacing = readNonNegativeNumber(config, 'nodeSpacing', 20);
  const layerSpacing = readNonNegativeNumber(config, 'layerSpacing', 50);
  const padding = readNonNegativeNumber(config, 'padding', 0);
  const rawRandomSeed = config.randomSeed;
  const parsedSeed = rawRandomSeed === undefined ? 1 : rawRandomSeed;
  if (typeof parsedSeed !== 'number' || !Number.isSafeInteger(parsedSeed)) {
    throw new RangeError('ELK randomSeed must be a safe integer.');
  }
  const randomSeed = normalizeElkRandomSeed(parsedSeed);
  const hierarchyHandling = config.hierarchyHandling;
  if (
    hierarchyHandling !== undefined &&
    !(['INCLUDE_CHILDREN', 'SEPARATE_CHILDREN', 'INHERIT'] as const).includes(hierarchyHandling)
  ) {
    throw new TypeError('ELK hierarchyHandling must be INCLUDE_CHILDREN, SEPARATE_CHILDREN, or INHERIT.');
  }
  const portConstraints = config.portConstraints;
  if (
    portConstraints !== undefined &&
    !(['UNDEFINED', 'FREE', 'FIXED_SIDE', 'FIXED_ORDER', 'FIXED_RATIO', 'FIXED_POS'] as const).includes(portConstraints)
  ) {
    throw new TypeError(
      'ELK portConstraints must be UNDEFINED, FREE, FIXED_SIDE, FIXED_ORDER, FIXED_RATIO, or FIXED_POS.',
    );
  }
  const edgeRouting = config.edgeRouting;
  if (
    edgeRouting !== undefined &&
    !(['UNDEFINED', 'POLYLINE', 'ORTHOGONAL', 'SPLINES'] as const).includes(edgeRouting)
  ) {
    throw new TypeError('ELK edgeRouting must be UNDEFINED, POLYLINE, ORTHOGONAL, or SPLINES.');
  }
  const containerPadding = resolveContainerPadding(config.containerPadding);
  const rawEmitWaypoints = config.emitWaypoints;
  const emitWaypoints = rawEmitWaypoints === undefined ? false : rawEmitWaypoints;
  if (typeof emitWaypoints !== 'boolean') {
    throw new TypeError('ELK emitWaypoints must be a boolean.');
  }
  return Object.freeze({
    algorithm,
    direction,
    nodeSpacing,
    layerSpacing,
    padding,
    randomSeed,
    ...(hierarchyHandling === undefined ? {} : { hierarchyHandling }),
    ...(portConstraints === undefined ? {} : { portConstraints }),
    ...(edgeRouting === undefined ? {} : { edgeRouting }),
    containerPadding,
    emitWaypoints,
  });
}

function readNonNegativeNumber(
  config: ElkLayoutConfig,
  name: 'nodeSpacing' | 'layerSpacing' | 'padding',
  fallback: number,
): number {
  const raw = config[name];
  const value = raw === undefined ? fallback : raw;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new RangeError(`ELK ${name} must be a finite non-negative number.`);
  }
  return value === 0 ? 0 : value;
}

function normalizeElkRandomSeed(seed: number): number {
  if (seed === 0) return 1;
  if (seed >= INT32_MIN && seed <= INT32_MAX) return seed;
  // GWT-compiled elkjs parses elk.randomSeed as a Java signed 32-bit int and silently falls back to 1 outside int32.
  const hi = Math.floor(seed / 0x1_0000_0000) | 0;
  const lo = seed | 0;
  let mixed = Math.imul(lo ^ Math.imul(hi, 0x9e3779b1), 0x85ebca6b) | 0;
  mixed = Math.imul(mixed ^ (mixed >>> 13), 0xc2b2ae35) | 0;
  mixed = (mixed ^ (mixed >>> 16)) | 0;
  return mixed === 0 ? 1 : mixed;
}

function resolveContainerPadding(raw: number | ElkContainerPadding | undefined): ResolvedElkContainerPadding {
  if (raw === undefined) {
    return Object.freeze({
      top: DEFAULT_CONTAINER_PADDING,
      right: DEFAULT_CONTAINER_PADDING,
      bottom: DEFAULT_CONTAINER_PADDING,
      left: DEFAULT_CONTAINER_PADDING,
    });
  }
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw < 0) {
      throw new RangeError('ELK containerPadding must be a finite non-negative number.');
    }
    const normalized = raw === 0 ? 0 : raw;
    return Object.freeze({ top: normalized, right: normalized, bottom: normalized, left: normalized });
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new TypeError('ELK containerPadding must be a finite non-negative number or padding object.');
  }
  const top = acceptPaddingSide(raw.top, 'top');
  const right = acceptPaddingSide(raw.right, 'right');
  const bottom = acceptPaddingSide(raw.bottom, 'bottom');
  const left = acceptPaddingSide(raw.left, 'left');
  return Object.freeze({ top, right, bottom, left });
}

function acceptPaddingSide(value: number | undefined, side: keyof ElkContainerPadding): number {
  const resolved = value === undefined ? DEFAULT_CONTAINER_PADDING : value;
  if (typeof resolved !== 'number' || !Number.isFinite(resolved) || resolved < 0) {
    throw new RangeError(`ELK containerPadding.${side} must be a finite non-negative number.`);
  }
  return resolved === 0 ? 0 : resolved;
}
