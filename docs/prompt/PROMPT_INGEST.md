# PROMPT_INGEST — endpoint catat pesan dari WhatsApp Web

Repo Next.js + Supabase (Better CRM). Tambah endpoint publik yang MENCATAT pesan (tanpa mengirim lewat Meta) supaya chat dari WhatsApp Web masuk inbox CRM.

## Batas
- Jangan menjalankan perintah shell selain perintah cek yang diizinkan. Tanpa commit/push, tanpa DB/produksi, tanpa credential, jangan hapus berkas.
- Hanya sentuh 4 berkas di bawah (3 ubah, 2 baru).

## 1. `src/lib/api-keys/scopes.ts`
Tambah scope `'messages:ingest'` di `API_SCOPES` (setelah `'messages:read'`) dan deskripsinya di `SCOPE_DESCRIPTIONS`:
`'messages:ingest': 'Record messages from an external channel (e.g. WhatsApp Web) without sending'`.

## 2. `src/lib/whatsapp/resolve-conversation.ts`
`resolveConversationByPhone(db, accountId, phone, name?, opts?: { requireWhatsAppConfig?: boolean })`.
Default `true` (perilaku lama tidak berubah). Bila `opts?.requireWhatsAppConfig === false`, lewati blok cek `whatsapp_config`. Pesan error nomor tidak valid tetap sama.

## 3. Baru: `src/app/api/v1/messages/ingest/route.ts`
Pola ikuti `src/app/api/v1/messages/route.ts` (komentar header, `requireApiKey`, `ok`/`fail`/`toApiErrorResponse`, tangkap `SendMessageError` lalu `fail(err.code, err.message, err.status)`).

- `const ctx = await requireApiKey(request, 'messages:ingest');`
- Body JSON:
  - `phone` string wajib (E.164, diteruskan ke resolver)
  - `name` string opsional
  - `direction` wajib `'in'` atau `'out'`
  - `text` string wajib, di-trim, tidak kosong, maks 4096 karakter
  - `external_id` string wajib, maks 200 karakter (kunci idempoten dari WA Web)
  - `sent_at` string ISO opsional; tidak valid (`Number.isNaN(Date.parse)`) → 400; kosong → waktu sekarang
- Validasi semua field DULU (400 `bad_request` dengan pesan jelas) sebelum memanggil resolver.
- `resolveConversationByPhone(ctx.supabase, ctx.accountId, phone, name ?? null, { requireWhatsAppConfig: false })`.
- Insert idempoten:
  ```ts
  const { data: rows, error } = await ctx.supabase.from('messages').upsert({
    conversation_id, sender_type: direction === 'in' ? 'customer' : 'agent',
    content_type: 'text', content_text: text,
    message_id: `waweb:${external_id}`,
    status: direction === 'in' ? 'delivered' : 'sent',
    created_at: sentAt,
  }, { onConflict: 'conversation_id,message_id', ignoreDuplicates: true }).select('id');
  ```
  error → `fail('db_error', 'Failed to record message', 500)`.
- `rows` kosong = duplikat: balas `ok({ message_id: null, conversation_id, contact_id, contact_created, duplicate: true }, 200)` tanpa mengubah percakapan.
- Bila baru dan `direction === 'in'`:
  - `await ctx.supabase.rpc('bump_conversation_on_inbound', { p_conversation_id, p_last_message_text: text })`
  - `await ctx.supabase.from('conversations').update({ last_inbound_at: sentAt }).eq('id', conversation_id)`
  - buka lagi percakapan tertutup: `.update({ status: 'open', closed_at: null }).eq('id', conversation_id).eq('status', 'closed')`
- Bila baru dan `direction === 'out'`:
  `update({ last_message_text: text, last_message_at: sentAt, last_reply_at: sentAt, updated_at: new Date().toISOString() }).eq('id', conversation_id)`
- Bila `resolved.conversationCreated`: `after(() => dispatchWebhookEvent(ctx.supabase, ctx.accountId, 'conversation.created', {...}))` seperti route kirim.
- Balas 201: `{ message_id: rows[0].id, conversation_id, contact_id, contact_created, duplicate: false }`.
- JANGAN memicu flow, automation, AI, atau pengiriman Meta.

## 4. Baru: `src/app/api/v1/messages/ingest/route.test.ts`
Pola mock seperti `src/app/api/v1/messages/route.test.ts` (mock `next/server` after, `@/lib/auth/api-context`, `@/lib/whatsapp/resolve-conversation`, `@/lib/webhooks/deliver`). Supabase palsu: `from(table)` mengembalikan builder berantai (`upsert`, `select`, `update`, `eq`) yang merekam panggilan; `rpc` vi.fn.
Tes:
1. inbound baru → 201, upsert berisi `message_id: 'waweb:abc'`, `sender_type: 'customer'`; rpc `bump_conversation_on_inbound` dipanggil; resolver dipanggil dengan `{ requireWhatsAppConfig: false }`.
2. duplikat (upsert select → `[]`) → 200 `duplicate: true`, rpc tidak dipanggil.
3. outbound → `sender_type: 'agent'`, rpc tidak dipanggil, update conversations berisi `last_reply_at`.
4. 400 untuk `direction: 'x'`, `text` kosong, `external_id` hilang, `sent_at: 'kemarin'`; resolver tidak dipanggil.

## Cek (boleh dijalankan)
`npx vitest run src/app/api/v1/messages src/lib/api-keys` dan `npx tsc --noEmit`.
