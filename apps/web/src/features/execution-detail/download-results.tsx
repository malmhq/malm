import { Button } from '@malmhq/design-system';
import { DownloadSimpleIcon } from '@phosphor-icons/react';
import { useCallback } from 'react';

/** The results are already loaded, so the file is built from them: no second request. */
export const DownloadResults = ({
  executionId,
  results,
}: {
  executionId: string;
  results: object;
}) => {
  const download = useCallback(() => {
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(results, null, 2)], { type: 'application/json' }),
    );
    const link = document.createElement('a');
    link.href = url;
    link.download = `results-${executionId}.json`;
    link.click();
    URL.revokeObjectURL(url);
  }, [executionId, results]);
  return (
    <Button onClick={download} size="sm" variant="secondary">
      <DownloadSimpleIcon />
      Download results
    </Button>
  );
};
