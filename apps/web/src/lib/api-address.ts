// Reads config.json for the API address. Missing file or address means the same origin.
export const loadApiAddress = async (): Promise<string> => {
  const response = await fetch('/config.json').catch(() => undefined);
  if (response?.ok !== true) {
    return window.location.origin;
  }
  const config = (await response.json().catch(() => undefined)) as { apiAddress?: unknown };
  return typeof config?.apiAddress === 'string' && config.apiAddress !== ''
    ? config.apiAddress
    : window.location.origin;
};
