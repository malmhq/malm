import { Button, InitialsAvatar, PanelCard } from '@malmhq/design-system';
import { useMutation } from '@tanstack/react-query';
import { useRouter } from '@tanstack/react-router';
import { useCallback } from 'react';
import { z } from 'zod';

import { SignedInAs } from '#/components/auth/signed-in-as';
import { followTarget } from '#/features/sign-in/redirect-target';
import { forgetSessionContext } from '#/lib/active-organization';

export interface JoinOrganizationProps {
  organization: { name: string; domain: string; memberCount: number };
  email: string;
  userName: string;
  /** Where the person was going; followed once they belong to an organization. */
  target: string;
}

const chosenSchema = z.object({ organizationId: z.string() });

const useChoose = (target: string) => {
  const router = useRouter();
  const { authClient, queryClient } = router.options.context;
  const choose = useMutation({
    mutationFn: async (choice: 'join' | 'create') => {
      const chosen = await authClient.$fetch(`/malm/domain-choice/${choice}`, { method: 'POST' });
      if (chosen.error !== null) {
        throw new Error(chosen.error.message);
      }
      const { organizationId } = chosenSchema.parse(chosen.data);
      const active = await authClient.organization.setActive({ organizationId });
      if (active.error !== null) {
        throw new Error(active.error.message);
      }
    },
    onSuccess: () => {
      forgetSessionContext(queryClient);
      followTarget(target, router.history.push);
    },
    // The choice may be gone (made in another tab, joining turned off): read it again.
    onError: async () => {
      await router.invalidate();
    },
  });
  const join = useCallback(() => {
    choose.mutate('join');
  }, [choose]);
  const create = useCallback(() => {
    choose.mutate('create');
  }, [choose]);
  const switchAccount = useCallback(() => {
    const leave = async () => {
      await authClient.signOut();
      forgetSessionContext(queryClient);
      await router.navigate({ to: '/sign-in', search: { redirect: target } });
    };
    void leave();
  }, [authClient, queryClient, router, target]);
  return { choose, join, create, switchAccount };
};

export const JoinOrganization = ({
  organization: { name, domain, memberCount },
  email,
  userName,
  target,
}: JoinOrganizationProps) => {
  const { choose, join, create, switchAccount } = useChoose(target);
  const busy = choose.isPending || choose.isSuccess;
  return (
    <PanelCard
      description="Your email domain matches an organization your team already uses."
      roomy
      title={`Join ${name}`}
    >
      <div className="flex items-center gap-3 rounded-md bg-muted p-3">
        <InitialsAvatar
          // Figma draws a square 40px tile; the design system has no such variant yet.
          // eslint-disable-next-line shadcn/no-restyle
          className="size-10 rounded-md text-sm"
          email={undefined}
          name={name}
          variant="card"
        />
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="truncate text-sm font-medium">{name}</span>
          <span className="truncate text-xs text-muted-foreground">
            {`${String(memberCount)} ${memberCount === 1 ? 'member' : 'members'}, ${domain}`}
          </span>
        </div>
      </div>
      <SignedInAs email={email} name={userName} onSwitch={switchAccount} switching={busy} />
      {choose.isError ? (
        <p className="text-sm text-destructive" role="alert">
          Something went wrong. Try again.
        </p>
      ) : null}
      <Button disabled={busy} onClick={join} size="lg">
        Join {name}
      </Button>
      <Button disabled={busy} onClick={create} size="lg" variant="ghost">
        Create a new organization instead
      </Button>
    </PanelCard>
  );
};
