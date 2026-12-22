import { Card, CardHeader } from '@malmhq/design-system';
import { CheckCircleIcon, ClockIcon, XCircleIcon } from '@phosphor-icons/react';

import type { DeviceScreen } from '#/features/device/device-api';

interface Copy {
  description: string;
  icon: typeof ClockIcon;
  iconClass: string;
  title: string;
}

export const CODE_LIFETIME_MINUTES = 30;

const COPY: Record<DeviceScreen, Copy> = {
  success: {
    title: 'CLI authorized',
    description: 'Return to your terminal. You can close this tab.',
    icon: CheckCircleIcon,
    iconClass: 'text-status-success-icon',
  },
  cancelled: {
    title: 'Login cancelled',
    description: 'Nothing was authorized. Return to your terminal.',
    icon: XCircleIcon,
    iconClass: 'text-destructive',
  },
  expired: {
    title: 'Code expired',
    description: `This code was not approved within ${String(CODE_LIFETIME_MINUTES)} minutes. Run malm login again in your terminal.`,
    icon: ClockIcon,
    iconClass: 'text-muted-foreground',
  },
  invalid: {
    title: 'Code not valid',
    description: 'This code is wrong or was already used. Run malm login again in your terminal.',
    icon: XCircleIcon,
    iconClass: 'text-destructive',
  },
  rateLimited: {
    title: 'Too many attempts',
    description: 'Wait up to 30 minutes, then run malm login again in your terminal.',
    icon: ClockIcon,
    iconClass: 'text-muted-foreground',
  },
  otherAccount: {
    title: 'Different account',
    description:
      'This code belongs to a different account. Sign in with the account that ran malm login.',
    icon: XCircleIcon,
    iconClass: 'text-destructive',
  },
  noOrganization: {
    title: 'No organization',
    description:
      'You are not a member of any organization. Ask your organization admin for an invitation.',
    icon: XCircleIcon,
    iconClass: 'text-destructive',
  },
  failed: {
    title: 'Something went wrong',
    description: 'Reload the page and try again, or run malm login again in your terminal.',
    icon: XCircleIcon,
    iconClass: 'text-destructive',
  },
};

export const StatusCard = ({ screen }: { screen: DeviceScreen }) => {
  const { title, description, icon: Icon, iconClass } = COPY[screen];
  return (
    <Card className="w-full max-w-100">
      <CardHeader>
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center gap-2">
            <Icon aria-hidden className={iconClass} size={20} />
            <h1 className="text-2xl font-medium">{title}</h1>
          </div>
          <p className="text-sm text-muted-foreground">{description}</p>
        </div>
      </CardHeader>
    </Card>
  );
};
