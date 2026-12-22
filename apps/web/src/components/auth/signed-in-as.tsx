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
  <div className="bg-muted dark:bg-muted-hover flex items-center gap-3 rounded-md p-3">
    <InitialsAvatar email={email} name={name} className="bg-card" />
    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
      <span className="text-muted-foreground text-xs">Signed in as</span>
      <span className="truncate text-sm font-medium" title={email}>
        {email}
      </span>
    </div>
    <Button disabled={switching} onClick={onSwitch} size="sm" variant="link">
      Switch
    </Button>
  </div>
);
