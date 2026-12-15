-- PostgreSQL 18 names NOT NULL constraints; 0011 left the old table's names. Only names change; older versions have no such rows.
DO $$
DECLARE named record;
BEGIN
  FOR named IN
    SELECT conname FROM pg_constraint
    WHERE contype = 'n' AND conrelid = 'malm.secrets'::regclass AND conname LIKE 'connections\_%\_not\_null'
  LOOP
    EXECUTE format('ALTER TABLE malm.secrets RENAME CONSTRAINT %I TO %I', named.conname, 'secrets_' || substr(named.conname, length('connections_') + 1));
  END LOOP;
END $$;
