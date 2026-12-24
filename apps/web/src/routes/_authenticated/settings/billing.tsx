import { noop } from '@tanstack/react-query';
import { createFileRoute, redirect } from '@tanstack/react-router';

import { BillingTab } from '#/features/settings-billing/billing-tab';
import { usageQuery } from '#/lib/api-client';

export const Route = createFileRoute('/_authenticated/settings/billing')({
  beforeLoad: ({ context }) => {
    if (!context.billingTab) {
      throw redirect({ to: '/settings' });
    }
  },
  // Not awaited: the tab draws its own loading state. Runs on hover too.
  loader: ({ context }) => {
    void context.queryClient.query(usageQuery(context.api, context.organizationId)).catch(noop);
  },
  component: BillingTab,
});
