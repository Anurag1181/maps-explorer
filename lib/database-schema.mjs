// Private schema: never expose the server database credential to the browser.
export const schemaSQL = `
CREATE SCHEMA IF NOT EXISTS explorer;
REVOKE ALL ON SCHEMA explorer FROM PUBLIC;
CREATE TABLE IF NOT EXISTS explorer.schema_migrations (version integer PRIMARY KEY);
CREATE TABLE IF NOT EXISTS explorer.workspaces (
  namespace text PRIMARY KEY,
  revision bigint NOT NULL DEFAULT 0,
  dashboard text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS explorer.records (
  namespace text NOT NULL REFERENCES explorer.workspaces(namespace) ON DELETE CASCADE,
  field text NOT NULL,
  value text,
  revision bigint NOT NULL,
  PRIMARY KEY (namespace, field)
);
CREATE INDEX IF NOT EXISTS records_changes ON explorer.records(namespace, revision);
CREATE TABLE IF NOT EXISTS explorer.photo_records (
  namespace text NOT NULL REFERENCES explorer.workspaces(namespace) ON DELETE CASCADE,
  place_id text NOT NULL,
  record_key text NOT NULL,
  value jsonb NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '90 days',
  PRIMARY KEY (namespace, place_id, record_key)
);
CREATE INDEX IF NOT EXISTS photo_records_lookup ON explorer.photo_records(namespace, place_id, recorded_at DESC);
CREATE INDEX IF NOT EXISTS photo_records_expiry ON explorer.photo_records(expires_at);
ALTER TABLE explorer.workspaces ENABLE ROW LEVEL SECURITY;
ALTER TABLE explorer.records ENABLE ROW LEVEL SECURITY;
ALTER TABLE explorer.photo_records ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA explorer FROM PUBLIC;
INSERT INTO explorer.schema_migrations(version) VALUES (1) ON CONFLICT DO NOTHING;
`;
