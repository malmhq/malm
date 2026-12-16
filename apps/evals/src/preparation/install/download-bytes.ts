import { EvaluationError } from '../../execution/errors.ts';
import { sourceErrors } from '../source-errors.ts';
const redirectStatuses = new Set([301, 302, 303, 307, 308]);

const fetchRelease = async (url: URL) =>
  fetch(url, { redirect: 'manual' }).catch(() => {
    throw new EvaluationError(sourceErrors.executableHostUnreachable());
  });

const redirectTarget = async (response: Response, url: URL) => {
  await response.body?.cancel();
  const location = response.headers.get('location');
  if (!location) {
    throw new EvaluationError(sourceErrors.downloadRedirectMissing());
  }
  return new URL(location, url);
};

/** Public HTTPS download with redirects, never accepting credentials or a downgrade. */
export const downloadBytes = async (sourceUrl: string): Promise<Buffer> => {
  let url = new URL(sourceUrl);
  for (let redirects = 0; redirects <= 5; redirects += 1) {
    if (url.protocol !== 'https:' || url.username || url.password) {
      throw new EvaluationError(sourceErrors.downloadUrlInsecure());
    }
    const response = await fetchRelease(url);
    if (redirectStatuses.has(response.status)) {
      url = await redirectTarget(response, url);
      continue;
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new EvaluationError(sourceErrors.downloadHttpStatus(response.status));
    }
    return Buffer.from(await response.arrayBuffer());
  }
  throw new EvaluationError(sourceErrors.downloadTooManyRedirects());
};
