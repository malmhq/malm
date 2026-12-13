ALTER TABLE "malm"."executions" ADD COLUMN "plan" text;--> statement-breakpoint
ALTER TABLE "malm"."executions" DROP COLUMN "uses_plan_auth";--> statement-breakpoint
ALTER TABLE "malm"."executions" ADD CONSTRAINT "executions_plan_check" CHECK (plan IS NULL OR plan IN ('claude-plan', 'chatgpt-plan'));