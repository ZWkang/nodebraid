import { copyAndFreezeDiagnosticDetails, type DiagnosticAttributes } from './diagnostic-value';

const emptyDetails = Object.freeze({});

export interface NodeBraidErrorOptions<Details extends DiagnosticAttributes> {
  readonly details?: Details;
  readonly cause?: unknown;
}

export abstract class NodeBraidError<
  Domain extends string,
  Code extends string,
  Details extends DiagnosticAttributes = DiagnosticAttributes,
> extends Error {
  readonly cause?: unknown;
  readonly details: Details;

  constructor(
    readonly domain: Domain,
    readonly code: Code,
    message: string,
    options: NodeBraidErrorOptions<Details> = {},
  ) {
    const cause = options.cause;
    super(message, cause === undefined ? undefined : { cause });
    this.cause = cause;
    const details = options.details;
    this.details = details === undefined ? (emptyDetails as Details) : copyAndFreezeDiagnosticDetails(details);
  }
}
