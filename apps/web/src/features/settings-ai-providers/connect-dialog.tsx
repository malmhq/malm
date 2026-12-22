import { Button, cn } from '@malmhq/design-system';
import { ArrowSquareOutIcon, KeyIcon, LockKeyIcon } from '@phosphor-icons/react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRouteContext } from '@tanstack/react-router';
import { useCallback, useId, useState } from 'react';
import type { ReactNode, SubmitEvent } from 'react';

import { HeaderChip } from '#/components/page-header';
import { SettingsDialog } from '#/components/settings/settings-dialog';
import { SettingsField } from '#/components/settings/settings-field';
import { PlanSignIn, useOpencodeGoSignIn } from '#/features/settings-ai-providers/plan-sign-in';
import type { Provider } from '#/features/settings-ai-providers/providers';
import { createFetchApiClient } from '#/lib/api-client';
import { errorMessage } from '#/lib/error-message';
import { formText } from '#/lib/format';

const KeyChips = ({ provider }: { provider: Provider }) => (
  <div className="flex flex-wrap gap-1.5">
    <HeaderChip icon={<LockKeyIcon aria-hidden />}>Encrypted</HeaderChip>
    <a href={provider.keyPage.href} target="_blank" rel="noreferrer">
      <HeaderChip icon={<ArrowSquareOutIcon aria-hidden />}>
        Get a key at {provider.keyPage.label}
      </HeaderChip>
    </a>
  </div>
);

/** Saves the key as the provider's `model` secret, then reloads the list. */
const useSaveKey = (provider: Provider, onSaved: () => void) => {
  const { api, apiAddress, organizationId } = useRouteContext({
    from: '/_authenticated/settings',
  });
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (value: string) => {
      const { error } = await createFetchApiClient(apiAddress).POST('/v1/orgs/{orgId}/secrets', {
        params: { path: { orgId: organizationId } },
        body: {
          name: provider.id,
          use: 'model',
          auth: { type: 'static' },
          destinations: [],
          value,
        },
      });
      if (error !== undefined) {
        throw new Error(errorMessage(error));
      }
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: api.queryOptions('get', '/v1/orgs/{orgId}/secrets', {
          params: { path: { orgId: organizationId } },
        }).queryKey,
      });
      onSaved();
    },
  });
};

const KeyForm = ({
  id,
  provider,
  save,
}: {
  id: string;
  provider: Provider;
  save: ReturnType<typeof useSaveKey>;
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
      <SettingsField
        label="API key"
        name="key"
        type="password"
        autoComplete="off"
        required
        error={save.error?.message}
      />
      <KeyChips provider={provider} />
    </form>
  );
};

type Method = 'plan' | 'key';

const MethodOption = ({
  value,
  selected,
  onSelect,
  icon,
  label,
  note,
}: {
  value: Method;
  selected: boolean;
  onSelect: (method: Method) => void;
  icon: ReactNode;
  label: string;
  note: string;
}) => {
  const select = useCallback(() => {
    onSelect(value);
  }, [onSelect, value]);
  return (
    // With the row button's own padding this makes the drawn 12 by 16.
    <div className={cn('rounded-inset px-2 py-1', selected && 'bg-muted')}>
      <Button variant="row" size="row" aria-pressed={selected} onClick={select}>
        <span className="flex min-w-0 items-center gap-3">
          <span
            className={cn(
              'flex size-9 shrink-0 items-center justify-center rounded-lg text-foreground',
              selected ? 'bg-background' : 'bg-muted',
            )}
          >
            {icon}
          </span>
          <span className="flex min-w-0 flex-col gap-1">
            <span className="text-sm font-medium text-foreground">{label}</span>
            <span className="text-xs text-muted-foreground">{note}</span>
          </span>
        </span>
      </Button>
    </div>
  );
};

