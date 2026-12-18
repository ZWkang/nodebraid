import { NodeBraidError, type DiagnosticAttributes } from '@nodebraid/diagnostics';

export type RendererErrorCode =
  | 'INVALID_DOCUMENT_UPDATE'
  | 'DOCUMENT_OUT_OF_SYNC'
  | 'INVALID_SESSION_SNAPSHOT'
  | 'INVALID_INTERACTION_PROJECTION'
  | 'INTERACTION_OUT_OF_SYNC'
  | 'INVALID_DECORATION_SNAPSHOT'
  | 'INVALID_SCREEN_POINT'
  | 'INVALID_OVERLAY_TARGET'
  | 'INVALID_INPUT_SUBSCRIBER'
  | 'INVALID_PROJECTION_SUBSCRIBER'
  | 'INVALID_INPUT_DISPOSITION'
  | 'INVALID_POINTER'
  | 'INVALID_CURSOR'
  | 'RENDERER_DISPOSED';

export class RendererError extends NodeBraidError<'renderer', RendererErrorCode> {
  override readonly name = 'RendererError';

  constructor(
    code: RendererErrorCode,
    message: string,
    details: DiagnosticAttributes = {},
    options?: Readonly<{ cause?: unknown }>,
  ) {
    super('renderer', code, message, { details, cause: options?.cause });
  }
}
