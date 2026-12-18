import { NodeBraidError, type DiagnosticAttributes } from '@nodebraid/diagnostics';

export type GroupingErrorCode = 'INVALID_INPUT' | 'STALE_TARGET' | 'TARGET_CONFLICT' | 'CYCLE_DETECTED';

export class GroupingError extends NodeBraidError<'plugin.grouping', GroupingErrorCode> {
  override readonly name = 'GroupingError';

  constructor(code: GroupingErrorCode, message: string, details: DiagnosticAttributes = {}) {
    super('plugin.grouping', code, message, { details });
  }
}
