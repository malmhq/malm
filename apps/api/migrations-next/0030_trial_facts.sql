ALTER TABLE "malm"."attempts" ADD COLUMN "facts" jsonb;--> statement-breakpoint
GRANT UPDATE (facts) ON malm.attempts TO malm_controller;
