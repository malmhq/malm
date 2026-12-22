CREATE TABLE "malm"."plan_sign_ins" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"plan" text NOT NULL,
	"encrypted_token" text NOT NULL,
	"key_id" text NOT NULL,
	"interval_seconds" integer NOT NULL,
	"next_poll_at" timestamp (3) with time zone NOT NULL,
	"expires_at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "plan_sign_ins_org_id_user_id_key" UNIQUE("org_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "malm"."plan_sign_ins" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "malm"."secrets" ADD COLUMN "expires_at" timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "malm"."secrets" ADD COLUMN "plan_type" text;--> statement-breakpoint
ALTER TABLE "malm"."plan_sign_ins" ADD CONSTRAINT "plan_sign_ins_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "malm"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE POLICY "plan_sign_ins_tenant" ON "malm"."plan_sign_ins" AS PERMISSIVE FOR ALL TO "malm_api" USING ("malm"."plan_sign_ins"."org_id" = current_setting('malm.org_id')::uuid) WITH CHECK ("malm"."plan_sign_ins"."org_id" = current_setting('malm.org_id')::uuid);--> statement-breakpoint
ALTER TABLE "malm"."plan_sign_ins" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "malm"."plan_sign_ins" TO "malm_api";
