-- Agents are now { harness, model: "lab/model", host, auth }; rewrite every stored config once.
-- Safe to run twice: a rewritten agent has no `kind` left to match.
ALTER TABLE "malm"."executions" ADD COLUMN IF NOT EXISTS "sealed_config_sha256" text;--> statement-breakpoint
-- A managed migrator owns these tables but is no superuser, so forced row security would hide every row.
ALTER TABLE "malm"."evaluations" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "malm"."executions" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "malm"."analyses" NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
-- The bytes canonicalJson (RFC 8785) hashes, for the values a stored config holds.
CREATE OR REPLACE FUNCTION pg_temp.canonical_json(value jsonb) RETURNS text
LANGUAGE plpgsql IMMUTABLE
AS $$ BEGIN
  IF jsonb_typeof(value) = 'object' THEN
    RETURN (SELECT '{' || COALESCE(string_agg(to_jsonb(e.key)::text || ':' || pg_temp.canonical_json(e.value), ',' ORDER BY
        -- JavaScript sorts by UTF-16 units, where a surrogate pair comes before U+E000 to U+FFFF.
        regexp_replace(e.key, '([\uE000-\uFFFF])', U&'\+10FFFF' || '\1', 'g') COLLATE "C"), '') || '}'
      FROM jsonb_each(value) AS e);
  END IF;
  IF jsonb_typeof(value) = 'array' THEN
    RETURN (SELECT '[' || COALESCE(string_agg(pg_temp.canonical_json(e.item), ',' ORDER BY e.position), '') || ']'
      FROM jsonb_array_elements(value) WITH ORDINALITY AS e(item, position));
  END IF;
  -- PostgreSQL prints every number in full; JavaScript uses an exponent below 1e-6 and from 1e21.
  IF jsonb_typeof(value) = 'number' AND value::text::numeric <> 0
    AND (abs(value::text::numeric) < 0.000001 OR abs(value::text::numeric) >= 1000000000000000000000) THEN
    DECLARE
      plain text := abs(value::text::numeric)::text;
      digits text := trim(both '0' from replace(plain, '.', ''));
      power int := CASE WHEN abs(value::text::numeric) < 1
        THEN length(ltrim(split_part(plain, '.', 2), '0')) - length(split_part(plain, '.', 2)) - 1
        ELSE length(split_part(plain, '.', 1)) - 1 END;
    BEGIN
      RETURN CASE WHEN value::text::numeric < 0 THEN '-' ELSE '' END || left(digits, 1)
        || CASE WHEN length(digits) > 1 THEN '.' || substr(digits, 2) ELSE '' END
        || 'e' || CASE WHEN power > 0 THEN '+' ELSE '' END || power;
    END;
  END IF;
  RETURN value::text;
