import { NodeBraidError, type DiagnosticAttributes } from '@nodebraid/diagnostics';

export type ArrangeErrorCode = 'INVALID_CONFIG' | 'INVALID_INPUT' | 'READ_ONLY';

export class ArrangeError extends NodeBraidError<'plugin.arrange', ArrangeErrorCode> {
  override readonly name = 'ArrangeError';

  constructor(
    code: ArrangeErrorCode,
    message: string,
    details: DiagnosticAttributes = {},
    options?: Readonly<{ cause?: unknown }>,
  ) {
    super('plugin.arrange', code, message, { details, cause: options?.cause });
  }
}
