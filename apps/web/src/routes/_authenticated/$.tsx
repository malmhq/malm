// biome-ignore-all lint/style/useFilenamingConvention: the router names a catch-all route `$`.
import { createFileRoute } from '@tanstack/react-router';

import { NotFound } from '#/components/error-screen';
import { PageContainer } from '#/components/page-container';

const UnknownPage = () => (
  <PageContainer>
    <NotFound />
  </PageContainer>
);

// Every address with no route of its own, so it keeps the app's frame.
export const Route = createFileRoute('/_authenticated/$')({ component: UnknownPage });
