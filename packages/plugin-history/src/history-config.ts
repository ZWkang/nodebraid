import type { HistoryConfig } from './contracts';
import { HistoryError } from './history-error';

export interface EffectiveHistoryConfig {
  readonly maxChanges: HistoryConfig['maxChanges'];
  readonly changeWeight: HistoryConfig['changeWeight'];
  readonly maxEntries: number | undefined;
  readonly shouldCoalesce: HistoryConfig['shouldCoalesce'];
  readonly shouldRecord: HistoryConfig['shouldRecord'];
  readonly now: () => number;
}

const configFieldMap = {
  maxEntries: true,
  maxChanges: true,
  changeWeight: true,
  shouldCoalesce: true,
  shouldRecord: true,
  now: true,
} as const satisfies Record<keyof HistoryConfig, true>;

const configFields: ReadonlySet<PropertyKey> = new Set(Object.keys(configFieldMap));
const defaultNow = (): number => Date.now();

class CapturedHistoryConfig implements HistoryConfig {
  readonly maxChanges: HistoryConfig['maxChanges'];
  readonly changeWeight: HistoryConfig['changeWeight'];
  readonly maxEntries: HistoryConfig['maxEntries'];
  readonly shouldCoalesce: HistoryConfig['shouldCoalesce'];
  readonly shouldRecord: HistoryConfig['shouldRecord'];
  readonly now: HistoryConfig['now'];

  constructor(
    readonly invalidMessage: string | undefined,
    maxEntries: unknown,
    shouldCoalesce: unknown,
    shouldRecord: unknown,
    now: unknown,
    maxChanges?: unknown,
    changeWeight?: unknown,
  ) {
    this.maxChanges = maxChanges as HistoryConfig['maxChanges'];
    this.changeWeight = changeWeight as HistoryConfig['changeWeight'];
    this.maxEntries = maxEntries as HistoryConfig['maxEntries'];
    this.shouldCoalesce = shouldCoalesce as HistoryConfig['shouldCoalesce'];
    this.shouldRecord = shouldRecord as HistoryConfig['shouldRecord'];
    this.now = now as HistoryConfig['now'];
  }
}

export function captureHistoryConfig(config: HistoryConfig | undefined): HistoryConfig | undefined {
  if (config === undefined) return undefined;
  const input: unknown = config;
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    return new CapturedHistoryConfig('History config must be an object.', undefined, undefined, undefined, undefined);
  }
  for (const key of Reflect.ownKeys(input)) {
    if (!configFields.has(key)) {
      const message =
        typeof key === 'string' ? `Unknown History config field: ${key}.` : 'History config contains an unknown field.';
      return new CapturedHistoryConfig(message, undefined, undefined, undefined, undefined);
    }
  }
  const maxChanges: unknown = Reflect.get(input, 'maxChanges');
  const changeWeight: unknown = Reflect.get(input, 'changeWeight');
  const maxEntries: unknown = Reflect.get(input, 'maxEntries');
  const shouldCoalesce: unknown = Reflect.get(input, 'shouldCoalesce');
  const shouldRecord: unknown = Reflect.get(input, 'shouldRecord');
  const now: unknown = Reflect.get(input, 'now');
  return new CapturedHistoryConfig(undefined, maxEntries, shouldCoalesce, shouldRecord, now, maxChanges, changeWeight);
}

export function resolveHistoryConfig(config: HistoryConfig | undefined): EffectiveHistoryConfig {
  if (config === undefined) {
    return Object.freeze({
      maxEntries: undefined,
      maxChanges: undefined,
      changeWeight: undefined,
      shouldCoalesce: undefined,
      shouldRecord: undefined,
      now: defaultNow,
    });
  }
  const captured =
    config instanceof CapturedHistoryConfig ? config : (captureHistoryConfig(config) as CapturedHistoryConfig);
  if (captured.invalidMessage !== undefined) {
    throw new HistoryError('INVALID_CONFIG', captured.invalidMessage);
  }
  const { maxChanges, changeWeight } = captured;
  if (maxChanges !== undefined && (!Number.isSafeInteger(maxChanges) || maxChanges < 1)) {
    throw new HistoryError('INVALID_CONFIG', 'History maxChanges must be a positive safe integer.');
  }
  if (changeWeight !== undefined && typeof changeWeight !== 'function') {
    throw new HistoryError('INVALID_CONFIG', 'History changeWeight must be a function.');
  }
  const maxEntries: unknown = captured.maxEntries;
  if (
    maxEntries !== undefined &&
    (typeof maxEntries !== 'number' || !Number.isSafeInteger(maxEntries) || maxEntries < 1)
  ) {
    throw new HistoryError('INVALID_CONFIG', 'History maxEntries must be a positive safe integer.');
  }
  const shouldCoalesce: unknown = captured.shouldCoalesce;
  if (shouldCoalesce !== undefined && typeof shouldCoalesce !== 'function') {
    throw new HistoryError('INVALID_CONFIG', 'History shouldCoalesce must be a function.');
  }
  const shouldRecord: unknown = captured.shouldRecord;
  if (shouldRecord !== undefined && typeof shouldRecord !== 'function') {
    throw new HistoryError('INVALID_CONFIG', 'History shouldRecord must be a function.');
  }
  const now: unknown = captured.now;
  if (now !== undefined && typeof now !== 'function') {
    throw new HistoryError('INVALID_CONFIG', 'History now must be a function.');
  }
  return Object.freeze({
    maxEntries,
    maxChanges,
    changeWeight,
    shouldCoalesce: shouldCoalesce as HistoryConfig['shouldCoalesce'],
    shouldRecord: shouldRecord as HistoryConfig['shouldRecord'],
    now: (now as (() => number) | undefined) ?? defaultNow,
  });
}
