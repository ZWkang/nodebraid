import { NodeBraidError, type DiagnosticAttributes } from '@nodebraid/diagnostics';

export type InteractionErrorCode =
  | 'INVALID_CONFIG'
  | 'CONNECTION_REJECTED'
  | 'INVALID_CONNECTION_DECISION'
  | 'CONNECTION_FEEDBACK_DISPOSED'
  | 'INVALID_MOVE'
  | 'INVALID_RESIZE'
  | 'INVALID_WAYPOINTS'
  | 'INVALID_CONNECTION'
  | 'INVALID_DELETE'
  | 'INVALID_SHORTCUT'
  | 'SHORTCUT_ALREADY_REGISTERED'
  | 'SHORTCUT_DISPOSED'
  | 'INVALID_NODE_PLACEMENT'
  | 'PLACEMENT_BUSY'
  | 'PLACEMENT_DISPOSED'
  | 'INVALID_GRID_SNAP'
  | 'GRID_SNAP_DISPOSED'
  | 'INVALID_ALIGNMENT_SNAP'
  | 'ALIGNMENT_SNAP_DISPOSED'
  | 'INVALID_INTERACTION_MODE'
  | 'INTERACTION_MODE_DISPOSED'
  | 'READ_ONLY'
  | 'HOVER_DISPOSED'
  | 'INVALID_TOOL'
  | 'RESERVED_TOOL_ID'
  | 'TOOL_ALREADY_REGISTERED'
  | 'TOOL_NOT_FOUND'
  | 'TOOL_INACTIVE'
  | 'TOOL_DISPOSED'
  | 'STALE_GESTURE'
  | 'STALE_SELECTION';

export class InteractionError extends NodeBraidError<'interaction', InteractionErrorCode> {
  override readonly name = 'InteractionError';

  constructor(code: InteractionErrorCode, message: string, details: DiagnosticAttributes = {}) {
    super('interaction', code, message, { details });
  }
}
