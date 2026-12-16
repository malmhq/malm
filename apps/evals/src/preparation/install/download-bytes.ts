const redirectStatuses = new Set([301, 302, 303, 307, 308]);

const fetchRelease = async (url: URL) =>
  fetch(url, { redirect: 'manual' }).catch(() => {
    throw new Error(
      'Could not reach the executable release host. Check the public HTTPS URL, network connection and certificate trust, then retry setup.',
    );
  });

const redirectTarget = async (response: Response, url: URL) => {
  await response.body?.cancel();
  const location = response.headers.get('location');
  if (!location) {
    throw new Error('The executable download redirected without a destination.');
  }
  return new URL(location, url);
};

/** Public HTTPS download with redirects, never accepting credentials or a downgrade. */
export const downloadBytes = async (sourceUrl: string): Promise<Buffer> => {
  let url = new URL(sourceUrl);
  for (let redirects = 0; redirects <= 5; redirects += 1) {
    if (url.protocol !== 'https:' || url.username || url.password) {
      throw new Error('Executable downloads require HTTPS URLs without embedded credentials.');
    }
    const response = await fetchRelease(url);
    if (redirectStatuses.has(response.status)) {
      url = await redirectTarget(response, url);
      continue;
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(
        `Executable download returned HTTP ${String(response.status)}. Check the public release URL and retry setup.`,
      );
    }
    return Buffer.from(await response.arrayBuffer());
  }
  throw new Error(
    'Executable download exceeded five redirects. Use a direct HTTPS release-asset URL.',
  );
};
