/** A preparation step refused or failed before it could report a candidate. */
export class PreparationPodError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(`${code}: ${message}`);
    this.name = 'PreparationPodError';
    this.code = code;
  }
}
