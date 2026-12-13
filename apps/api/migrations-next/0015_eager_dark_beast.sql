ALTER TABLE "malm"."executions" ADD COLUMN "plan" text;--> statement-breakpoint
-- A row saved before the plan kind existed ran on the only plan there was.
UPDATE "malm"."executions" SET "plan" = 'claude-plan' WHERE "uses_plan_auth" AND "plan" IS NULL;--> statement-breakpoint
ALTER TABLE "malm"."executions" ADD CONSTRAINT "executions_plan_check" CHECK (plan IS NULL OR plan IN ('claude-plan', 'chatgpt-plan'));--> statement-breakpoint
ALTER TABLE "malm"."executions" ADD CONSTRAINT "executions_plan_auth_check" CHECK (("malm"."executions"."plan" IS NULL) = ("malm"."executions"."uses_plan_auth" = false));