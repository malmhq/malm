CREATE TABLE "malm"."sandbox_selections" (
	"org_id" uuid PRIMARY KEY NOT NULL,
	"provider" text DEFAULT 'docker' NOT NULL,
	"secret_id" uuid,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sandbox_selections_provider_check" CHECK ("malm"."sandbox_selections"."provider" ~ '^[a-z][a-z0-9-]{0,63}$')
);
--> statement-breakpoint
ALTER TABLE "malm"."sandbox_selections" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "malm"."sandbox_selections" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "malm"."model_price_syncs" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "malm"."model_prices" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY "model_grants_controller" ON "malm"."model_grants" CASCADE;--> statement-breakpoint
DROP TABLE "malm"."model_grants" CASCADE;--> statement-breakpoint
DROP TABLE "malm"."model_price_syncs" CASCADE;--> statement-breakpoint
DROP TABLE "malm"."model_prices" CASCADE;--> statement-breakpoint
DROP POLICY "model_calls_tenant" ON "malm"."model_calls" CASCADE;--> statement-breakpoint
DROP POLICY "model_calls_gateway" ON "malm"."model_calls" CASCADE;--> statement-breakpoint
DROP POLICY "model_calls_gateway_insert" ON "malm"."model_calls" CASCADE;--> statement-breakpoint
DROP POLICY "model_calls_gateway_update" ON "malm"."model_calls" CASCADE;--> statement-breakpoint
DROP TABLE "malm"."model_calls" CASCADE;--> statement-breakpoint
ALTER TABLE "malm"."secrets" DROP CONSTRAINT "secrets_org_id_name_key";--> statement-breakpoint
-- Rename keeps the controller's column grant.
ALTER TABLE "malm"."attempts" RENAME COLUMN "pod_identity" TO "sandbox";--> statement-breakpoint
ALTER TABLE "malm"."secrets" ADD CONSTRAINT "secrets_org_id_id_key" UNIQUE("org_id","id");--> statement-breakpoint
ALTER TABLE "malm"."sandbox_selections" ADD CONSTRAINT "sandbox_selections_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "malm"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "malm"."sandbox_selections" ADD CONSTRAINT "sandbox_selections_org_id_secret_id_fkey" FOREIGN KEY ("org_id","secret_id") REFERENCES "malm"."secrets"("org_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "secrets_org_id_name_active_key" ON "malm"."secrets" USING btree ("org_id","name") WHERE "malm"."secrets"."status" = 'active';--> statement-breakpoint
ALTER TABLE "malm"."executions" DROP COLUMN "uses_claude_plan";--> statement-breakpoint
ALTER TABLE "malm"."executions" DROP COLUMN "uses_chatgpt_plan";--> statement-breakpoint
DROP POLICY "organizations_gateway" ON "malm"."organizations" CASCADE;--> statement-breakpoint
DROP POLICY "organizations_gateway_lock" ON "malm"."organizations" CASCADE;--> statement-breakpoint
DROP POLICY "executions_gateway" ON "malm"."executions" CASCADE;--> statement-breakpoint
DROP POLICY "executions_gateway_update" ON "malm"."executions" CASCADE;--> statement-breakpoint
DROP POLICY "execution_requests_gateway" ON "malm"."execution_requests" CASCADE;--> statement-breakpoint
DROP POLICY "execution_states_gateway" ON "malm"."execution_states" CASCADE;--> statement-breakpoint
DROP POLICY "attempts_gateway" ON "malm"."attempts" CASCADE;--> statement-breakpoint
DROP POLICY "attempts_gateway_update" ON "malm"."attempts" CASCADE;--> statement-breakpoint
DROP POLICY "trial_actions_gateway_select" ON "malm"."trial_actions" CASCADE;--> statement-breakpoint
DROP POLICY "trial_actions_gateway_update" ON "malm"."trial_actions" CASCADE;--> statement-breakpoint
DROP POLICY "analyses_gateway" ON "malm"."analyses" CASCADE;--> statement-breakpoint
DROP POLICY "analyses_gateway_update" ON "malm"."analyses" CASCADE;--> statement-breakpoint
CREATE POLICY "sandbox_selections_tenant" ON "malm"."sandbox_selections" AS PERMISSIVE FOR ALL TO "malm_api" USING ("malm"."sandbox_selections"."org_id" = current_setting('malm.org_id')::uuid) WITH CHECK ("malm"."sandbox_selections"."org_id" = current_setting('malm.org_id')::uuid);--> statement-breakpoint
CREATE POLICY "sandbox_selections_controller" ON "malm"."sandbox_selections" AS PERMISSIVE FOR SELECT TO "malm_controller" USING ("malm"."sandbox_selections"."org_id" = current_setting('malm.org_id', true)::uuid);--> statement-breakpoint
DROP FUNCTION IF EXISTS malm.resolve_model_grant(text);--> statement-breakpoint
DROP OWNED BY malm_gateway;--> statement-breakpoint
DROP ROLE IF EXISTS malm_gateway;--> statement-breakpoint
GRANT SELECT, INSERT ON "malm"."sandbox_selections" TO "malm_api";--> statement-breakpoint
GRANT UPDATE ("provider", "secret_id", "updated_at") ON "malm"."sandbox_selections" TO "malm_api";--> statement-breakpoint
GRANT SELECT ON "malm"."sandbox_selections" TO "malm_controller";
