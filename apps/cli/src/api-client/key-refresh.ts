/** Device sign-ins register how to replace a spent access token, keyed by the key loadAccount returned. */
const keyRefreshers = new Map<string, (spent: string, signal?: AbortSignal) => Promise<string>>();
const replacedKeys = new Map<string, string>();
const pendingRefreshes = new Map<string, Promise<string>>();

export const registerKeyRefresh = (
  key: string,
  refresh: (spent: string, signal?: AbortSignal) => Promise<string>,
) => {
  keyRefreshers.set(key, refresh);
};

/** The access key to send now for a key loadAccount returned, after any refresh. */
export const currentApiKey = (key: string) => replacedKeys.get(key) ?? key;

export const hasKeyRefresh = (key: string) => keyRefreshers.has(key);

/** One refresh per spent key: parallel 401s share it, later ones use its result. */
export const refreshSpentKey = async (key: string, active: string, signal?: AbortSignal) => {
  const refresh = keyRefreshers.get(key);
  if (refresh && currentApiKey(key) === active) {
    let pending = pendingRefreshes.get(key);
    if (!pending) {
      pending = refresh(active.slice('oauth:'.length), signal).finally(() =>
        pendingRefreshes.delete(key),
      );
      pendingRefreshes.set(key, pending);
    }
    replacedKeys.set(key, await pending);
  }
  return currentApiKey(key);
};
