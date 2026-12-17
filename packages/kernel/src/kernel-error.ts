import { NodeBraidError, type DiagnosticAttributes } from '@nodebraid/diagnostics';

export type KernelErrorCode =
  | 'INVALID_ID'
  | 'ENTITY_NOT_FOUND'
  | 'ENTITY_ALREADY_EXISTS'
  | 'ENTITY_ID_MISMATCH'
  | 'INVALID_GRAPH'
  | 'ASYNC_TRANSACTION'
  | 'TRANSACTION_REENTRANT'
  | 'TRANSACTION_CLOSED'
  | 'CHANGE_SET_CONFLICT'
  | 'INVALID_CHANGE_SET'
  | 'REVISION_OVERFLOW'
  | 'INVALID_QUERY_RECT';

/** Structural Kernel failures use stable codes; callback failures are deliberately left untouched. */
export class KernelError extends NodeBraidError<'kernel', KernelErrorCode> {
  override readonly name = 'KernelError';

  constructor(
    code: KernelErrorCode,
    message: string,
    details: DiagnosticAttributes = {},
    options?: Readonly<{ cause?: unknown }>,
  ) {
    super('kernel', code, message, { details, cause: options?.cause });
  }
}

export function describeValueType(value: unknown): string {
  return value === null ? 'null' : typeof value;
}

export function throwEntityNotFound(entity: 'node' | 'edge', id: unknown): never {
  const label = entity === 'node' ? 'Node' : 'Edge';
  if (typeof id !== 'string') {
    throw new KernelError(
      'ENTITY_NOT_FOUND',
      `${label} does not exist.`,
      Object.freeze({ entity, receivedType: describeValueType(id) }),
    );
  }
  throw new KernelError('ENTITY_NOT_FOUND', `${label} "${id}" does not exist.`, Object.freeze({ entity, id }));
}
