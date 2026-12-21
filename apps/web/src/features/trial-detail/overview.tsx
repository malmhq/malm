import { Badge, StatusMark } from '@malmhq/design-system';
import { BracketsCurly, Clock } from '@phosphor-icons/react';

import type { Check, ResultTrial } from '#/features/trial-detail/trial-data';
import { trialDuration, verdictOrder } from '#/features/trial-detail/trial-data';

const marks = {
  failed: 'failed',
  ungradable: 'unassessable',
  pending: 'unassessable',
  passed: 'passed',
} as const;

export const Overview = ({ trial, checks }: { trial: ResultTrial; checks: Check[] }) => (
  <div className="flex flex-col gap-8">
    <div className="bg-muted-subtle flex flex-col gap-2 rounded-md px-4 py-3 md:w-1/4">
      <span className="text-muted-foreground flex items-center gap-1 text-xs font-medium">
        <Clock className="size-4" />
        Time
      </span>
      <span className="text-lg font-medium">{trialDuration(trial) ?? 'Not finished'}</span>
    </div>
    {verdictOrder.map((verdict) => {
      const group = checks.filter((check) => check.verdict === verdict);
      return group.length === 0 ? null : (
        <section key={verdict} aria-label={verdict} className="flex flex-col gap-3 md:pl-2">
          <h2 className="sr-only capitalize">
            {verdict} ({group.length})
          </h2>
          {group.map((check) => (
            <div key={check.id} className="flex flex-col gap-2">
              <StatusMark label={verdict} size={16} status={marks[verdict]}>
                <span className="text-foreground flex flex-wrap items-center gap-3">
                  <span className="text-sm font-medium">{check.name}</span>
                  <Badge variant="secondary">
                    <BracketsCurly />
                    Requirement
                  </Badge>
                  {check.limit === null ? null : <Badge variant="outline">{check.limit}</Badge>}
                </span>
              </StatusMark>
              {check.explanation === null || verdict === 'passed' ? null : (
                <p className="text-muted-foreground text-sm md:pl-6">{check.explanation}</p>
              )}
            </div>
          ))}
        </section>
      );
    })}
  </div>
);
