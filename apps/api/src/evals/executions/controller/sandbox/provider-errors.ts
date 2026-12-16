import { ControllerOperationError } from '../diagnostics.ts';

export const sandboxProviderUnreachable = (message: string, options?: ErrorOptions) =>
  new ControllerOperationError('SANDBOX_PROVIDER_UNREACHABLE', message, options);

export const sandboxProviderKeyRejected = (
  message = 'The sandbox provider rejected the organization’s sandbox key.',
  options?: ErrorOptions,
) => new ControllerOperationError('SANDBOX_PROVIDER_KEY_REJECTED', message, options);
