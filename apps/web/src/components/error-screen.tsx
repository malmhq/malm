import { Button, ErrorState } from '@malmhq/design-system';
import { ArrowClockwiseIcon, ArrowLeftIcon } from '@phosphor-icons/react';
import { Link, useRouter } from '@tanstack/react-router';
import type { ErrorComponentProps } from '@tanstack/react-router';
import { useCallback } from 'react';

import { PageContainer } from '#/components/page-container';
import { apiErrorSchema, isLoadError, loadErrorCode } from '#/lib/error-message';
import type { Thrown } from '#/lib/error-message';

/** The one place an error becomes a screen. */
const screenOf = (error: Thrown) => {
  const code = isLoadError(error)
    ? loadErrorCode(error)
    : apiErrorSchema.safeParse(error).data?.error.code;
  if (code === 'EXECUTION_RESULTS_NOT_FOUND') {
    return 'noResults';
  }
  if (code?.endsWith('NOT_FOUND') === true) {
    return 'notFound';
  }
  return error instanceof Error && !isLoadError(error) ? 'crash' : 'loadFailed';
};

export const NotFound = () => (
  <ErrorState
    title="Page not found"
    line="This link does not lead anywhere."
    action={
      <Button asChild size="sm" variant="secondary">
        <Link to="/evaluations">
          <ArrowLeftIcon aria-hidden />
          Go to evaluations
        </Link>
      </Button>
    }
  />
);

const RetryButton = ({ label, onClick }: { label: string; onClick: () => void }) => (
  <Button onClick={onClick} size="sm" variant="secondary">
    <ArrowClockwiseIcon aria-hidden />
    {label}
  </Button>
);

const reload = () => {
  window.location.reload();
};

/** A read that failed, or a crash. `part` names the piece of a page that is missing. */
export const ErrorScreen = ({
  error,
  retry,
  part,
  line,
}: {
  error: Thrown;
  retry: () => Promise<object>;
  part?: string;
  line?: string;
}) => {
  const click = useCallback(() => {
    void retry();
  }, [retry]);
  const screen = screenOf(error);
  if (screen === 'noResults') {
    return <ErrorState title="No results" line="This run saved no results." />;
  }
  if (part !== undefined) {
    return (
      <ErrorState
        title={`${part} didn't load`}
        line={line}
        action={<RetryButton label="Try again" onClick={click} />}
      />
    );
  }
  if (screen === 'notFound') {
    return <NotFound />;
  }
  return screen === 'crash' ? (
    <ErrorState
      title="Something broke"
      line="Reload the page to continue."
      action={<RetryButton label="Reload" onClick={reload} />}
    />
  ) : (
    <ErrorState
      title="Page didn't load"
      line="Try again in a moment."
      action={<RetryButton label="Try again" onClick={click} />}
    />
  );
};

/** What a route shows when its loader or its screen threw. */
export const RouteError = ({ error }: ErrorComponentProps) => {
  const router = useRouter();
  const retry = useCallback(async () => {
    await router.invalidate();
    return router;
  }, [router]);
  return (
    <PageContainer>
      <ErrorScreen error={error instanceof Object ? error : String(error)} retry={retry} />
    </PageContainer>
  );
};
