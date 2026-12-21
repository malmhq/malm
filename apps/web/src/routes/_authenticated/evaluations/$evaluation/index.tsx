import { createFileRoute, getRouteApi } from '@tanstack/react-router';

import { ScenariosTab } from '#/features/evaluation-detail/scenarios-tab';

const layout = getRouteApi('/_authenticated/evaluations/$evaluation');

export const Route = createFileRoute('/_authenticated/evaluations/$evaluation/')({
  component: () => <ScenariosTab scenarios={layout.useLoaderData().evaluation.config.scenarios} />,
});
