import { PanelCard } from '@malmhq/design-system';

import { AuthPage } from '#/components/auth/auth-page';
import { redirectTarget } from '#/features/sign-in/redirect-target';

/** The dialogs `connect` hands to a person: the only places this link may lead. */
const handOffPages = new Set([
  '/settings/ai-providers',
  '/settings/sandboxes',
  '/settings/secrets',
]);

export const SigningIn = () => (
  <AuthPage>
    <PanelCard title="Signing you in…" />
  </AuthPage>
);

/**
 * Trades the one-time token `malm` put after the `#` for a session, then leaves for the page it
 * asked for. The fragment never reaches a server, and leaves the address before anything else.
 */
export const signInFromFragment = async (apiAddress: string) => {
  const fragment = new URLSearchParams(window.location.hash.slice(1));
  window.history.replaceState(window.history.state, '', window.location.pathname);
  const asked = redirectTarget(fragment.get('to') ?? undefined, apiAddress);
  const to = handOffPages.has(asked.split('?')[0] ?? '') ? asked : '/evaluations';
  const token = fragment.get('token');
  const response =
    token === null
      ? null
      : await fetch(`${apiAddress}/api/auth/local-sign-in`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ token }),
        }).catch(() => null);
  // A used or expired link leaves the person at the password form, headed to the same page.
  window.location.replace(
    response?.ok === true ? to : `/sign-in?redirect=${encodeURIComponent(to)}`,
  );
};
