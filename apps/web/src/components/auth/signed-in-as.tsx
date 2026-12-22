import { Button } from '@malmhq/design-system';

import { InitialsAvatar } from '#/components/initials-avatar';

/** The "Signed in as" row on signed-out pages: avatar, email and a Switch action. */
export const SignedInAs = ({
  email,
  name,
  onSwitch,
  switching = false,
}: {
  email: string;
  name?: string | undefined;
  onSwitch: () => void;
  switching?: boolean;
}) => (
  <div className="flex items-center gap-3 rounded-md bg-muted p-3 dark:bg-muted-hover">
    <InitialsAvatar email={email} name={name} className="bg-card" />
    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
      <span className="text-xs text-muted-foreground">Signed in as</span>
      <span className="truncate text-sm font-medium" title={email}>
        {email}
      </span>
    </div>
    <Button disabled={switching} onClick={onSwitch} size="sm" variant="link">
      Switch
    </Button>
  </div>
);
