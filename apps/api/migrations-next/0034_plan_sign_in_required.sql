ALTER TABLE "malm"."secrets" ADD COLUMN "sign_in_required_at" timestamp (3) with time zone;--> statement-breakpoint
CREATE POLICY "secrets_controller_sign_in" ON "malm"."secrets" AS PERMISSIVE FOR UPDATE TO "malm_controller" USING ("malm"."secrets"."org_id" = current_setting('malm.org_id', true)::uuid AND use = 'plan' AND status = 'active') WITH CHECK ("malm"."secrets"."org_id" = current_setting('malm.org_id', true)::uuid AND use = 'plan' AND status = 'active');--> statement-breakpoint
GRANT UPDATE (sign_in_required_at) ON malm.secrets TO malm_controller;
