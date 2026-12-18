export type EdgeRoutingErrorCode = 'INVALID_ROUTE_INPUT' | 'NON_FINITE_ROUTE';

export class EdgeRoutingError extends Error {
  readonly code: EdgeRoutingErrorCode;
  readonly details?: Readonly<Record<string, unknown>>;

  constructor(code: EdgeRoutingErrorCode, message: string, details?: Readonly<Record<string, unknown>>) {
    super(message);
    this.name = 'EdgeRoutingError';
    this.code = code;
    this.details = details ? Object.freeze({ ...details }) : undefined;
  }
}
