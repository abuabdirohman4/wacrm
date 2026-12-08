ALTER TABLE contacts
  ADD COLUMN IF NOT EXISTS order_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS order_total NUMERIC,
  ADD COLUMN IF NOT EXISTS followup_at DATE,
  ADD COLUMN IF NOT EXISTS testimoni_status TEXT
    CHECK (testimoni_status IN ('diminta','membalas','diizinkan','ditolak')),
  ADD COLUMN IF NOT EXISTS testimoni_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS utm_source TEXT,
  ADD COLUMN IF NOT EXISTS utm_campaign TEXT,
  ADD COLUMN IF NOT EXISTS utm_content TEXT;
CREATE INDEX IF NOT EXISTS idx_contacts_account_followup ON contacts(account_id, followup_at);
