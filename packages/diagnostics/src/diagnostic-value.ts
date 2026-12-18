export type DiagnosticValue =
  null | boolean | number | string | readonly DiagnosticValue[] | Readonly<{ [key: string]: DiagnosticValue }>;

export type DiagnosticAttributes = Readonly<Record<string, DiagnosticValue>>;
export type NonFiniteNumberDescription = 'nan' | 'positive-infinity' | 'negative-infinity';

export function describeNonFiniteNumber(value: number): NonFiniteNumberDescription {
  if (Number.isNaN(value)) return 'nan';
  if (value === Number.POSITIVE_INFINITY) return 'positive-infinity';
  if (value === Number.NEGATIVE_INFINITY) return 'negative-infinity';
  throw new RangeError(`Expected a non-finite number; received ${String(value)}.`);
}

export class DiagnosticValueError extends TypeError {
  override readonly name = 'DiagnosticValueError';

  constructor(
    message: string,
    readonly details: DiagnosticAttributes,
  ) {
    super(message);
    this.details = Object.freeze({ ...details });
  }
}

export function normalizeDiagnosticAttributes<Attributes extends DiagnosticAttributes>(
  attributes: Attributes,
): Attributes {
  return normalizeDiagnosticRecord(attributes, 'attributes') as Attributes;
}

export function copyAndFreezeDiagnosticDetails<Attributes extends DiagnosticAttributes>(
  attributes: Attributes,
): Attributes {
  return normalizeDiagnosticRecord(attributes, 'details') as Attributes;
}

function normalizeDiagnosticRecord(value: unknown, path: 'attributes' | 'details'): DiagnosticAttributes {
  const isArray = Array.isArray(value);
  if (typeof value !== 'object' || value === null || isArray) {
    const received = isArray ? 'Array' : value === null ? 'null' : typeof value;
    const details: DiagnosticAttributes = isArray
      ? { path, issue: 'NON_PLAIN_OBJECT', receivedClass: 'Array' }
      : { path, issue: 'NON_PLAIN_OBJECT', receivedType: received };
    throw new DiagnosticValueError(
      `Diagnostic value at ${path} must be a plain record; received ${received}.`,
      details,
    );
  }
  return copyAndFreezeDiagnosticValue(value, path, new Map()) as DiagnosticAttributes;
}

function copyAndFreezeDiagnosticValue(value: unknown, path: string, ancestors: Map<object, string>): DiagnosticValue {
  if (typeof value === 'object' && value !== null) {
    const firstPath = ancestors.get(value);
    if (firstPath) {
      throw new DiagnosticValueError(`Diagnostic value at ${path} must not be circular; first seen at ${firstPath}.`, {
        path,
        issue: 'CIRCULAR',
        firstPath,
      });
    }
    ancestors.set(value, path);
    try {
      const ownSymbols = Object.getOwnPropertySymbols(value);
      if (ownSymbols.length > 0) {
        const symbolKey = ownSymbols[0]!;
        throw new DiagnosticValueError(
          `Diagnostic value at ${path} must use string keys; received ${String(symbolKey)}.`,
          { path, issue: 'SYMBOL_KEY', receivedKey: String(symbolKey) },
        );
      }
      if (Array.isArray(value)) {
        const copy = Array.from<DiagnosticValue>({ length: value.length });
        for (let index = 0; index < copy.length; index += 1) {
          const descriptor = getPropertyDescriptor(value, index);
          if (!descriptor) {
            delete copy[index];
            continue;
          }
          const propertyPath = `${path}[${index}]`;
          if (!('value' in descriptor)) {
            throw new DiagnosticValueError(
              `Diagnostic value at ${propertyPath} must use a data property; received accessor.`,
              { path: propertyPath, issue: 'ACCESSOR_PROPERTY' },
            );
          }
          copy[index] = copyAndFreezeDiagnosticValue(descriptor.value, propertyPath, ancestors);
        }
        return Object.freeze(copy);
      }
      const prototype = Object.getPrototypeOf(value);
      if (prototype !== Object.prototype && prototype !== null) {
        const constructorName = describeNonPlainPrototype(prototype);
        throw new DiagnosticValueError(
          `Diagnostic value at ${path} must be a plain record; received ${constructorName}.`,
          { path, issue: 'NON_PLAIN_OBJECT', receivedClass: constructorName },
        );
      }
      return Object.freeze(
        Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((key) => {
              const propertyPath = `${path}.${key}`;
              const descriptor = Object.getOwnPropertyDescriptor(value, key);
              if (!descriptor || !('value' in descriptor)) {
                throw new DiagnosticValueError(
                  `Diagnostic value at ${propertyPath} must use a data property; received accessor.`,
                  { path: propertyPath, issue: 'ACCESSOR_PROPERTY' },
                );
              }
              return [key, copyAndFreezeDiagnosticValue(descriptor.value, propertyPath, ancestors)];
            }),
        ),
      );
    } finally {
      ancestors.delete(value);
    }
  }
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return value;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new DiagnosticValueError(`Diagnostic value at ${path} must be finite; received ${String(value)}.`, {
        path,
        issue: 'NON_FINITE_NUMBER',
        receivedNumber: describeNonFiniteNumber(value),
      });
    }
    return Object.is(value, -0) ? 0 : value;
  }
  throw new DiagnosticValueError(`Diagnostic value at ${path} must be JSON-safe; received ${typeof value}.`, {
    path,
    issue: 'UNSAFE_TYPE',
    receivedType: typeof value,
  });
}

function isObjectLike(value: unknown): value is object {
  return (typeof value === 'object' || typeof value === 'function') && value !== null;
}

function getPropertyDescriptor(target: object, key: PropertyKey): PropertyDescriptor | undefined {
  const ownDescriptor = Object.getOwnPropertyDescriptor(target, key);
  if (ownDescriptor) return ownDescriptor;
  const seen = new Set<object>([target]);
  for (
    let owner: object | null = Object.getPrototypeOf(target);
    owner !== null && !seen.has(owner);
    owner = Object.getPrototypeOf(owner)
  ) {
    seen.add(owner);
    const descriptor = Object.getOwnPropertyDescriptor(owner, key);
    if (descriptor) return descriptor;
  }
  return undefined;
}

function describeNonPlainPrototype(prototype: unknown): string {
  if (!isObjectLike(prototype)) return 'object';
  const constructorDescriptor = getPropertyDescriptor(prototype, 'constructor');
  if (!constructorDescriptor || !('value' in constructorDescriptor)) return 'object';
  const constructorValue: unknown = constructorDescriptor.value;
  if (!isObjectLike(constructorValue)) return 'object';
  const nameDescriptor = getPropertyDescriptor(constructorValue, 'name');
  return nameDescriptor &&
    'value' in nameDescriptor &&
    typeof nameDescriptor.value === 'string' &&
    nameDescriptor.value.length > 0
    ? nameDescriptor.value
    : 'object';
}
