ALTER TABLE "auth"."organization" ADD COLUMN "domain" text;--> statement-breakpoint
ALTER TABLE "auth"."organization" ADD CONSTRAINT "organization_domain_unique" UNIQUE("domain");