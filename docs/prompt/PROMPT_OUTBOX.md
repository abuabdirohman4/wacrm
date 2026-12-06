# PROMPT_OUTBOX — antrean kirim lewat WhatsApp Web (app-zx6l2)

Better CRM tidak memakai Cloud API (tanpa `whatsapp_config` terhubung). Pesan yang dikirim dari CRM (tombol kirim di Kotak Masuk, atau API `POST /api/v1/messages` yang dipakai draf Better Life setelah Abu setuju) harus masuk **antrean keluar**; host lokal Better Extension mengambilnya, mengetik di WhatsApp Web, lalu melapor.

## Batas (wajib)
- JANGAN menjalankan perintah shell apa pun; hanya baca dan edit berkas. Pemanggil yang menjalankan tes. Setiap percobaan perintah mengakhiri tugas.
- Tanpa commit/push, DB/produksi, credential, hapus berkas. Hanya sentuh berkas yang disebut di bawah.
- Komentar kode cukup 1 kalimat.

## Fakta yang sudah ada
- `messages.status` CHECK: `'sending','sent','delivered','read','failed'`. `messages.error_code TEXT` ada (migrasi 042). `messages.message_id TEXT` boleh NULL. Unik `(conversation_id, message_id)` dipakai upsert ingest.
- Ingest WA Web (`src/app/api/v1/messages/ingest/route.ts`) menyimpan `message_id = 'waweb:' + external_id` dengan upsert `ignoreDuplicates`.
- `contacts.wa_lid TEXT` (migrasi 062), `contacts.phone` boleh `''`.
- Pola route v1: lihat `src/app/api/v1/messages/ingest/route.ts` (`requireApiKey`, `ok`/`fail`/`toApiErrorResponse`, `SendMessageError`).
- `supabaseAdmin()` dari `@/lib/flows/admin-client` = klien service role.

## 1. Baru: `supabase/migrations/063_waweb_outbox.sql`
```sql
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
  UPDATE messages m SET status = 'failed', error_code = 'sewa_habis' FROM dead WHERE m.id = dead.message_id;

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
```

## 2. Baru: `src/lib/whatsapp/waweb-outbox.ts`
```ts
export const WAWEB_ERROR_CODES = ['chat_tidak_ketemu', 'lid_tidak_cocok', 'tab_tidak_siap', 'bukan_nomor_bisnis'] as const;
export async function queueWebMessage(db: SupabaseClient, accountId: string, args: {
  conversationId: string; contact: { id: string; phone?: string | null; wa_lid?: string | null };
  messageType: string; contentText?: string | null; senderId?: string | null;
}): Promise<{ messageId: string }>
```
- `messageType !== 'text'` → `SendMessageError('waweb_text_only', 'WhatsApp Web only supports text messages', 400)`.
- tanpa `contentText` (trim kosong) → 400 `bad_request`; lebih dari 4096 karakter → 400 `bad_request`.
- kontak tanpa `wa_lid` dan tanpa `phone` (kosong) → 400 `bad_request` `'Contact has no phone number or WhatsApp Web id'`.
- insert `messages` lewat `db`: `{ conversation_id, sender_type: 'agent', sender_id: senderId ?? null, content_type: 'text', content_text, message_id: null, status: 'sending' }` `.select('id').single()`; error → `SendMessageError('db_error', ..., 500)`.
- insert `waweb_outbox` lewat `supabaseAdmin()`: `{ account_id: accountId, message_id: <id baru> }`; error → hapus baris messages tadi (best effort) lalu `SendMessageError('db_error', 'Failed to queue message', 500)`.
- update `conversations` (`db`): `{ last_message_text: contentText, last_message_at: now, updated_at: now }` `.eq('id', conversationId)`.
- kembalikan `{ messageId }`.
Impor `SendMessageError` dari `./send-message` (hati-hati impor melingkar: `send-message.ts` mengimpor `queueWebMessage`; supaya aman, pindahkan TIDAK APA-APA — cukup impor bertipe kelas dari `./send-message`, ESM menangani karena dipakai saat runtime fungsi, bukan saat muat modul).

## 3. `src/lib/whatsapp/send-message.ts`
- `SendMessageParams` tambah `allowWebQueue?: boolean` (komentar: hanya pemanggil yang mewakili manusia/persetujuan Abu).
- Ekstrak blok "Pause any active Flow run" di akhir menjadi fungsi lokal `async function pauseActiveFlowRuns(accountId: string, contactId: string)` (isi sama), panggil di tempat lama.
- Di `sendMessageToConversation`, SETELAH `const contact = conversation.contact;` dan SEBELUM `resolveContactSendTarget`: baca config lebih awal:
  ```ts
  if (params.allowWebQueue) {
    const { data: cfg } = await db.from('whatsapp_config').select('status, phone_number_id').eq('account_id', accountId).maybeSingle();
    if (!cfg || cfg.status !== 'connected' || !cfg.phone_number_id) {
      // Tanpa Cloud API: antre untuk diketik lewat WhatsApp Web.
      const { messageId } = await queueWebMessage(db, accountId, { conversationId, contact, messageType, contentText, senderId });
      await pauseActiveFlowRuns(accountId, contact.id);
      return { messageId, whatsappMessageId: '' };
    }
  }
  ```
  Jalur lama tidak berubah bila `allowWebQueue` tidak diisi.

