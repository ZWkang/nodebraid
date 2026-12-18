import { describeValueType } from './layout-error';

export function describeInputType(value: unknown): string {
  return Array.isArray(value) ? 'array' : describeValueType(value);
}

export function iterateSafely(value: unknown, onInvalidIterable: () => never, visit: (item: unknown) => void): void {
  if (!isObjectLike(value)) {
    throw onInvalidIterable();
  }
  const iteratorMethod = (value as { readonly [Symbol.iterator]?: unknown })[Symbol.iterator];
  if (typeof iteratorMethod !== 'function') {
    throw onInvalidIterable();
  }
  const iterator = Reflect.apply(iteratorMethod, value, []) as unknown;
  if (!isObjectLike(iterator)) {
    throw onInvalidIterable();
  }
  const nextMethod = (iterator as { readonly next?: unknown }).next;
  if (typeof nextMethod !== 'function') {
    throw onInvalidIterable();
  }
  while (true) {
    const step = Reflect.apply(nextMethod, iterator, []) as unknown;
    if (!isObjectLike(step)) {
      throw onInvalidIterable();
    }
    if ((step as { readonly done?: unknown }).done) break;
    const item = (step as { readonly value?: unknown }).value;
    try {
      visit(item);
    } catch (error) {
      closeIteratorSafely(iterator);
      throw error;
    }
  }
}

function closeIteratorSafely(iterator: unknown): void {
  try {
    const returnMethod = (iterator as { readonly return?: unknown }).return;
    if (typeof returnMethod === 'function') {
      Reflect.apply(returnMethod, iterator, []);
    }
  } catch {
    // Mirror ECMAScript IteratorClose: an abrupt loop-body error takes precedence over return() failure.
  }
}

function isObjectLike(value: unknown): boolean {
  return (typeof value === 'object' && value !== null) || typeof value === 'function';
}
