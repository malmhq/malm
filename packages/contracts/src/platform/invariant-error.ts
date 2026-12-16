/** A bug in Malm, not a user-fixable failure: a caller broke a documented precondition. */
export class InvariantError extends Error {
  readonly code = 'INTERNAL_INVARIANT';
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'InvariantError';
  }
}
