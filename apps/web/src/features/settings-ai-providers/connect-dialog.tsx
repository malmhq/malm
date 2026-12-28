import { Button, FormDialog, cn } from '@malmhq/design-system';
import { KeyIcon } from '@phosphor-icons/react';
import { useCallback, useId, useState } from 'react';
import type { ReactNode } from 'react';

import { KeyForm, SetupTokenForm, useSaves } from '#/features/settings-ai-providers/key-form';
import {
  closeSignInTab,
  openSignInTab,
  PlanSignIn,
  usePlanSignIn,
} from '#/features/settings-ai-providers/plan-sign-in';
import { opensProviderPage } from '#/features/settings-ai-providers/providers';
import type { Provider } from '#/features/settings-ai-providers/providers';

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

/** Which step is open. A reconnect only signs in again, so it has no step to go back to. */
const useSteps = (provider: Provider, reconnect: boolean) => {
  const signIn = provider.signIn !== undefined;
  const inTab = opensProviderPage(provider);
  const first = signIn ? 'choose' : 'key';
  const [step, setStep] = useState<'choose' | Method>(reconnect && signIn ? 'plan' : first);
  const [method, setMethod] = useState<Method>('plan');
  const handleNext = useCallback(() => {
    if (method === 'plan' && inTab) {
      openSignInTab();
    }
    setStep(method);
  }, [method, inTab]);
  const handleBack = useCallback(() => {
    closeSignInTab();
    setStep('choose');
  }, []);
  return {
    canGoBack: signIn && !reconnect,
    /** The open step takes a pasted setup token, in place of a browser sign-in. */
    pastesToken: step === 'plan' && !inTab,
    step,
    method,
    handleMethod: setMethod,
    handleNext,
    handleBack,
  };
};

const Actions = ({
  steps,
  formId,
  saving,
}: {
  steps: ReturnType<typeof useSteps>;
  formId: string;
  saving: boolean;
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
      {steps.canGoBack ? (
        <Button variant="ghost" size="sm" onClick={steps.handleBack}>
          Back
        </Button>
      ) : null}
      {steps.step === 'key' || steps.pastesToken ? (
        <Button key="save" type="submit" form={formId} size="sm" disabled={saving}>
          {steps.pastesToken ? 'Save' : 'Save key'}
        </Button>
      ) : (
        // Never enabled: the dialog closes itself once the provider approves.
        <Button key="done" size="sm" disabled>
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
  saves,
}: {
  provider: Provider;
  steps: ReturnType<typeof useSteps>;
  signIn: ReturnType<typeof usePlanSignIn>;
  formId: string;
  saves: ReturnType<typeof useSaves>;
}) => {
  if (steps.step === 'key' || provider.signIn === undefined) {
    return <KeyForm id={formId} provider={provider} save={saves.key} />;
  }
  if (steps.pastesToken) {
    return <SetupTokenForm id={formId} save={saves.token} />;
  }
  return steps.step === 'plan' ? (
    <PlanSignIn {...signIn} service={provider.signIn} />
  ) : (
    <MethodChoice
      logo={provider.logo}
      signIn={provider.signIn}
      method={steps.method}
      onSelect={steps.handleMethod}
    />
  );
};

const dialogTitle = ({ name, signIn }: Provider, step: 'choose' | Method) =>
  step === 'plan' && signIn !== undefined && signIn.setupToken !== true
    ? `Sign in with ${signIn.service}`
    : `Connect ${name}`;

/** Connects a provider by its plan or an API key. Mounted only while open. */
export const ConnectDialog = ({
  provider,
  reconnect,
  onClose,
}: {
  provider: Provider;
  reconnect: boolean;
  onClose: () => void;
}) => {
  const formId = useId();
  const saves = useSaves(provider, onClose);
  const steps = useSteps(provider, reconnect);
  const signIn = usePlanSignIn(
    steps.step === 'plan' && !steps.pastesToken ? provider.signIn?.plan : undefined,
  );
  const openChange = useCallback(
    (open: boolean) => {
      if (!open) {
        closeSignInTab();
        onClose();
      }
    },
    [onClose],
  );
  return (
    <FormDialog
      open
      onOpenChange={openChange}
      title={dialogTitle(provider, steps.step)}
      // A reconnect has no Back, so Cancel stays as its way out.
      cancel={steps.step === 'choose' || (steps.step === 'plan' && !steps.canGoBack)}
      lead={
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground">
          {provider.logo}
        </span>
      }
      action={<Actions steps={steps} formId={formId} saving={saves.pending} />}
    >
      <Body provider={provider} steps={steps} signIn={signIn} formId={formId} saves={saves} />
      {/* The dialog closes itself once the provider approves. */}
      {signIn.status === 'approved' ? <span hidden ref={onClose} /> : null}
    </FormDialog>
  );
};
