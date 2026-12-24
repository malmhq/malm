import type { analysisStatusSchema } from '@malm/eval-contracts';
import type { z } from 'zod';
import { analysisEndMessage } from '../../analysis/analysis.schema.ts';

/** The stored ready-source counters the labels report without recomputing coverage. */
type StoredSource = {
  config: unknown;
  kind?: 'ready';
  selection?: { selected: number; total: number };
};
type AnalysisRow = {
  id: string;
  status: z.infer<typeof analysisStatusSchema>['status'];
  message: string | null;
  source: StoredSource;
};
type AnalysisStatus = Pick<
  z.infer<typeof analysisStatusSchema>,
  'id' | 'status' | 'is_source_current' | 'is_settings_current'
>;

const failedReplacement = new Set(['error', 'cancelled']);

const completedLabels = (current: AnalysisStatus, newer: AnalysisStatus['status'][]): string[] => {
  const labels: string[] = [];
  if (current.is_source_current && current.is_settings_current) {
    labels.push('Current');
  } else {
    if (!current.is_source_current) {
      labels.push('Stale: the source evidence changed since this analysis');
    }
    if (!current.is_settings_current) {
      labels.push('Stale: the analyst settings changed since this analysis');
    }
  }
  if (newer.includes('completed')) {
    labels.push('A newer analysis exists');
  } else if (newer[0] && failedReplacement.has(newer[0])) {
    labels.push(`A newer analysis attempt ${newer[0]}; this is the last successful result`);
  }
  return labels;
};

const partialLabels = (source: StoredSource): string[] =>
  source.kind === 'ready' && source.selection && source.selection.selected < source.selection.total
    ? [
        `Partial: ${String(source.selection.selected)} of ${String(source.selection.total)} trials were ready`,
      ]
    : [];

/**
 * Server-computed state labels for one private analysis view. `current` and `newer`
 * (later analyses by the same reviewer, newest first) come from the tenant transaction
 * that served the request, so the page never re-derives staleness, replacement or
 * partial coverage in the browser.
 */
export const analysisStateLabels = (
  row: AnalysisRow,
  current: AnalysisStatus,
  newer: AnalysisStatus['status'][],
): string[] => {
  const labels =
    row.status === 'completed'
      ? completedLabels(current, newer)
      : [`Analysis ${row.status}`, analysisEndMessage(row)].filter((label) => label !== null);
  return [...labels, ...partialLabels(row.source)];
};
