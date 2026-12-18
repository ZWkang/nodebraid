import { NodeBraidError, type DiagnosticAttributes } from '@nodebraid/diagnostics';

export type Canvas2dRendererErrorCode =
  | 'INVALID_CONFIG'
  | 'INVALID_TARGET'
  | 'TARGET_OCCUPIED'
  | 'TARGET_UNAVAILABLE'
  | 'CONTEXT_UNAVAILABLE'
  | 'INVALID_EDGE_PRESENTATION';

export class Canvas2dRendererError extends NodeBraidError<'renderer.canvas2d', Canvas2dRendererErrorCode> {
  override readonly name = 'Canvas2dRendererError';

  constructor(
    code: Canvas2dRendererErrorCode,
    message: string,
    details: DiagnosticAttributes = {},
    options?: Readonly<{ cause?: unknown }>,
  ) {
    super('renderer.canvas2d', code, message, { details, cause: options?.cause });
  }
}
