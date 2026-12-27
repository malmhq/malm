import { getRouteApi } from '@tanstack/react-router';
import { useCallback, useState } from 'react';

import { offered } from '#/features/settings-ai-providers/providers';
import type { Provider } from '#/features/settings-ai-providers/providers';
import type { components } from '#/lib/api-schema.gen';

const routeApi = getRouteApi('/_authenticated/settings/ai-providers');

/** The dialog Connect opened, or the one the address asked for and may still open. */
export const useConnecting = (
  {
    claude_sign_in: claudeSignIn,
    items,
  }: { claude_sign_in: boolean; items: components['schemas']['aiProvider'][] },
  canManage: boolean,
) => {
  const { connect } = routeApi.useSearch();
  const navigate = routeApi.useNavigate();
  const [connecting, setConnecting] = useState<
    { provider: Provider; reconnect: boolean } | undefined
  >(() => {
    const provider = offered(claudeSignIn).find(({ id }) => id === connect);
    const connected = items.some(({ id, state }) => id === connect && state === 'connected');
    return canManage && provider !== undefined && !connected
      ? { provider, reconnect: false }
      : undefined;
  });
  const closeConnect = useCallback(() => {
    setConnecting(undefined);
    void navigate({ search: {}, replace: true });
  }, [navigate]);
  return { connecting, setConnecting, closeConnect };
};
