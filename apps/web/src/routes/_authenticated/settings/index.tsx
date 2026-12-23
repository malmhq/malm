import { createFileRoute } from '@tanstack/react-router';

import { GeneralTab } from '#/features/settings-general/general-tab';

export const Route = createFileRoute('/_authenticated/settings/')({
  component: GeneralTab,
});
