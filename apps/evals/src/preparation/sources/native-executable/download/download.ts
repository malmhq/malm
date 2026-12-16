import { EvaluationError } from '../../../../execution/errors.ts';
import { sourceErrors } from '../../../source-errors.ts';
import { resolveExecutableDestination } from './destination.ts';
import { requestExecutable } from './request.ts';

export const downloadHostedExecutable = async (
  source: string,
  parent: AbortSignal,
  protectedAddresses: readonly string[] = [],
) => {
  const signal = AbortSignal.any([parent, AbortSignal.timeout(60000)]);
  try {
    let url = new URL(source);
    for (let redirects = 0; redirects <= 5; redirects++) {
      const destination = await resolveExecutableDestination(url, signal, protectedAddresses);
      const response = await requestExecutable(url, destination, signal);
      if (response.location === null) {
        return response.bytes;
      }
      url = new URL(response.location, url);
    }
    throw new EvaluationError(sourceErrors.executableRedirectLimit());
  } catch (error) {
    if (error instanceof EvaluationError) {
      throw error;
    }
    throw new EvaluationError(sourceErrors.hostedDownloadFailed());
  }
};
