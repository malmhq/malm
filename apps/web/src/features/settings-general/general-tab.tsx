import { Button, Input, Switch } from '@malmhq/design-system';
import { CopyIcon } from '@phosphor-icons/react';
import { useMutation } from '@tanstack/react-query';
import { getRouteApi, useRouter } from '@tanstack/react-router';
import type { ChangeEvent, ReactNode, SubmitEvent } from 'react';
import { useCallback, useId, useState } from 'react';

import { organizationLogoUrl } from '#/components/settings/organization-logo';
import {
  ReadOnlyValue,
  SettingsCard,
  SettingsFieldRow,
  SettingsGroup,
  SettingsItemRow,
  ViewOnlyChip,
} from '#/components/settings/settings-group';
import { LogoRow } from '#/features/settings-general/logo-row';

const routeApi = getRouteApi('/_authenticated/settings');

const IdRow = ({ organizationId }: { organizationId: string }) => {
  const copy = useCallback(() => {
    void navigator.clipboard.writeText(organizationId);
  }, [organizationId]);
  return (
    <SettingsFieldRow label="Organization ID">
      <div className="flex items-center gap-2">
        <ReadOnlyValue>{organizationId}</ReadOnlyValue>
        <Button type="button" variant="surface" size="sm" onClick={copy}>
          <CopyIcon aria-hidden />
          Copy
        </Button>
      </div>
    </SettingsFieldRow>
  );
};

const NameInputRow = ({
  name,
  handleName,
}: {
  name: string;
  handleName: (name: string) => void;
}) => {
  const id = useId();
  const empty = name.trim() === '';
  const change = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      handleName(event.target.value);
    },
    [handleName],
  );
  return (
    <SettingsFieldRow label="Name" htmlFor={id}>
      <div className="flex flex-col gap-1.5">
        <Input
          variant="form"
          id={id}
          value={name}
          maxLength={120}
          aria-invalid={empty}
          aria-describedby={empty ? `${id}-error` : undefined}
          className="h-8 md:h-9"
          onChange={change}
        />
        {empty ? (
          <p id={`${id}-error`} role="alert" className="text-xs text-status-failure">
            Enter an organization name.
          </p>
        ) : null}
      </div>
    </SettingsFieldRow>
  );
};

/** Whether a new sign-up with the organization's email domain joins it. */
const DomainJoinRow = ({ domain, children }: { domain: string; children: ReactNode }) => (
  <SettingsItemRow title="Join by company email" description={`@${domain}`}>
    {children}
  </SettingsItemRow>
);

const SaveButton = ({ disabled, error }: { disabled: boolean; error: Error | null }) => (
  <div className="flex flex-col items-end gap-1.5">
    <Button type="submit" size="sm" disabled={disabled}>
      Save changes
    </Button>
    {error === null ? null : (
      <p role="alert" className="text-xs text-status-failure">
        {error.message}
      </p>
    )}
  </div>
);

/** Saves what the form holds, then reloads what the app shows of the organization. */
const useSaveOrganization = ({ name, domainJoin }: { name: string; domainJoin: boolean }) => {
  const { organizationId, authClient } = routeApi.useRouteContext();
  const router = useRouter();
  const save = useMutation({
    mutationFn: async () => {
      const { error } = await authClient.organization.update({
        organizationId,
        data: { name: name.trim(), domainJoin },
      });
      if (error !== null) {
        throw new Error(error.message ?? 'Could not save.');
      }
      await router.invalidate();
    },
  });
  const submit = useCallback(
    (event: SubmitEvent<HTMLFormElement>) => {
      event.preventDefault();
      save.mutate();
    },
    [save],
  );
  return { save, submit };
};

/** The name and the form that saves it, for whoever manages the organization. */
const ManageOrganization = ({ logo }: { logo: ReactNode }) => {
  const { organizationId, organizationName, organizationDomain, organizationDomainJoin } =
    routeApi.useRouteContext();
  const [name, setName] = useState(organizationName);
  const [domainJoin, setDomainJoin] = useState(organizationDomainJoin);
  const { save, submit } = useSaveOrganization({ name, domainJoin });
  return (
    <form className="flex flex-col gap-6" onSubmit={submit}>
      <SettingsGroup title="Organization">
        <SettingsCard>
          {logo}
          <NameInputRow name={name} handleName={setName} />
          <IdRow organizationId={organizationId} />
          {organizationDomain === undefined ? null : (
            <DomainJoinRow domain={organizationDomain}>
              <Switch
                aria-label="Join by company email"
                checked={domainJoin}
                onCheckedChange={setDomainJoin}
              />
            </DomainJoinRow>
          )}
        </SettingsCard>
      </SettingsGroup>
      <SaveButton disabled={name.trim() === '' || save.isPending} error={save.error} />
    </form>
  );
};

/** The general tab of Settings: the organization's logo, name and id. */
export const GeneralTab = () => {
  const {
    organizationId,
    organizationName,
    organizationLogo,
    organizationDomain,
    organizationDomainJoin,
    apiAddress,
    canManage,
  } = routeApi.useRouteContext();
  const logo = (
    <LogoRow
      uploadUrl={canManage ? `${apiAddress}/v1/orgs/${organizationId}/logo` : undefined}
      logoUrl={organizationLogoUrl(apiAddress, organizationId, organizationLogo)}
    />
  );
  return canManage ? (
    <ManageOrganization logo={logo} />
  ) : (
    <SettingsGroup title="Organization" action={<ViewOnlyChip />}>
      <SettingsCard>
        {logo}
        <div className="flex h-18 items-center gap-6 bg-muted px-5 text-sm md:h-13">
          <span className="flex-1 font-medium text-foreground">Name</span>
          <span className="min-w-0 flex-1 truncate text-foreground max-md:text-right">
            {organizationName}
          </span>
        </div>
        <IdRow organizationId={organizationId} />
        {organizationDomain === undefined ? null : (
          <DomainJoinRow domain={organizationDomain}>
            <span className="text-sm text-foreground">{organizationDomainJoin ? 'On' : 'Off'}</span>
          </DomainJoinRow>
        )}
      </SettingsCard>
    </SettingsGroup>
  );
};
