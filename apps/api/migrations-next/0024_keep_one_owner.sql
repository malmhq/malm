-- An organization always keeps an owner. Locking the organization row first makes two owners who
-- demote or remove each other at the same moment take turns; the second sees the first's result.
-- Deleting the organization cascades after its row is gone, so the lock finds nothing and passes.
CREATE FUNCTION auth.keep_one_owner() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, auth
AS $$
BEGIN
  IF OLD.role !~ '(^|,)\s*owner\s*(,|$)' THEN RETURN CASE TG_OP WHEN 'DELETE' THEN OLD ELSE NEW END; END IF;
  IF TG_OP = 'UPDATE' AND NEW.organization_id = OLD.organization_id AND NEW.role ~ '(^|,)\s*owner\s*(,|$)' THEN RETURN NEW; END IF;
  PERFORM 1 FROM auth.organization WHERE id = OLD.organization_id FOR UPDATE;
  IF FOUND AND NOT EXISTS (SELECT 1 FROM auth.member WHERE organization_id = OLD.organization_id AND id <> OLD.id AND role ~ '(^|,)\s*owner\s*(,|$)') THEN
    RAISE EXCEPTION 'LAST_OWNER' USING ERRCODE = 'check_violation';
  END IF;
  RETURN CASE TG_OP WHEN 'DELETE' THEN OLD ELSE NEW END;
END
$$;--> statement-breakpoint
CREATE TRIGGER member_keep_one_owner BEFORE UPDATE OF role, organization_id OR DELETE ON auth.member FOR EACH ROW EXECUTE FUNCTION auth.keep_one_owner();
--> statement-breakpoint
REVOKE ALL ON FUNCTION auth.keep_one_owner() FROM PUBLIC;
