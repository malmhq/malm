import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { z } from 'zod';
import { parseJson } from '@malm/contracts';
import { independentReviewingSummarySchema } from '@malm/eval-contracts';
import type { EvaluationResults } from '../read-results.ts';
import { unstartedTrialSchema } from './interactive-report.schema.ts';

type TrialEntry = EvaluationResults['executions'][number]['trials'][number];

const file = 'unstarted.json';

export const isUnstarted = async (directory: string) => (await readdir(directory)).includes(file);

/** A trial that never started: its frozen identity, with no evidence and no grade. */
const unstartedEntry = ({
  trial,
  scenario,
  agent,
}: z.infer<typeof unstartedTrialSchema>): TrialEntry => {
  const required = scenario.expectations?.length ?? 0;
  const reason = 'No native task checkpoint was retained.';
  return {
    trial,
    record_status: 'unavailable',
    coding_agent: agent,
    auth_method: agent.auth.kind,
    scenario,
    grading_policy: 'independent-v1',
    judging: independentReviewingSummarySchema.parse({
      status: required ? 'unavailable' : 'not_required',
      advisory: false,
      required,
      completed: 0,
      task_execution_id: null,
      task_finished_at: null,
      evidence_ready_at: null,
      queued_at: null,
      started_at: null,
      finished_at: null,
      message: null,
    }),
    grade: null,
    grades: [],
    interruption: null,
    result: 'not_graded',
    grade_status: 'unavailable',
    evidence: { preparation: null, harbor: { status: 'unavailable', reason } },
  };
};

export const readUnstartedEntry = async (directory: string) =>
  unstartedEntry(
    unstartedTrialSchema.parse(parseJson(await readFile(join(directory, file), 'utf8'))),
  );
