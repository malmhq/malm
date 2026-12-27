ALTER TABLE "malm"."secrets" ADD COLUMN "sign_in_required_at" timestamp (3) with time zone;--> statement-breakpoint
-- The controller may not write secrets. This function lets it set or clear one column, on a plan
-- login of the organization its transaction is scoped to, and nothing else.
GRANT UPDATE (sign_in_required_at) ON malm.secrets TO malm_discovery;--> statement-breakpoint
CREATE FUNCTION malm.record_plan_login_use(wanted_plan text, used_at timestamptz, refused boolean)
RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, malm
AS $$ UPDATE malm.secrets SET sign_in_required_at = CASE WHEN refused THEN COALESCE(sign_in_required_at, clock_timestamp()) END
  WHERE org_id = current_setting('malm.org_id', true)::uuid AND name = wanted_plan AND use = 'plan' AND status = 'active'
    AND CASE WHEN refused THEN updated_at <= used_at ELSE sign_in_required_at < used_at END $$;--> statement-breakpoint
ALTER FUNCTION malm.record_plan_login_use(text, timestamptz, boolean) OWNER TO malm_discovery;--> statement-breakpoint
REVOKE ALL ON FUNCTION malm.record_plan_login_use(text, timestamptz, boolean) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION malm.record_plan_login_use(text, timestamptz, boolean) TO malm_controller;
