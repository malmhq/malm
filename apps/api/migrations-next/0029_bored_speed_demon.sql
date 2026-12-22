ALTER POLICY "secrets_controller" ON "malm"."secrets" TO malm_controller USING ("malm"."secrets"."org_id" = current_setting('malm.org_id', true)::uuid AND kind IN ('static', 'oauth2') AND (status = 'active' OR (
          status = 'disabled' AND "use" IN ('model', 'plan') AND clock_timestamp() < updated_at + interval '50 hours'
          AND EXISTS (SELECT 1 FROM malm.attempts a
            WHERE a.org_id = "malm"."secrets"."org_id"
              AND concat_ws('/', a.execution_id, a.request_id, a.trial_id, a.attempt) = current_setting('malm.trial_claim', true)
              AND a.claimed_at < "malm"."secrets"."updated_at"
              AND "malm"."secrets"."created_at" < a.claimed_at
              AND (a.released_at IS NULL OR a.capture->>'release_receipt_pending' = 'true'
                OR EXISTS (SELECT 1 FROM malm.trial_actions t
                  JOIN malm.executions e ON e.org_id = t.org_id AND e.id = t.execution_id
                  JOIN malm.execution_requests r ON r.org_id = e.org_id AND r.id = e.current_request_id
                  WHERE t.org_id = a.org_id AND t.execution_id = a.execution_id AND t.trial_id = a.trial_id
                    AND t.attempt = a.attempt AND t.request_id = a.request_id AND r.id = a.request_id
                    AND e.cancel_requested_at IS NULL AND r.kind IN ('submit', 'rerun') AND t.kind = 'review' AND t.state IN ('queued', 'requested')))))));