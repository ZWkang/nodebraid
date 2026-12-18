import { NodeBraidError } from './nodebraid-error';
import type { DiagnosticAttributes, DiagnosticValue } from './diagnostic-value';

interface DiagnosticErrorBase {
  readonly name: string;
  readonly message: string;
  readonly stack?: string;
  readonly cause?: DiagnosticErrorDescription;
}

export interface NodeBraidErrorDescription extends DiagnosticErrorBase {
  readonly kind: 'nodebraid';
  readonly domain: string;
  readonly code: string;
  readonly details: DiagnosticAttributes;
}

export interface NativeErrorDescription extends DiagnosticErrorBase {
  readonly kind: 'error';
}

export interface AggregateErrorDescription extends DiagnosticErrorBase {
  readonly kind: 'aggregate';
  readonly errors: readonly DiagnosticErrorDescription[];
}

export interface UnknownErrorDescription {
  readonly kind: 'unknown';
  readonly type: string;
  readonly value?: DiagnosticValue;
}

export interface CircularErrorDescription {
  readonly kind: 'circular';
  readonly reference: string;
}

export type DiagnosticErrorDescription =
  | NodeBraidErrorDescription
  | AggregateErrorDescription
  | NativeErrorDescription
  | UnknownErrorDescription
  | CircularErrorDescription;

export function describeError(error: unknown): DiagnosticErrorDescription {
  return describeErrorAtPath(error, '$', new Map());
}

function describeErrorAtPath(error: unknown, path: string, ancestors: Map<object, string>): DiagnosticErrorDescription {
  if (error === null) return Object.freeze({ kind: 'unknown', type: 'null', value: null });
  if (typeof error !== 'object') {
    if (
      typeof error === 'string' ||
      typeof error === 'boolean' ||
      (typeof error === 'number' && Number.isFinite(error))
    ) {
      return Object.freeze({ kind: 'unknown', type: typeof error, value: error });
    }
    return Object.freeze({ kind: 'unknown', type: typeof error });
  }
  const firstPath = ancestors.get(error);
  if (firstPath) return Object.freeze({ kind: 'circular', reference: firstPath });
  ancestors.set(error, path);
  try {
    if (error instanceof AggregateError) {
      const name = error.name;
      const message = error.message;
      const stack = error.stack;
      const errors = describeAggregateMembers(error.errors, `${path}.errors`, ancestors);
      const cause = error.cause;
      return Object.freeze({
        kind: 'aggregate',
        name,
        message,
        ...(typeof stack === 'string' ? { stack } : {}),
        errors,
        ...(cause === undefined ? {} : { cause: describeErrorAtPath(cause, `${path}.cause`, ancestors) }),
      });
    }
    if (error instanceof NodeBraidError) {
      const name = error.name;
      const message = error.message;
      const stack = error.stack;
      const domain = error.domain;
      const code = error.code;
      const details = error.details;
      const cause = error.cause;
      return Object.freeze({
        kind: 'nodebraid',
        name,
        message,
        ...(typeof stack === 'string' ? { stack } : {}),
        domain,
        code,
        details,
        ...(cause === undefined ? {} : { cause: describeErrorAtPath(cause, `${path}.cause`, ancestors) }),
      });
    }
    if (error instanceof Error) {
      const name = error.name;
      const message = error.message;
      const stack = error.stack;
      const cause = error.cause;
      return Object.freeze({
        kind: 'error',
        name,
        message,
        ...(typeof stack === 'string' ? { stack } : {}),
        ...(cause === undefined ? {} : { cause: describeErrorAtPath(cause, `${path}.cause`, ancestors) }),
      });
    }
    return Object.freeze({ kind: 'unknown', type: typeof error });
  } finally {
    ancestors.delete(error);
  }
}

function describeAggregateMembers(
  errors: unknown,
  path: string,
  ancestors: Map<object, string>,
): readonly DiagnosticErrorDescription[] {
  if (!Array.isArray(errors)) throw new TypeError('AggregateError.errors must be an array.');
  const descriptions = Array.from<DiagnosticErrorDescription>({ length: errors.length });
  for (let index = 0; index < descriptions.length; index += 1) {
    if (index in errors) {
      descriptions[index] = describeErrorAtPath(errors[index], `${path}[${index}]`, ancestors);
    } else {
      delete descriptions[index];
    }
  }
  return Object.freeze(descriptions);
}
