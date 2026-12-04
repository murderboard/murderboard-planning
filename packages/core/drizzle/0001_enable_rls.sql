-- Supabase publishes every table in the public schema through its REST API, and the publishable key is
-- visible in the browser. Turning on row-level security with no policies makes that API see nothing.
-- The app is unaffected: it connects as the database owner, which bypasses RLS.
DO $$
DECLARE t text;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
