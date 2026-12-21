import {
  Button,
  Card,
  CardContent,
  CardHeader,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@malmhq/design-system';
import { useMutation } from '@tanstack/react-query';
import { useRouter } from '@tanstack/react-router';
import { useCallback, useState } from 'react';

import type { DeviceDecision, DeviceOrganization } from '#/features/device/device-api';
import { sendDecision, signInHref } from '#/features/device/device-api';
import { CODE_LIFETIME_MINUTES, StatusCard } from '#/features/device/status-card';

export interface ApproveProps {
  code: string;
  email: string;
  organizations: DeviceOrganization[];
}

const CODE_GROUP_LENGTH = 4;

const displayCode = (code: string) =>
  code.length === CODE_GROUP_LENGTH * 2
    ? `${code.slice(0, CODE_GROUP_LENGTH)}-${code.slice(CODE_GROUP_LENGTH)}`
    : code;

export const ApproveCard = (props: ApproveProps) => {
  const router = useRouter();
  const { apiAddress, authClient } = router.options.context;
  const [organizationId, setOrganizationId] = useState(props.organizations[0]?.id ?? '');
  const signInAgain = useCallback(
    () => router.navigate({ href: signInHref(props.code) }),
    [router, props.code],
  );
  const decide = useMutation({
    mutationFn: (decision: DeviceDecision) =>
      sendDecision(apiAddress, { code: props.code, organizationId, decision }),
    onSuccess: (screen) => (screen === 'signedOut' ? signInAgain() : undefined),
  });
  const switchAccount = useCallback(async () => {
    await authClient.signOut();
    await signInAgain();
  }, [authClient, signInAgain]);
  const deny = useCallback(() => decide.mutate('deny'), [decide]);
  const approve = useCallback(() => decide.mutate('approve'), [decide]);

  if (decide.data !== undefined && decide.data !== 'signedOut') {
    return <StatusCard screen={decide.data} />;
  }
  return (
    <Card className="w-full max-w-100">
      <CardHeader>
        <div className="flex flex-col gap-1.5">
          <h1 className="text-2xl font-medium">Authorize Malm CLI</h1>
          <p className="text-muted-foreground text-sm">
            Check that this code matches the one in your terminal. It lasts {CODE_LIFETIME_MINUTES}{' '}
            minutes.
          </p>
        </div>
      </CardHeader>
      <CardContent>
        <div className="flex flex-col gap-6">
          <p className="bg-muted rounded-md p-4 text-center font-mono text-3xl">
            {displayCode(props.code)}
          </p>
          <div className="bg-muted flex items-center gap-3 rounded-md p-3">
            <span
              aria-hidden
              className="bg-card flex size-8 shrink-0 items-center justify-center rounded-full text-xs font-medium uppercase"
            >
              {props.email.slice(0, 2)}
            </span>
            <div className="flex min-w-0 flex-1 flex-col">
              <span className="text-muted-foreground text-xs">Signed in as</span>
              <span className="truncate text-sm font-medium">{props.email}</span>
            </div>
            <Button onClick={switchAccount} size="sm" variant="link">
              Switch
            </Button>
          </div>
          <div className="flex flex-col gap-2">
            <label className="text-sm font-medium" htmlFor="device-organization">
              Organization
            </label>
            <Select onValueChange={setOrganizationId} value={organizationId}>
              <SelectTrigger className="w-full" id="device-organization">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {props.organizations.map((organization) => (
                  <SelectItem key={organization.id} value={organization.id}>
                    {organization.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-muted-foreground text-xs">
              The CLI gets your access in this organization.
            </p>
          </div>
          {decide.data === undefined && decide.isError ? (
            <p className="text-destructive text-sm" role="alert">
              Something went wrong. Try again.
            </p>
          ) : null}
          <div className="flex gap-2">
            <Button
              className="h-11 flex-1"
              disabled={decide.isPending}
              onClick={deny}
              variant="outline"
            >
              Deny
            </Button>
            <Button className="h-11 flex-1" disabled={decide.isPending} onClick={approve}>
              Approve
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
};
