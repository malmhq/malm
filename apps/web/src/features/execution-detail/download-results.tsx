import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  ErrorLine,
} from '@malmhq/design-system';
import { DownloadSimpleIcon } from '@phosphor-icons/react';
import { useMutation } from '@tanstack/react-query';
import { useRouteContext } from '@tanstack/react-router';
import { useCallback } from 'react';

import { createFetchApiClient } from '#/lib/api-client';
import { assertOk, shortErrorMessage } from '#/lib/error-message';
import type { ExecutionParams } from '#/lib/execution-queries';

const save = (file: Blob, name: string) => {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
};

const results = '/v1/orgs/{orgId}/executions/{executionId}/results';

/** The server makes both files; a refusal shows its own message here. */
export const DownloadResults = ({ orgId, executionId }: ExecutionParams) => {
  const { apiAddress } = useRouteContext({ from: '/_authenticated' });
  const download = useMutation({
    mutationFn: async (format: 'pdf' | 'json') => {
      const answer = await createFetchApiClient(apiAddress).GET(results, {
        params: { path: { orgId, executionId }, query: { format } },
        parseAs: 'blob',
      });
      assertOk(answer, shortErrorMessage);
      if (answer.data instanceof Blob) {
        save(answer.data, `results-${executionId}.${format}`);
      }
    },
  });
  const { mutate } = download;
  const pdf = useCallback(() => {
    mutate('pdf');
  }, [mutate]);
  const json = useCallback(() => {
    mutate('json');
  }, [mutate]);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button disabled={download.isPending} size="sm" variant="secondary">
            <DownloadSimpleIcon />
            Download results
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={pdf}>PDF</DropdownMenuItem>
          <DropdownMenuItem onSelect={json}>JSON</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {download.error ? <ErrorLine role="alert">{download.error.message}</ErrorLine> : null}
    </>
  );
};
