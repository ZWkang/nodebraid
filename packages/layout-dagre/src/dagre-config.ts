import type { DagreDirection, DagreLayoutConfig } from './contracts';

export interface EffectiveDagreLayoutConfig {
  readonly direction: DagreDirection;
  readonly nodeSpacing: number;
  readonly edgeSpacing: number;
  readonly rankSpacing: number;
  readonly marginX: number;
  readonly marginY: number;
  readonly emitWaypoints: boolean;
}

export function resolveDagreLayoutConfig(config: DagreLayoutConfig): EffectiveDagreLayoutConfig {
  if (typeof config !== 'object' || config === null || Array.isArray(config)) {
    throw new TypeError('Dagre layout config must be an object.');
  }
  const rawDirection = config.direction;
  const direction = rawDirection === undefined ? 'TB' : rawDirection;
  if (!(['TB', 'BT', 'LR', 'RL'] as const).includes(direction)) {
    throw new TypeError('Dagre direction must be TB, BT, LR, or RL.');
  }
  const nodeSpacing = readNonNegativeNumber(config, 'nodeSpacing', 50);
  const edgeSpacing = readNonNegativeNumber(config, 'edgeSpacing', 20);
  const rankSpacing = readNonNegativeNumber(config, 'rankSpacing', 50);
  const marginX = readNonNegativeNumber(config, 'marginX', 0);
  const marginY = readNonNegativeNumber(config, 'marginY', 0);
  const rawEmitWaypoints = config.emitWaypoints;
  const emitWaypoints = rawEmitWaypoints === undefined ? false : rawEmitWaypoints;
  if (typeof emitWaypoints !== 'boolean') {
    throw new TypeError('Dagre emitWaypoints must be a boolean.');
  }
  return Object.freeze({ direction, nodeSpacing, edgeSpacing, rankSpacing, marginX, marginY, emitWaypoints });
}

function readNonNegativeNumber(
  config: DagreLayoutConfig,
  name: 'nodeSpacing' | 'edgeSpacing' | 'rankSpacing' | 'marginX' | 'marginY',
  fallback: number,
): number {
  const raw = config[name];
  const value = raw === undefined ? fallback : raw;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new RangeError(`Dagre ${name} must be a finite non-negative number.`);
  }
  return value === 0 ? 0 : value;
}
