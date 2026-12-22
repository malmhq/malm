import { sql } from 'drizzle-orm';

/**
 * Latest verified saved grade for one attempt at or below the current action
 * revision. Callers alias the attempt as `a`; the grade is exposed as `g`.
 */
export const latestSavedGrade = (actionRevision: number) => sql`
  LEFT JOIN LATERAL (
    SELECT outcome,checkpoint
    FROM malm.trial_actions saved
    JOIN malm.execution_requests saved_request ON saved_request.org_id=saved.org_id AND saved_request.id=saved.request_id
    WHERE saved.org_id=a.org_id AND saved.execution_id=a.execution_id
      AND saved.trial_id=a.trial_id AND saved.attempt=a.attempt
      AND saved.kind IN ('grade','review')
      AND saved.state='verified'
      AND (saved_request.request->>'action_revision')::integer<=${actionRevision}
    ORDER BY (saved_request.request->>'action_revision')::integer DESC,saved.created_at DESC LIMIT 1
  ) g ON true`;

/**
 * A stored grade wins only if its source and checkpoint match. Capture outcome is used only when
 * no verified grade exists, never for a mismatched selected grade.
 */
export const trialVerdictSql = sql`CASE
  WHEN a.status='completed' AND a.checkpoint->>'sha256' IS NOT NULL THEN
    CASE
      WHEN g.outcome IS NOT NULL THEN
        CASE
          WHEN g.outcome->>'source_sha256'=a.checkpoint->>'sha256'
            AND g.outcome->'checkpoint'->>'sha256'=g.checkpoint->>'sha256'
          THEN g.outcome->>'verdict'
        END
      ELSE
        CASE
          WHEN a.capture->'outcome'->>'manifest_sha256'=a.checkpoint->>'sha256'
          THEN a.capture->'outcome'->>'verdict'
        END
    END
END`;
