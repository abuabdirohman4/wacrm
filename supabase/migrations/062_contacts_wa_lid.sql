-- WhatsApp Web LID: id kontak samaran saat nomor tidak tampil (app-dzo3d).
ALTER TABLE contacts ADD COLUMN IF NOT EXISTS wa_lid TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_contacts_account_wa_lid
  ON contacts (account_id, wa_lid) WHERE wa_lid IS NOT NULL;
