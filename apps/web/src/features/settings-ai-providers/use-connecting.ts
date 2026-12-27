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
    const saved = items.find(({ id }) => id === connect);
    // A login that stopped working opens straight at its sign-in, as Reconnect does.
    const dead = saved !== undefined && 'sign_in_required_since' in saved;
    const connected = saved?.state === 'connected' && !dead;
    return canManage && provider !== undefined && !connected
      ? { provider, reconnect: dead }
      : undefined;
  });
  const closeConnect = useCallback(() => {
    setConnecting(undefined);
    void navigate({ search: {}, replace: true });
  }, [navigate]);
  return { connecting, setConnecting, closeConnect };
};
