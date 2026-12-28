import { Badge, InputField } from '@malmhq/design-system';
import { ArrowSquareOutIcon, LockKeyIcon } from '@phosphor-icons/react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRouteContext } from '@tanstack/react-router';
import { claudeOauthTokenPattern } from '@malm/eval-contracts/plan';
import { useCallback } from 'react';
import type { ReactNode, SubmitEvent } from 'react';

import type { Provider } from '#/features/settings-ai-providers/providers';
import { createFetchApiClient, aiProvidersQuery } from '#/lib/api-client';
import { assertOk } from '#/lib/error-message';
import { formText } from '#/lib/format';

const KeyChips = ({ provider }: { provider: Provider }) => (
  <div className="flex flex-wrap gap-1.5">
    <Badge variant="chip">
      <LockKeyIcon aria-hidden />
      Encrypted
    </Badge>
    <a href={provider.keyPage.href} target="_blank" rel="noreferrer">
      <Badge variant="chip">
        <ArrowSquareOutIcon aria-hidden />
        Get a key at {provider.keyPage.label}
      </Badge>
    </a>
  </div>
);

const useSave = (save: (value: string) => Promise<void>, onSaved: () => void) => {
  const { api, organizationId } = useRouteContext({ from: '/_authenticated/settings' });
  const queryClient = useQueryClient();
  return useMutation({
    // The value is a secret: keep it no longer than the dialog.
    gcTime: 0,
    mutationFn: save,
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: aiProvidersQuery(api, organizationId).queryKey,
      });
      onSaved();
    },
  });
};

/** Saves the key as the provider's `model` secret, then reloads the list. */
const useSaveKey = (provider: Provider, onSaved: () => void) => {
  const { apiAddress, organizationId } = useRouteContext({ from: '/_authenticated/settings' });
  return useSave(async (value) => {
    const response = await createFetchApiClient(apiAddress).POST('/v1/orgs/{orgId}/secrets', {
      params: { path: { orgId: organizationId } },
      body: {
        name: provider.id,
        use: 'model',
        auth: { type: 'static' },
        destinations: [],
        value,
      },
    });
    assertOk(response);
  }, onSaved);
};

/**
 * Saves a `claude setup-token` token as `malm ai-providers add claude-plan` does: the same check,
 * then a new `plan` secret or a replacement of the one already there.
 */
const useSaveSetupToken = (onSaved: () => void) => {
  const { apiAddress, organizationId } = useRouteContext({ from: '/_authenticated/settings' });
  return useSave(async (value) => {
    if (!claudeOauthTokenPattern.test(value)) {
      throw new Error('The Claude setup token is not valid.');
    }
    const client = createFetchApiClient(apiAddress);
    const path = { orgId: organizationId };
    const listed = await client.GET('/v1/orgs/{orgId}/secrets', { params: { path } });
    assertOk(listed);
    const named = listed.data.items.filter(
      (item) => item.name === 'claude-plan' && item.use === 'plan',
    );
    const current = named.find((item) => item.status === 'active') ?? named[0];
    const saved = current
      ? await client.PUT('/v1/orgs/{orgId}/secrets/{secretId}', {
          params: { path: { ...path, secretId: current.id } },
          body: { expected_revision: current.revision, value },
        })
      : await client.POST('/v1/orgs/{orgId}/secrets', {
          params: { path },
          body: {
            name: 'claude-plan',
            use: 'plan',
            auth: { type: 'static' },
            destinations: [],
            value,
          },
        });
    assertOk(saved);
  }, onSaved);
};

/** What the dialog's two hidden fields save; only one is on screen at a time. */
export const useSaves = (provider: Provider, onSaved: () => void) => {
  const key = useSaveKey(provider, onSaved);
  const token = useSaveSetupToken(onSaved);
  return { key, token, pending: key.isPending || token.isPending };
};

/** One hidden field whose value is saved; `children` follow it. */
const SecretForm = ({
  id,
  label,
  save,
  children,
}: {
  id: string;
  label: string;
  save: ReturnType<typeof useSave>;
  children?: ReactNode;
}) => {
  const { mutate } = save;
  const submit = useCallback(
    (event: SubmitEvent<HTMLFormElement>) => {
      event.preventDefault();
      mutate(formText(new FormData(event.currentTarget), 'key').trim());
    },
    [mutate],
  );
  return (
    <form id={id} className="flex flex-col gap-4" onSubmit={submit}>
      <InputField
        label={label}
        name="key"
        type="password"
        autoComplete="off"
        required
        error={save.error?.message}
      />
      {children}
    </form>
  );
};

export const KeyForm = ({
  id,
  provider,
  save,
}: {
  id: string;
  provider: Provider;
  save: ReturnType<typeof useSaves>['key'];
}) => (
  <SecretForm id={id} label="API key" save={save}>
    <KeyChips provider={provider} />
  </SecretForm>
);

export const SetupTokenForm = ({
  id,
  save,
}: {
  id: string;
  save: ReturnType<typeof useSaves>['token'];
}) => (
  <div className="flex flex-col gap-4">
    <p className="text-sm text-muted-foreground">
      Run claude setup-token in your own terminal, then paste the token it prints.
    </p>
    <SecretForm id={id} label="Setup token" save={save} />
  </div>
);
