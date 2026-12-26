import { Badge, Button, ErrorLine } from '@malmhq/design-system';
import { ArrowSquareOutIcon, ClockIcon } from '@phosphor-icons/react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouteContext } from '@tanstack/react-router';
import { useSyncExternalStore } from 'react';

import type { Provider } from '#/features/settings-ai-providers/providers';
import { createFetchApiClient, aiProvidersQuery } from '#/lib/api-client';
import { errorMessage } from '#/lib/error-message';

// Nothing is kept: each sign-in asks for its own code.
const once = {
  gcTime: 0,
  staleTime: Number.POSITIVE_INFINITY,
  retry: false,
  refetchOnReconnect: false,
  refetchOnWindowFocus: false,
} as const;

type Service = NonNullable<Provider['signIn']>;

// The tab a click opened, blank until the provider's address is known.
let blankTab: Window | null = null;

export const closeSignInTab = () => {
  blankTab?.close();
  blankTab = null;
};

/** Call inside the click that starts a sign-in: a tab opened any later is blocked as a popup. */
export const openSignInTab = () => {
  closeSignInTab();
  blankTab = window.open('', '_blank');
  if (blankTab !== null) {
    blankTab.opener = null;
  }
};

/** Sends the blank tab to the address `start` answers with, or closes it if it fails. */
const inSignInTab = async <Started extends { verification_uri: string }>(
  start: () => Promise<Started>,
) => {
  try {
    const started = await start();
    // The person may have closed it already, which leaves it no document to use.
    if (blankTab !== null && !blankTab.closed) {
      // A link followed inside the tab is the one way to send no referrer from here.
      const link = blankTab.document.createElement('a');
      link.href = started.verification_uri;
      link.rel = 'noreferrer';
      blankTab.document.body.append(link);
      link.click();
    }
    blankTab = null;
    return started;
  } catch (error) {
    closeSignInTab();
    throw error;
  }
};

const useStart = (plan: Service['plan'] | undefined) => {
  const { apiAddress, organizationId } = useRouteContext({ from: '/_authenticated/settings' });
  return useQuery({
    ...once,
    queryKey: ['plan-sign-in', organizationId, plan],
    enabled: plan !== undefined,
    // Runs once per sign-in, so the tab is sent once.
    queryFn: async () =>
      await inSignInTab(async () => {
        const { data, error } = await createFetchApiClient(apiAddress).POST(
          '/v1/orgs/{orgId}/plan-sign-ins',
          {
            params: { path: { orgId: organizationId } },
            body: { plan: plan ?? 'opencode-go-plan' },
          },
        );
        if (data === undefined) {
          throw new Error(errorMessage(error));
        }
        return data;
      }),
  });
};

/** Asks the API, as often as it allows, until the provider has answered. */
const useCheck = (enabled: boolean, signIn: ReturnType<typeof useStart>['data']) => {
  const { api, apiAddress, organizationId } = useRouteContext({
    from: '/_authenticated/settings',
  });
  const queryClient = useQueryClient();
  return useQuery({
    ...once,
    queryKey: ['plan-sign-in-check', signIn?.id],
    enabled: enabled && signIn !== undefined,
    // The person is on OpenCode's page meanwhile, so this tab is in the background.
    refetchIntervalInBackground: true,
    refetchInterval: ({ state }) =>
      state.data !== undefined && state.data.status !== 'pending'
        ? false
        : (state.data?.interval_seconds ?? signIn?.interval_seconds ?? 5) * 1000,
    queryFn: async () => {
      const { data, error, response } = await createFetchApiClient(apiAddress).POST(
        '/v1/orgs/{orgId}/plan-sign-ins/{signInId}/check',
        { params: { path: { orgId: organizationId, signInId: signIn?.id ?? '' } } },
      );
      // The sign-in is over: finished or replaced elsewhere, so there is nothing left to ask.
      const gone = response.status === 404;
      if (data === undefined && !gone) {
        throw new Error(errorMessage(error));
      }
      if (gone || data?.status === 'approved') {
        await queryClient.invalidateQueries({
          queryKey: aiProvidersQuery(api, organizationId).queryKey,
        });
      }
      return data ?? { status: 'expired' as const, interval_seconds: 1 };
    },
  });
};

/** Starts a sign-in to `plan` while one is given, then waits for the provider's answer. */
export const usePlanSignIn = (plan: Service['plan'] | undefined) => {
  const start = useStart(plan);
  const check = useCheck(plan !== undefined, start.data);
  return {
    signIn: start.data,
    status: check.data?.status,
    error: (start.error ?? check.error)?.message,
  };
};

const everySecond = (tick: () => void) => {
  const timer = setInterval(tick, 1000);
  return () => {
    clearInterval(timer);
  };
};
const currentSecond = () => Math.floor(Date.now() / 1000);

/** Whole seconds until `iso`, counted down while mounted. */
const useSecondsLeft = (iso: string) =>
  Math.max(
    0,
    Math.floor(Date.parse(iso) / 1000) - useSyncExternalStore(everySecond, currentSecond),
  );

type SignIn = ReturnType<typeof usePlanSignIn>;

const Code = ({
  signIn,
  status,
  service,
}: {
  signIn: NonNullable<SignIn['signIn']>;
  status: SignIn['status'];
  service: Service;
}) => {
  const left = useSecondsLeft(signIn.expires_at);
  const { host, pathname } = new URL(signIn.verification_uri);
  if (status === 'denied') {
    return <ErrorLine>{`${service.service} refused the sign-in.`}</ErrorLine>;
  }
  if (status === 'expired' || (status !== 'approved' && left === 0)) {
    return <ErrorLine>The code expired.</ErrorLine>;
  }
  return (
    <>
      <div className="flex flex-col gap-1.5 rounded-inset bg-muted p-4">
        <span className="text-xs text-muted-foreground">Your code</span>
        <span className="font-mono text-2xl leading-code tracking-code text-foreground-strong">
          {signIn.user_code}
        </span>
      </div>
      <Button asChild variant="surface" size="sm" className="self-start">
        <a href={signIn.verification_uri} target="_blank" rel="noreferrer">
          {service.mark}
          Open {host}
          {pathname}
          <ArrowSquareOutIcon aria-hidden />
        </a>
      </Button>
      <span className="self-start">
        <Badge variant="chip">
          <ClockIcon aria-hidden />
          Code expires in {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}
        </Badge>
      </span>
    </>
  );
};

/** The code, the link to the provider's own page and how long the code lasts. */
export const PlanSignIn = ({ signIn, status, error, service }: SignIn & { service: Service }) => {
  const { apiAddress } = useRouteContext({ from: '/_authenticated/settings' });
  return (
    <div className="flex flex-col gap-4">
      {/* A device code can be phished: say what approving it connects, and to which server. */}
      <p className="text-sm text-muted-foreground">
        Connects your {service.label} plan to {new URL(apiAddress).host}
      </p>
      {signIn === undefined ? null : <Code signIn={signIn} status={status} service={service} />}
      {signIn === undefined && error === undefined ? (
        <p className="text-sm text-muted-foreground">Starting sign-in…</p>
      ) : null}
      {error === undefined ? null : <ErrorLine>{error}</ErrorLine>}
    </div>
  );
};
