import { NodeBraidError, type DiagnosticAttributes } from '@nodebraid/diagnostics';

export type CanvasDocumentErrorCode =
  'INVALID_DOCUMENT' | 'UNSUPPORTED_VERSION' | 'DATA_FORMAT_MISMATCH' | 'INVALID_CODEC' | 'INVALID_MIGRATION';

export class CanvasDocumentError extends NodeBraidError<'document', CanvasDocumentErrorCode> {
  override readonly name = 'CanvasDocumentError';

  constructor(
    code: CanvasDocumentErrorCode,
    message: string,
    details: DiagnosticAttributes = {},
    options?: Readonly<{ cause?: unknown }>,
  ) {
    const cause = options?.cause;
    super('document', code, message, { details, cause });
  }
}
