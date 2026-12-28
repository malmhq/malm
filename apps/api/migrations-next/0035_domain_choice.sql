ALTER TABLE "auth"."user" ADD COLUMN "domain_choice_pending" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- Any membership, however it was made, ends the pending choice, so a removed member is never
-- offered a rejoin.
CREATE FUNCTION auth.end_domain_choice() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, auth
AS $$
BEGIN
  UPDATE auth."user" SET domain_choice_pending = false WHERE id = NEW.user_id AND domain_choice_pending;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER member_ends_domain_choice AFTER INSERT ON auth.member FOR EACH ROW EXECUTE FUNCTION auth.end_domain_choice();
--> statement-breakpoint
REVOKE ALL ON FUNCTION auth.end_domain_choice() FROM PUBLIC;
