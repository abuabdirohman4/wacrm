ALTER TABLE contacts
  ADD COLUMN IF NOT EXISTS followup_count INT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS followup_stopped_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS utm_labels (
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  utm_value TEXT NOT NULL,
  label TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (account_id, utm_value)
);

ALTER TABLE utm_labels ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS utm_labels_member ON utm_labels;
DROP POLICY IF EXISTS utm_labels_select ON utm_labels;
DROP POLICY IF EXISTS utm_labels_insert ON utm_labels;
DROP POLICY IF EXISTS utm_labels_update ON utm_labels;
DROP POLICY IF EXISTS utm_labels_delete ON utm_labels;

CREATE POLICY utm_labels_select ON utm_labels FOR SELECT
  USING (is_account_member(account_id));
CREATE POLICY utm_labels_insert ON utm_labels FOR INSERT
  WITH CHECK (is_account_member(account_id, 'agent'));
CREATE POLICY utm_labels_update ON utm_labels FOR UPDATE
  USING (is_account_member(account_id, 'agent'))
  WITH CHECK (is_account_member(account_id, 'agent'));
CREATE POLICY utm_labels_delete ON utm_labels FOR DELETE
  USING (is_account_member(account_id, 'agent'));

GRANT SELECT, INSERT, UPDATE, DELETE ON utm_labels TO authenticated, service_role;
