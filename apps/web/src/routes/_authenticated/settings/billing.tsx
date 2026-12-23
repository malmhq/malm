import { createFileRoute, redirect } from '@tanstack/react-router';

import { BillingTab } from '#/features/settings-billing/billing-tab';

export const Route = createFileRoute('/_authenticated/settings/billing')({
  beforeLoad: ({ context }) => {
    if (!context.billingTab) {
      throw redirect({ to: '/settings' });
    }
  },
  component: BillingTab,
});
