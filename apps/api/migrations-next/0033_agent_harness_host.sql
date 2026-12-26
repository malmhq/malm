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
    RETURN (SELECT '{' || COALESCE(string_agg(to_jsonb(e.key)::text || ':' || pg_temp.canonical_json(e.value), ',' ORDER BY e.key COLLATE "C"), '') || '}'
      FROM jsonb_each(value) AS e);
  END IF;
  IF jsonb_typeof(value) = 'array' THEN
    RETURN (SELECT '[' || COALESCE(string_agg(pg_temp.canonical_json(e.item), ',' ORDER BY e.position), '') || ']'
      FROM jsonb_array_elements(value) WITH ORDINALITY AS e(item, position));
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
ALTER TABLE "malm"."analyses" FORCE ROW LEVEL SECURITY;