## 4. `src/app/api/whatsapp/send/route.ts`
Di panggilan `sendMessageToConversation(supabase, accountId, {...})` tambah `allowWebQueue: true`.

## 5. `src/app/api/v1/messages/route.ts`
- Body boleh `conversation_id` (string) sebagai ganti `to`. Bila `conversation_id` ada: lewati `resolveConversationByPhone`, pakai id itu (core sudah memeriksa akun), `contact_id` di respons = `null`, `contact_created: false`, tanpa webhook conversation.created. Bila keduanya kosong: 400 `"'to' or 'conversation_id' is required"` (ganti cek `if (!to)` lama).
- Tambah `allowWebQueue: true` di panggilan core.
- Perbarui komentar header Body.

## 6. Baru: `src/app/api/v1/messages/outbox/route.ts` — `GET`
- `requireApiKey(request, 'messages:ingest')`.
- `limit` dari query, bilangan bulat 1..5, bawaan 1; selain itu 400.
- `ctx.supabase.rpc('claim_waweb_outbox', { p_account_id: ctx.accountId, p_limit: limit })`; error → `fail('db_error', 'Failed to claim outbox', 500)`.
- `ok({ items: data ?? [] })` (200). Setiap item: `{ id, message_id, conversation_id, wa_lid, phone, name, text }`.

## 7. Baru: `src/app/api/v1/messages/outbox/[id]/route.ts` — `POST`
(Ikuti cara route dinamis lain di `src/app/api/v1/contacts/[id]/route.ts` untuk membaca `params`.)
- `requireApiKey(request, 'messages:ingest')`.
- Body: `status` `'sent'|'failed'` (lainnya 400). `sent` wajib `external_id` string 1..200 (trim). `failed` wajib `error` salah satu `WAWEB_ERROR_CODES` (lainnya 400).
- Baca `waweb_outbox` `select('id, message_id, status, external_id')` `.eq('id', id).eq('account_id', ctx.accountId).maybeSingle()`; tidak ada → 404 `not_found`.
- Sudah `sent` dengan `external_id` sama dan permintaan `sent` → 200 `{ id, status: 'sent', duplicate: true }`. Status lain selain `'sending'` → 409 `conflict` `'Outbox item is not in sending state'`.
- `sent`:
  1. ambil `conversation_id` pesan (`messages` by `message_id` baris outbox).
  2. hapus duplikat hasil ingest: `messages.delete().eq('conversation_id', convId).eq('message_id', 'waweb:' + externalId).neq('id', row.message_id)`.
  3. `messages.update({ status: 'sent', message_id: 'waweb:' + externalId }).eq('id', row.message_id)`.
  4. `waweb_outbox.update({ status: 'sent', external_id: externalId, lease_until: null, updated_at: now }).eq('id', id)`.
- `failed`: `messages.update({ status: 'failed', error_code: error })`; `waweb_outbox.update({ status: 'failed', error_code: error, lease_until: null, updated_at: now })`.
- error DB → 500 `db_error`. Balas 200 `{ id, status, duplicate: false }`.

## 8. Tes (baru/ubah), pola mock seperti `src/app/api/v1/messages/ingest/route.test.ts`
- `src/lib/whatsapp/waweb-outbox.test.ts`: (a) teks → insert messages `status:'sending'`, `message_id:null`, insert outbox; (b) `messageType:'image'` → `waweb_text_only`; (c) kontak tanpa wa_lid/phone → 400; (d) insert outbox gagal → hapus messages + `db_error`.
- `src/app/api/v1/messages/outbox/route.test.ts`: limit bawaan 1 diteruskan ke rpc; `limit=9` → 400; item dikembalikan.
- `src/app/api/v1/messages/outbox/[id]/route.test.ts`: sent → delete duplikat dipanggil dengan `'waweb:x1'` lalu update messages `status:'sent'`; failed dengan kode tak dikenal → 400; baris tidak ada → 404; status `queued` → 409; sent ulang external_id sama → 200 `duplicate:true`.
- `src/lib/whatsapp/send-message.test.ts`: tambah tes `allowWebQueue: true` + config tidak ada → `queueWebMessage` dipanggil (mock modul `./waweb-outbox` atau `@/lib/whatsapp/waweb-outbox`), Meta tidak dipanggil; tes lama tetap lolos.
- `src/app/api/v1/messages/route.test.ts`: `conversation_id` tanpa `to` → core dipanggil dengan conversationId itu dan `allowWebQueue: true`, resolver tidak dipanggil; tanpa keduanya → 400.

## 9. `docs/public-api.md`
Tambah bagian `GET /api/v1/messages/outbox` dan `POST /api/v1/messages/outbox/{id}` (scope `messages:ingest`) serta `conversation_id` di `POST /api/v1/messages`, singkat, gaya bagian ingest.

## Cek (dijalankan pemanggil)
`npx vitest run src/app/api/v1/messages src/lib/whatsapp src/app/api/whatsapp` dan `npx tsc --noEmit`.

## Laporan
Tulis `docs/prompt/LAPORAN_OUTBOX.md`: berkas yang diubah, keputusan di luar rencana, hal yang ragu.
