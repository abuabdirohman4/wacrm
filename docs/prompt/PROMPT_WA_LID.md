# PROMPT_WA_LID — ingest tanpa nomor, kunci kontak `wa_lid`

WhatsApp Web tidak lagi menampilkan nomor pembeli; yang tersedia hanya LID (id samaran, mis. `123456789012345@lid`). Endpoint `POST /api/v1/messages/ingest` harus bisa mencatat pesan dengan `wa_lid` saja; nomor diisi belakangan.

Fakta skema: `contacts.phone TEXT NOT NULL`; indeks unik `(account_id, phone_normalized) WHERE phone_normalized <> ''`, jadi `phone = ''` boleh dan tidak bentrok.

## Batas
- Jangan menjalankan perintah shell selain perintah cek di bawah. Tanpa commit/push, DB/produksi, credential, hapus berkas. Hanya sentuh berkas yang disebut.

## 1. Baru: `supabase/migrations/062_contacts_wa_lid.sql`
```sql
-- WhatsApp Web LID: id kontak samaran saat nomor tidak tampil (app-dzo3d).
ALTER TABLE contacts ADD COLUMN IF NOT EXISTS wa_lid TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_contacts_account_wa_lid
  ON contacts (account_id, wa_lid) WHERE wa_lid IS NOT NULL;
```

## 2. `src/lib/whatsapp/resolve-conversation.ts`
- Export fungsi `findOrCreateConversationRow` (tambah `export`, isi tidak berubah).
- Tambah fungsi baru diekspor:
```ts
export async function resolveConversationByWaLid(
  db: SupabaseClient, accountId: string, waLid: string,
  phone?: string | null, name?: string | null
): Promise<ResolvedConversation>
```
Urutan:
  1. Cari kontak `contacts` dengan `account_id = accountId` dan `wa_lid = waLid` (`.limit(1)`). Ketemu → pakai. Bila `name` diberi dan nama kontak sekarang kosong atau sama dengan nilai lama `phone`/`''`, biarkan (jangan timpa nama yang sudah diedit manusia).
  2. Tidak ketemu dan `phone` diberi → panggil `resolveConversationByPhone(db, accountId, phone, name, { requireWhatsAppConfig: false })`, lalu `update({ wa_lid: waLid }).eq('id', contactId).is('wa_lid', null)` dan kembalikan hasilnya.
  3. Tidak ketemu dan tanpa `phone` → insert kontak `{ account_id, user_id: ownerUserId, phone: '', name: name || 'WhatsApp ' + waLid.slice(-4), wa_lid: waLid }`. `ownerUserId` dari `resolveAuditUserId` (pola sama dengan `resolveConversationByPhone`, termasuk pemetaan `ContactError` ke `SendMessageError`). Bila insert gagal karena unik (`isUniqueViolation`) → cari ulang by `wa_lid`.
  4. Percakapan: `findOrCreateConversationRow(db, accountId, contactId, ownerUserId)` (untuk langkah 1 ambil `ownerUserId` juga lewat `resolveAuditUserId`).
  Error DB → `SendMessageError('db_error', ..., 500)`.

## 3. `src/app/api/v1/messages/ingest/route.ts`
- `phone` jadi opsional; tambah `wa_lid` opsional (string, trim, maks 40, hanya `[0-9A-Za-z@._:-]`, selain itu 400). Minimal salah satu dari `phone` atau `wa_lid` → bila keduanya kosong: 400 `"'phone' or 'wa_lid' is required"`.
- Bila `wa_lid` ada → `resolveConversationByWaLid(ctx.supabase, ctx.accountId, waLid, phone || null, name ?? null)`; selain itu jalur lama `resolveConversationByPhone(..., { requireWhatsAppConfig: false })`.
- Perbarui komentar header Body: `"phone"` opsional bila `wa_lid` ada; `"wa_lid": "123456789012345@lid"`.

## 4. `src/app/api/v1/messages/ingest/route.test.ts`
Mock `@/lib/whatsapp/resolve-conversation` sekarang juga `resolveConversationByWaLid`. Tambah tes:
1. `{ wa_lid: '123@lid', name: 'Rina', direction: 'in', text: 'hai', external_id: 'x1' }` tanpa phone → 201, `resolveConversationByWaLid` dipanggil `('123@lid', null, 'Rina')` pada argumen 3-5, `resolveConversationByPhone` tidak.
2. tanpa phone dan tanpa wa_lid → 400.
3. `wa_lid` berisi spasi/karakter aneh (`'ab cd'`) → 400.
Tes lama tetap lolos.

## 5. `docs/public-api.md`
Di bagian `POST /api/v1/messages/ingest`: tambah `wa_lid` ke contoh JSON dan satu paragraf: "`phone` or `wa_lid` is required. `wa_lid` is WhatsApp's private contact id (`…@lid`) for chats where the number is hidden; the contact is created without a phone and keeps receiving messages by `wa_lid` after a phone is added later."

## Cek (boleh dijalankan)
`npx vitest run src/app/api/v1/messages src/lib/whatsapp` dan `npx tsc --noEmit`.
