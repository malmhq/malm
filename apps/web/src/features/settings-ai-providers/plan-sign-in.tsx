import { Button } from '@malmhq/design-system';
import { ArrowSquareOutIcon, ClockIcon } from '@phosphor-icons/react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouteContext } from '@tanstack/react-router';
import { useSyncExternalStore } from 'react';

import { HeaderChip } from '#/components/page-header';
import { openCodeButtonMark } from '#/features/settings-ai-providers/provider-logos';
import { createFetchApiClient } from '#/lib/api-client';
import { shortErrorMessage } from '#/lib/error-message';

// Nothing is kept: each sign-in asks for its own code.
const once = {
  gcTime: 0,
  staleTime: Number.POSITIVE_INFINITY,
  retry: false,
  refetchOnReconnect: false,
  refetchOnWindowFocus: false,
} as const;

const useStart = (enabled: boolean) => {
  const { apiAddress, organizationId } = useRouteContext({ from: '/_authenticated/settings' });
  return useQuery({
    ...once,
    queryKey: ['opencode-go-sign-in', organizationId],
    enabled,
    queryFn: async () => {
      const { data, error } = await createFetchApiClient(apiAddress).POST(
        '/v1/orgs/{orgId}/opencode-go-sign-ins',
        { params: { path: { orgId: organizationId } } },
      );
      if (data === undefined) {
        throw new Error(shortErrorMessage(error));
      }
      return data;
    },
  });
};

/** Asks the API, as often as it allows, until OpenCode has answered. */
const useCheck = (enabled: boolean, signIn: ReturnType<typeof useStart>['data']) => {
  const { api, apiAddress, organizationId } = useRouteContext({
    from: '/_authenticated/settings',
  });
  const queryClient = useQueryClient();
  return useQuery({
    ...once,
    queryKey: ['opencode-go-sign-in-check', signIn?.id],
    enabled: enabled && signIn !== undefined,
    // The person is on OpenCode's page meanwhile, so this tab is in the background.
    refetchIntervalInBackground: true,
    refetchInterval: ({ state }) =>
      state.data !== undefined && state.data.status !== 'pending'
        ? false
        : (state.data?.interval_seconds ?? signIn?.interval_seconds ?? 5) * 1000,
    queryFn: async () => {
      const { data, error, response } = await createFetchApiClient(apiAddress).POST(
        '/v1/orgs/{orgId}/opencode-go-sign-ins/{signInId}/check',
        { params: { path: { orgId: organizationId, signInId: signIn?.id ?? '' } } },
      );
      // The sign-in is over: finished or replaced elsewhere, so there is nothing left to ask.
      const gone = response.status === 404;
      if (data === undefined && !gone) {
        throw new Error(shortErrorMessage(error));
      }
      if (gone || data?.status === 'approved') {
        await queryClient.invalidateQueries({
          queryKey: api.queryOptions('get', '/v1/orgs/{orgId}/secrets', {
            params: { path: { orgId: organizationId } },
          }).queryKey,
        });
      }
      return data ?? { status: 'expired' as const, interval_seconds: 1 };
    },
  });
};

/** Starts an OpenCode Go sign-in while `enabled`, then waits for OpenCode's answer. */
export const useOpencodeGoSignIn = (enabled: boolean) => {
  const start = useStart(enabled);
  const check = useCheck(enabled, start.data);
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

const Failure = ({ children }: { children: string }) => (
  <p className="text-sm text-destructive" role="alert">
    {children}
  </p>
);

type SignIn = ReturnType<typeof useOpencodeGoSignIn>;

const Code = ({
  signIn,
  status,
}: {
  signIn: NonNullable<SignIn['signIn']>;
  status: SignIn['status'];
}) => {
  const left = useSecondsLeft(signIn.expires_at);
  const { host, pathname } = new URL(signIn.verification_uri);
  if (status === 'denied') {
    return <Failure>OpenCode refused the sign-in.</Failure>;
  }
  if (status === 'expired' || (status !== 'approved' && left === 0)) {
    return <Failure>The code expired.</Failure>;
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
          {openCodeButtonMark}
          Open {host}
          {pathname}
          <ArrowSquareOutIcon aria-hidden />
        </a>
      </Button>
      <span className="self-start">
        <HeaderChip icon={<ClockIcon aria-hidden />}>
          Code expires in {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}
        </HeaderChip>
      </span>
    </>
  );
};

/** The code, the link to OpenCode's own page and how long the code lasts. */
export const PlanSignIn = ({ signIn, status, error }: SignIn) => (
  <div className="flex flex-col gap-4">
    {signIn === undefined ? null : <Code signIn={signIn} status={status} />}
    {signIn === undefined && error === undefined ? (
      <p className="text-sm text-muted-foreground">Starting sign-in…</p>
    ) : null}
    {error === undefined ? null : <Failure>{error}</Failure>}
  </div>
);
