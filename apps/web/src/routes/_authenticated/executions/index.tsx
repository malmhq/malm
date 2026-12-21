import { createFileRoute } from '@tanstack/react-router';

import { getActiveOrganizationId } from '#/features/executions-list/active-organization';
import { ExecutionsList } from '#/components/executions-list';
import { executionsSearchSchema } from '#/features/executions-list/executions-search';

const ExecutionsPage = () => {
  const { organizationId } = Route.useRouteContext();
  const filters = Route.useSearch();
  return (
    <main className="flex flex-col gap-6 px-4 pt-2 pb-6 md:px-8 md:pt-8 md:pb-12">
      <div>
        <h1 className="text-2xl font-medium">Evaluations</h1>
        <p className="text-muted-foreground mt-1 text-sm">
          Executions record each time an evaluation was started. Evaluations define what to test.
        </p>
      </div>
      <ExecutionsList organizationId={organizationId} filters={filters} />
    </main>
  );
};

export const Route = createFileRoute('/_authenticated/executions/')({
  validateSearch: executionsSearchSchema,
  beforeLoad: async ({ context }) => ({
    organizationId: await getActiveOrganizationId(context.authClient),
  }),
  component: ExecutionsPage,
});
