-- Antrean kirim WhatsApp Web: pesan dari CRM diketik oleh host lokal Better Extension (app-zx6l2).
CREATE TABLE IF NOT EXISTS waweb_outbox (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  message_id UUID NOT NULL UNIQUE REFERENCES messages(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sending', 'sent', 'failed')),
  attempts INT NOT NULL DEFAULT 0,
  lease_until TIMESTAMPTZ,
  error_code TEXT,
  external_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_waweb_outbox_account_status
  ON waweb_outbox (account_id, status, created_at);
ALTER TABLE waweb_outbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON waweb_outbox FROM anon, authenticated;

-- Klaim atomik: item antre (atau sewa habis) jadi 'sending' dengan sewa 5 menit; maks 3 percobaan.
CREATE OR REPLACE FUNCTION claim_waweb_outbox(p_account_id UUID, p_limit INT)
RETURNS TABLE (id UUID, message_id UUID, conversation_id UUID, wa_lid TEXT, phone TEXT, name TEXT, text TEXT)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  -- Sewa habis setelah 3 percobaan = gagal final.
  WITH dead AS (
    UPDATE waweb_outbox o SET status = 'failed', error_code = 'sewa_habis', lease_until = NULL, updated_at = NOW()
    WHERE o.account_id = p_account_id AND o.status = 'sending' AND o.lease_until < NOW() AND o.attempts >= 3
    RETURNING o.message_id
  )
  UPDATE messages m SET status = 'failed', error_title = 'sewa_habis' FROM dead WHERE m.id = dead.message_id;

  RETURN QUERY
  WITH picked AS (
    SELECT o.id FROM waweb_outbox o
    WHERE o.account_id = p_account_id
      AND (o.status = 'queued' OR (o.status = 'sending' AND o.lease_until < NOW()))
      AND o.attempts < 3
    ORDER BY o.created_at
    LIMIT GREATEST(1, LEAST(p_limit, 5))
    FOR UPDATE SKIP LOCKED
  ), claimed AS (
    UPDATE waweb_outbox o SET status = 'sending', attempts = o.attempts + 1,
      lease_until = NOW() + INTERVAL '5 minutes', updated_at = NOW()
    FROM picked WHERE o.id = picked.id
    RETURNING o.id, o.message_id, o.created_at
  )
  SELECT c.id, c.message_id, m.conversation_id, ct.wa_lid, ct.phone, ct.name, m.content_text
  FROM claimed c
  JOIN messages m ON m.id = c.message_id
  JOIN conversations v ON v.id = m.conversation_id
  JOIN contacts ct ON ct.id = v.contact_id
  ORDER BY c.created_at;
END;
$$;
REVOKE EXECUTE ON FUNCTION claim_waweb_outbox(UUID, INT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION claim_waweb_outbox(UUID, INT) TO service_role;
