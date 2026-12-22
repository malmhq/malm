import { createFileRoute } from '@tanstack/react-router';

import { BillingTab } from '#/features/settings-billing/billing-tab';

export const Route = createFileRoute('/_authenticated/settings/billing')({
  component: BillingTab,
});
