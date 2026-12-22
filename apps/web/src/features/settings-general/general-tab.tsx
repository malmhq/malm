import { Button } from '@malmhq/design-system';
import { CopyIcon } from '@phosphor-icons/react';
import { useMutation } from '@tanstack/react-query';
import { getRouteApi, useRouter } from '@tanstack/react-router';
import type { ChangeEvent, ReactNode, SubmitEvent } from 'react';
import { useCallback, useId, useState } from 'react';

import { organizationLogoUrl } from '#/components/settings/organization-logo';
import {
  OnCardFill,
  SettingsCard,
  SettingsFieldRow,
  SettingsGroup,
  ViewOnlyChip,
} from '#/components/settings/settings-group';
import { FormInput } from '#/components/ui/form-input';
import { LogoRow } from '#/features/settings-general/logo-row';

const routeApi = getRouteApi('/_authenticated/settings');

const IdRow = ({ organizationId }: { organizationId: string }) => {
  const copy = useCallback(() => {
    void navigator.clipboard.writeText(organizationId);
  }, [organizationId]);
  return (
    <SettingsFieldRow label="Organization ID">
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate rounded-lg bg-background px-3 py-2 font-mono text-sm text-muted-foreground">
          {organizationId}
        </span>
        <OnCardFill>
          <Button type="button" variant="ghost" size="sm" onClick={copy}>
            <CopyIcon aria-hidden />
            Copy
          </Button>
        </OnCardFill>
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
        <FormInput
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

/** The name and the form that saves it, for whoever manages the organization. */
const ManageOrganization = ({ logo }: { logo: ReactNode }) => {
  const { organizationId, organizationName, authClient } = routeApi.useRouteContext();
  const router = useRouter();
  const [name, setName] = useState(organizationName);
  const save = useMutation({
    mutationFn: async () => {
      const { error } = await authClient.organization.update({
        organizationId,
        data: { name: name.trim() },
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
  return (
    <form className="flex flex-col gap-6" onSubmit={submit}>
      <SettingsGroup title="Organization">
        <SettingsCard>
          {logo}
          <NameInputRow name={name} handleName={setName} />
          <IdRow organizationId={organizationId} />
        </SettingsCard>
      </SettingsGroup>
      <div className="flex flex-col items-end gap-1.5">
        <Button type="submit" size="sm" disabled={name.trim() === '' || save.isPending}>
          Save changes
        </Button>
        {save.error === null ? null : (
          <p role="alert" className="text-xs text-status-failure">
            {save.error.message}
          </p>
        )}
      </div>
    </form>
  );
};

/** The general tab of Settings: the organization's logo, name and id. */
export const GeneralTab = () => {
  const { organizationId, organizationName, organizationLogo, apiAddress, canManage } =
    routeApi.useRouteContext();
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
          <span className="min-w-0 flex-1 truncate text-foreground">{organizationName}</span>
        </div>
        <IdRow organizationId={organizationId} />
      </SettingsCard>
    </SettingsGroup>
  );
};
