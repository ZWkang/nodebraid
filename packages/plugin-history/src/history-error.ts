import { NodeBraidError, type DiagnosticAttributes } from '@nodebraid/diagnostics';

export type HistoryErrorCode =
  | 'UNDO_EMPTY'
  | 'REDO_EMPTY'
  | 'HISTORY_BUSY'
  | 'HISTORY_NOT_CAUGHT_UP'
  | 'HISTORY_GROUP_ACTIVE'
  | 'INVALID_CONFIG'
  | 'CONTRACT_VIOLATION'
  | 'SERVICE_DISPOSED';

export class HistoryError extends NodeBraidError<'plugin.history', HistoryErrorCode> {
  override readonly name = 'HistoryError';

  constructor(
    code: HistoryErrorCode,
    message: string,
    details: DiagnosticAttributes = {},
    options?: Readonly<{ cause?: unknown }>,
  ) {
    super('plugin.history', code, message, { details, cause: options?.cause });
  }
}
