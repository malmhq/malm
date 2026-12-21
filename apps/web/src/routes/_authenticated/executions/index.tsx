import { createFileRoute } from '@tanstack/react-router';

import { getActiveOrganizationId } from '#/features/executions-list/active-organization';
import { ExecutionsList } from '#/features/executions-list/executions-list';
import { executionsSearchSchema } from '#/features/executions-list/executions-search';

export const Route = createFileRoute('/_authenticated/executions/')({
  validateSearch: executionsSearchSchema,
  beforeLoad: async ({ context }) => ({
    organizationId: await getActiveOrganizationId(context.authClient),
  }),
  component: () => (
    <main className="p-8">
      <h1 className="mb-4 text-2xl">Executions</h1>
      <ExecutionsList />
    </main>
  ),
});
