// Input arrays must not control validation through map, iterator or species hooks.
export function mapArrayValues<Value>(
  values: readonly unknown[],
  project: (value: unknown) => Value,
  onInvalidLength: () => never,
): Value[] {
  const length = coerceArrayLength(values.length, onInvalidLength);
  const mapped: Value[] = [];
  for (const index of Array.prototype.keys.call({ length })) {
    mapped.push(project(values[index]));
  }
  return mapped;
}

function coerceArrayLength(rawLength: unknown, onInvalidLength: () => never): number {
  const primitive = toNumericPrimitive(rawLength, onInvalidLength);
  if (typeof primitive === 'bigint' || typeof primitive === 'symbol') {
    onInvalidLength();
  }
  return +(primitive as number);
}

function isObjectLike(value: unknown): value is object {
  return (typeof value === 'object' && value !== null) || typeof value === 'function';
}

function toNumericPrimitive(value: unknown, onInvalidLength: () => never): unknown {
  if (!isObjectLike(value)) return value;
  const record = value as Record<PropertyKey, unknown>;
  const exotic = record[Symbol.toPrimitive];
  if (exotic !== undefined && exotic !== null) {
    if (typeof exotic !== 'function') onInvalidLength();
    const result = Reflect.apply(exotic, value, ['number']);
    if (isObjectLike(result)) {
      onInvalidLength();
    }
    return result;
  }
  for (const methodName of ['valueOf', 'toString'] as const) {
    const method = record[methodName];
    if (typeof method === 'function') {
      const result = Reflect.apply(method, value, []);
      if (!isObjectLike(result)) {
        return result;
      }
    }
  }
  onInvalidLength();
}
