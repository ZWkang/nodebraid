import { NodeBraidError } from '@nodebraid/diagnostics';

export type ValidationErrorCode =
  | 'INVALID_RULE'
  | 'INVALID_SUBSCRIBER'
  | 'RULE_ALREADY_REGISTERED'
  | 'INVALID_FINDING'
  | 'ASYNC_RULE_UNSUPPORTED'
  | 'SERVICE_DISPOSED';

export class ValidationError extends NodeBraidError<'plugin.validation', ValidationErrorCode> {
  override readonly name = 'ValidationError';

  constructor(
    code: ValidationErrorCode,
    message: string,
    details: Readonly<Record<string, string | number | boolean | null>> = {},
    options?: Readonly<{ cause?: unknown }>,
  ) {
    super('plugin.validation', code, message, { details, cause: options?.cause });
  }
}
