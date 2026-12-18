import type { ElkLayoutAlgorithm, ElkLayoutConfig, ElkLayoutDirection } from './contracts';

export interface EffectiveElkLayoutConfig {
  readonly algorithm: ElkLayoutAlgorithm;
  readonly direction: ElkLayoutDirection;
  readonly nodeSpacing: number;
  readonly layerSpacing: number;
  readonly padding: number;
  readonly randomSeed: number;
}

const INT32_MIN = -2_147_483_648;
const INT32_MAX = 2_147_483_647;

export function resolveElkLayoutConfig(config: ElkLayoutConfig): EffectiveElkLayoutConfig {
  if (typeof config !== 'object' || config === null || Array.isArray(config)) {
    throw new TypeError('ELK layout config must be an object.');
  }
  const rawAlgorithm = config.algorithm;
  const algorithm = rawAlgorithm === undefined ? 'layered' : rawAlgorithm;
  if (!(['layered', 'stress'] as const).includes(algorithm)) {
    throw new TypeError('ELK algorithm must be layered or stress.');
  }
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
  return Object.freeze({ algorithm, direction, nodeSpacing, layerSpacing, padding, randomSeed });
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