END $$;--> statement-breakpoint
-- OpenCode Go never named a model's lab, so it is read from the model's family.
CREATE OR REPLACE FUNCTION pg_temp.new_agent(agent jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE
AS $$
DECLARE
  harness text := agent->>'kind';
  model text := agent->>'model';
  host text;
  name text;
BEGIN
  IF harness IS NULL THEN
    RETURN agent;
  END IF;
  IF harness = 'claude' THEN
    host := 'anthropic';
    model := 'anthropic/' || regexp_replace(model, '^anthropic/', '');
  ELSIF harness = 'codex' THEN
    host := 'openai';
    model := 'openai/' || regexp_replace(model, '^openai/', '');
  ELSE
    host := split_part(model, '/', 1);
    IF host = 'opencode-go' THEN
      name := substr(model, length(host) + 2);
      model := CASE
        WHEN name LIKE 'deepseek%' THEN 'deepseek'
        WHEN name LIKE 'glm%' THEN 'zai'
        WHEN name LIKE 'kimi%' THEN 'moonshotai'
        WHEN name LIKE 'qwen%' THEN 'alibaba'
        WHEN name LIKE 'minimax%' THEN 'minimax'
        WHEN name LIKE 'mimo%' THEN 'xiaomi'
        WHEN name LIKE 'grok%' THEN 'xai'
        WHEN name LIKE 'gpt%' THEN 'openai'
        WHEN name LIKE 'claude%' THEN 'anthropic'
        ELSE 'unknown'
      END || '/' || name;
    END IF;
  END IF;
  RETURN (agent - 'kind') || jsonb_build_object('harness', harness, 'model', model, 'host', host);
END $$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION pg_temp.new_config(config jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE
AS $$ SELECT CASE WHEN jsonb_typeof(config->'agents'->'trials') IS DISTINCT FROM 'array' THEN config
  ELSE jsonb_set(config, '{agents}', (config->'agents')
    || jsonb_build_object('trials', (SELECT COALESCE(jsonb_agg(pg_temp.new_agent(agent) ORDER BY position), '[]'::jsonb)
         FROM jsonb_array_elements(config->'agents'->'trials') WITH ORDINALITY AS item(agent, position)))
    || CASE WHEN config->'agents' ? 'reviewer'
         THEN jsonb_build_object('reviewer', pg_temp.new_agent(config->'agents'->'reviewer')) ELSE '{}'::jsonb END
    || CASE WHEN config->'agents' ? 'analyst'
         THEN jsonb_build_object('analyst', pg_temp.new_agent(config->'agents'->'analyst')) ELSE '{}'::jsonb END)
  END $$;--> statement-breakpoint
-- Why the new schema would refuse the converted agents, or NULL. The old schema let these through.
CREATE OR REPLACE FUNCTION pg_temp.refusal(agents jsonb) RETURNS text
LANGUAGE sql IMMUTABLE
AS $$ SELECT CASE
  WHEN EXISTS (SELECT 1 FROM jsonb_array_elements(agents) AS a
    WHERE a->>'model' !~ '^[a-z0-9][a-z0-9.-]*/[^\s\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF]+$')
    THEN 'a model name is empty or holds a space'
  WHEN (SELECT count(*) <> count(DISTINCT (a->>'harness', a->>'model', a->>'host')) FROM jsonb_array_elements(agents) AS a)
    THEN 'two trial agents become the same one' END $$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION pg_temp.config_refusal(config jsonb) RETURNS text
LANGUAGE sql IMMUTABLE
AS $$ SELECT CASE WHEN config = pg_temp.new_config(config) THEN NULL ELSE COALESCE(
  pg_temp.refusal(pg_temp.new_config(config)->'agents'->'trials'),
  pg_temp.refusal(jsonb_path_query_array(pg_temp.new_config(config), '$.agents.reviewer')),
  pg_temp.refusal(jsonb_path_query_array(pg_temp.new_config(config), '$.agents.analyst'))) END $$;--> statement-breakpoint
DO $$
DECLARE
  bad text;
BEGIN
  SELECT string_agg(found.name || ' ' || found.id || ' (' || found.why || ')', '; ') INTO bad FROM (
    SELECT 'evaluations' AS name, id, pg_temp.config_refusal("config") AS why FROM "malm"."evaluations"
    UNION ALL SELECT 'executions', id, pg_temp.config_refusal("config") FROM "malm"."executions"
    UNION ALL SELECT 'analyses', id, COALESCE(pg_temp.config_refusal("source"->'config'),
      pg_temp.refusal(jsonb_build_array(pg_temp.new_agent("reviewer_agent")))) FROM "malm"."analyses"
  ) AS found WHERE found.why IS NOT NULL;
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION '0033 cannot convert these stored rows, so nothing was changed: %. Correct or delete them, then run the migration again.', bad;
  END IF;
END $$;--> statement-breakpoint
UPDATE "malm"."evaluations" SET "config" = pg_temp.new_config("config")
  WHERE "config" <> pg_temp.new_config("config");--> statement-breakpoint
-- Sealed checkpoints name the hash of the old config; keep it so the run stays readable.
UPDATE "malm"."executions" SET "config" = pg_temp.new_config("config"),
  "sealed_config_sha256" = encode(sha256(convert_to(pg_temp.canonical_json("config"), 'UTF8')), 'hex')
  WHERE "config" <> pg_temp.new_config("config");--> statement-breakpoint
UPDATE "malm"."analyses" SET "reviewer_agent" = pg_temp.new_agent("reviewer_agent")
  WHERE "reviewer_agent" ? 'kind';--> statement-breakpoint
-- A finalized source checks its config against the sealed manifest; a ready source does not.
UPDATE "malm"."analyses" SET "source" = "source"
  || jsonb_build_object('config', pg_temp.new_config("source"->'config'))
  || CASE WHEN "source" ? 'manifest'
       THEN jsonb_build_object('sealed_config_sha256', "source"->'manifest'->>'config_sha256') ELSE '{}'::jsonb END
  WHERE "source"->'config' <> pg_temp.new_config("source"->'config');--> statement-breakpoint
ALTER TABLE "malm"."evaluations" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "malm"."executions" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "malm"."analyses" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
-- A run made under the old shape and still unfinished can never finish, so the new controller must
-- find it even when no controller had claimed it.
CREATE OR REPLACE FUNCTION malm.pending_controller_replaced_executions(wanted_controller uuid, current_artifact text, after_execution uuid, wanted_limit integer)
RETURNS TABLE(org_id uuid, execution_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, malm
AS $$ SELECT e.org_id,e.id FROM malm.executions e LEFT JOIN malm.execution_states s ON s.org_id=e.org_id AND s.execution_id=e.id WHERE ((s.action->'scope'->>'request_id'=e.current_request_id::text AND s.action->'scope'->>'controller_id'=wanted_controller::text AND s.action->>'artifact_sha256'<>current_artifact AND NOT (s.action->>'phase'='report' AND (s.action->>'state'='finished' OR (s.action->>'state'='unknown' AND e.status IN ('completed','failed','cancelled')))) AND (e.status NOT IN ('completed','failed','cancelled') OR jsonb_typeof(e.selection->'manifest')='object')) OR (e.sealed_config_sha256 IS NOT NULL AND e.status NOT IN ('completed','failed','cancelled') AND (s.action IS NULL OR s.action->'scope'->>'request_id'<>e.current_request_id::text))) AND (after_execution IS NULL OR e.id>after_execution) ORDER BY e.id LIMIT GREATEST(0,LEAST(wanted_limit,256)) $$;