const MethodChoice = ({
  logo,
  signIn,
  method,
  onSelect,
}: {
  logo: ReactNode;
  signIn: NonNullable<Provider['signIn']>;
  method: Method;
  onSelect: (method: Method) => void;
}) => (
  <div className="flex flex-col gap-2">
    <MethodOption
      value="plan"
      selected={method === 'plan'}
      onSelect={onSelect}
      icon={logo}
      label={signIn.label}
      note={signIn.planNote}
    />
    <MethodOption
      value="key"
      selected={method === 'key'}
      onSelect={onSelect}
      icon={<KeyIcon aria-hidden className="size-5" />}
      label="API key"
      note={signIn.keyNote}
    />
  </div>
);

/** Which step is open. A provider with no sign-in here has only its key. */
const useSteps = (provider: Provider) => {
  const signIn = provider.signIn !== undefined;
  const [step, setStep] = useState<'choose' | Method>(signIn ? 'choose' : 'key');
  const [method, setMethod] = useState<Method>('plan');
  const handleNext = useCallback(() => {
    setStep(method);
  }, [method]);
  const handleBack = useCallback(() => {
    setStep('choose');
  }, []);
  return { signIn, step, method, handleMethod: setMethod, handleNext, handleBack };
};

const Actions = ({
  steps,
  formId,
  saving,
  approved,
  onClose,
}: {
  steps: ReturnType<typeof useSteps>;
  formId: string;
  saving: boolean;
  approved: boolean;
  onClose: () => void;
}) => {
  if (steps.step === 'choose') {
    return (
      <Button size="sm" onClick={steps.handleNext}>
        Continue
      </Button>
    );
  }
  return (
    <>
      {steps.signIn ? (
        <Button variant="ghost" size="sm" onClick={steps.handleBack}>
          Back
        </Button>
      ) : null}
      {steps.step === 'key' ? (
        <Button key="save" type="submit" form={formId} size="sm" disabled={saving}>
          Save key
        </Button>
      ) : (
        <Button key="done" size="sm" disabled={!approved} onClick={onClose}>
          Done
        </Button>
      )}
    </>
  );
};

const Body = ({
  provider,
  steps,
  signIn,
  formId,
  save,
}: {
  provider: Provider;
  steps: ReturnType<typeof useSteps>;
  signIn: ReturnType<typeof useOpencodeGoSignIn>;
  formId: string;
  save: ReturnType<typeof useSaveKey>;
}) => {
  if (steps.step === 'key' || provider.signIn === undefined) {
    return <KeyForm id={formId} provider={provider} save={save} />;
  }
  return steps.step === 'plan' ? (
    <PlanSignIn {...signIn} />
  ) : (
    <MethodChoice
      logo={provider.logo}
      signIn={provider.signIn}
      method={steps.method}
      onSelect={steps.handleMethod}
    />
  );
};

/** Connects a provider by its plan or an API key. Mounted only while open. */
export const ConnectDialog = ({
  provider,
  onClose,
}: {
  provider: Provider;
  onClose: () => void;
}) => {
  const formId = useId();
  const save = useSaveKey(provider, onClose);
  const steps = useSteps(provider);
  const signIn = useOpencodeGoSignIn(steps.step === 'plan');
  const openChange = useCallback(
    (open: boolean) => {
      if (!open) {
        onClose();
      }
    },
    [onClose],
  );
  return (
    <SettingsDialog
      open
      onOpenChange={openChange}
      title={
        (steps.step === 'plan' ? provider.signIn?.title : undefined) ?? `Connect ${provider.name}`
      }
      cancel={steps.step === 'choose'}
      lead={
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground">
          {provider.logo}
        </span>
      }
      action={
        <Actions
          steps={steps}
          formId={formId}
          saving={save.isPending}
          approved={signIn.status === 'approved'}
          onClose={onClose}
        />
      }
    >
      <Body provider={provider} steps={steps} signIn={signIn} formId={formId} save={save} />
    </SettingsDialog>
  );
};
