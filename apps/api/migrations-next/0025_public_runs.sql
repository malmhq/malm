DROP FUNCTION malm.public_publication(text, text);--> statement-breakpoint
DELETE FROM "malm"."publications";--> statement-breakpoint
ALTER TABLE "malm"."publications" DROP CONSTRAINT "publications_pkey";--> statement-breakpoint
ALTER TABLE "malm"."publications" DROP CONSTRAINT "publications_slug_key";--> statement-breakpoint
ALTER TABLE "malm"."publications" DROP CONSTRAINT "publications_subject_kind_check";--> statement-breakpoint
ALTER TABLE "malm"."publications" DROP CONSTRAINT "publications_org_id_evaluation_subject_id_fkey";
--> statement-breakpoint
ALTER TABLE "malm"."publications" DROP CONSTRAINT "publications_org_id_execution_subject_id_fkey";
--> statement-breakpoint
DROP INDEX "malm"."publications_subject";--> statement-breakpoint
ALTER TABLE "malm"."publications" ADD COLUMN "execution_id" uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "malm"."publications" ADD COLUMN "request_id" uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "malm"."publications" ADD COLUMN "copy_state" text NOT NULL;--> statement-breakpoint
ALTER TABLE "malm"."publications" ADD COLUMN "requested_at" timestamp (3) with time zone NOT NULL;--> statement-breakpoint
ALTER TABLE "malm"."publications" ADD COLUMN "copy_finished_at" timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "malm"."publications" ADD COLUMN "copy_prefix" text;--> statement-breakpoint
ALTER TABLE "malm"."publications" ADD COLUMN "copy_revision" text;--> statement-breakpoint
ALTER TABLE "malm"."publications" ADD CONSTRAINT "publications_pkey" PRIMARY KEY("org_id","execution_id");--> statement-breakpoint
ALTER TABLE "malm"."publications" ADD CONSTRAINT "publications_org_id_execution_id_fkey" FOREIGN KEY ("org_id","execution_id") REFERENCES "malm"."executions"("org_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "malm"."publications" DROP COLUMN "evaluation_subject_id";--> statement-breakpoint
ALTER TABLE "malm"."publications" DROP COLUMN "execution_subject_id";--> statement-breakpoint
ALTER TABLE "malm"."publications" DROP COLUMN "id";--> statement-breakpoint
ALTER TABLE "malm"."publications" DROP COLUMN "subject_kind";--> statement-breakpoint
ALTER TABLE "malm"."publications" DROP COLUMN "subject_id";--> statement-breakpoint
ALTER TABLE "malm"."publications" DROP COLUMN "slug";--> statement-breakpoint
ALTER TABLE "malm"."publications" DROP COLUMN "state";--> statement-breakpoint
ALTER TABLE "malm"."publications" DROP COLUMN "published_by_kind";--> statement-breakpoint
ALTER TABLE "malm"."publications" DROP COLUMN "published_by_id";--> statement-breakpoint
ALTER TABLE "malm"."publications" DROP COLUMN "published_at";--> statement-breakpoint
ALTER TABLE "malm"."publications" DROP COLUMN "withdrawn_at";--> statement-breakpoint
ALTER TABLE "malm"."publications" ADD CONSTRAINT "publications_copy_state_check" CHECK (copy_state IN ('pending', 'copied', 'failed'));
--> statement-breakpoint
DROP FUNCTION malm.publication_secrets_present();
--> statement-breakpoint
CREATE FUNCTION malm.public_run_copy(wanted_org uuid, wanted_execution uuid)
RETURNS TABLE(copy_prefix text, copy_revision text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'malm'
AS $$
  SELECT p.copy_prefix, p.copy_revision
  FROM malm.publications p
  JOIN malm.organizations o ON o.id = p.org_id
  WHERE p.org_id = wanted_org
    AND p.execution_id = wanted_execution
    AND p.visibility = 'public'
    AND p.copy_state = 'copied'
    AND p.copy_prefix IS NOT NULL
    AND o.status = 'active'
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION malm.public_run_copy(uuid, uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION malm.public_run_copy(uuid, uuid) TO malm_api;
--> statement-breakpoint
GRANT INSERT (execution_id, request_id, copy_state, requested_at), UPDATE (request_id, copy_state, requested_at, copy_finished_at, copy_prefix, copy_revision) ON malm.publications TO malm_api;
