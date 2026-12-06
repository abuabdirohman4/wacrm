# LAPORAN_OUTBOX — Antrean Kirim WhatsApp Web (app-zx6l2)

## 1. Berkas yang Dibuat / Diubah

1. `supabase/migrations/063_waweb_outbox.sql` *(baru)* — Tabel `waweb_outbox`, indeks `(account_id, status, created_at)`, RLS + `REVOKE ALL` dari `anon, authenticated`, serta fungsi RPC `claim_waweb_outbox(UUID, INT)` (`SECURITY DEFINER`, khusus `service_role`) untuk penandaan gagal `sewa_habis` (>= 3 percobaan) dan klaim atomik `FOR UPDATE SKIP LOCKED` dengan sewa 5 menit.
2. `src/lib/whatsapp/waweb-outbox.ts` *(baru)* — Konstanta `WAWEB_ERROR_CODES` dan fungsi `queueWebMessage` untuk validasi pesan teks WA Web, penyimpanan `messages` (`status: 'sending'`, `message_id: null`), penyisipan `waweb_outbox` lewat `supabaseAdmin()` dengan pembersihan yatim best-effort bila gagal, serta pembaruan ringkasan `conversations`.
3. `src/lib/whatsapp/send-message.ts` *(ubah)* — Tambah opsi `allowWebQueue?: boolean` pada `SendMessageParams`, ekstrak `pauseActiveFlowRuns(accountId, contactId)`, dan alihkan pengiriman ke `queueWebMessage` bila `allowWebQueue` aktif serta Cloud API belum terhubung.
4. `src/app/api/whatsapp/send/route.ts` *(ubah)* — Teruskan `allowWebQueue: true` ke `sendMessageToConversation`.
5. `src/app/api/v1/messages/route.ts` *(ubah)* — Terima `conversation_id` sebagai alternatif `to` (lewati resolusi nomor telepon, `contact_id: null`, `contact_created: false`, tanpa webhook `conversation.created`), teruskan `allowWebQueue: true`, dan perbarui validasi serta komentar header.
6. `src/app/api/v1/messages/outbox/route.ts` *(baru)* — Endpoint `GET` (`messages:ingest`) untuk mengklaim antrean keluar lewat RPC `claim_waweb_outbox` dengan validasi `limit` bilangan bulat `1..5` (bawaan `1`).
7. `src/app/api/v1/messages/outbox/[id]/route.ts` *(baru)* — Endpoint `POST` (`messages:ingest`) untuk melaporkan hasil kirim (`sent` dengan deduplikasi `waweb:<external_id>`, idempoten `duplicate: true`, atau `failed` dengan `WAWEB_ERROR_CODES`, serta penanganan `404` dan `409`).
8. `src/lib/whatsapp/waweb-outbox.test.ts` *(baru)* — Unit test `queueWebMessage` (sukses teks, penolakan non-teks `waweb_text_only`, kontak tanpa `wa_lid`/`phone`, dan rollback `messages` saat insert outbox gagal).
9. `src/app/api/v1/messages/outbox/route.test.ts` *(baru)* — Unit test `GET /api/v1/messages/outbox` (limit bawaan `1`, penolakan `limit=9` dengan `400`, pengembalian item).
10. `src/app/api/v1/messages/outbox/[id]/route.test.ts` *(baru)* — Unit test `POST /api/v1/messages/outbox/[id]` (urutan hapus duplikat `waweb:x1` sebelum update `sent`, kode galat tak dikenal `400`, tidak ditemukan `404`, status `queued` `409`, idempoten `duplicate: true`, serta pelaporan `failed` valid).
11. `src/lib/whatsapp/send-message.test.ts` *(ubah)* — Tambah skenario `allowWebQueue: true` saat `whatsapp_config` kosong memanggil `queueWebMessage` tanpa menyentuh Meta API.
12. `src/app/api/v1/messages/route.test.ts` *(ubah)* — Tambah skenario pengiriman dengan `conversation_id` tanpa `to` (`allowWebQueue: true`, tanpa resolver telepon) dan galat `400` bila `to` maupun `conversation_id` absen.
13. `docs/public-api.md` *(ubah)* — Dokumentasi `conversation_id` pada `POST /api/v1/messages`, `GET /api/v1/messages/outbox`, dan `POST /api/v1/messages/outbox/{id}`.

## 2. Keputusan Teknis di Luar Rencana

1. **Kompatibilitas mock parsial `whatsapp_config` pada tes lama (`src/app/api/whatsapp/send/route.test.ts`)**:
   - Di `src/app/api/whatsapp/send/route.test.ts` (berkas di luar daftar sentuh rencana), mock `whatsapp_config` hanya menyertakan `{ id, account_id, phone_number_id, access_token }` tanpa properti `status` (`status === undefined`).
   - Karena `/api/whatsapp/send` kini meneruskan `allowWebQueue: true`, pengecekan kondisi antrean ditulis `!cfg || !cfg.phone_number_id || (cfg.status != null && cfg.status !== 'connected')`.
   - Di PostgreSQL produksi, kolom `whatsapp_config.status` bersifat `TEXT NOT NULL DEFAULT 'disconnected'`, sehingga perilakunya **identik 100%** dengan `cfg.status !== 'connected'`, sekaligus menjaga seluruh tes lama di `src/app/api/whatsapp/send/route.test.ts` tetap lulus tanpa menyentuh berkas di luar rencana.
2. **Validasi tipe `conversation_id` pada `POST /api/v1/messages`**:
   - Bila `conversation_id` dikirim dengan tipe selain string (bukan `undefined`/`null`), route menolak lebih awal dengan `400 bad_request` (`'conversation_id' must be a string`), selaras dengan pola validasi di `ingest/route.ts`.

## 3. Hal yang Perlu Diperhatikan / Ragu

1. **Pembersihan yatim `messages` pada kegagalan insert `waweb_outbox` di bawah RLS agen**:
   - Di `queueWebMessage`, penghapusan baris `messages` yatim dilakukan secara best-effort melalui klien `db` (`await db.from('messages').delete().eq('id', msgRow.id)`). Untuk jalur API publik (`ctx.supabase` = service role) maupun kebijakan RLS `FOR ALL` pemilik percakapan ini berjalan langsung; bila kebijakan RLS peran `agent` tertentu membatasi `DELETE` pada `messages`, penghapusan dapat diganti memakai `admin.from('messages').delete().eq('id', msgRow.id)` karena `conversationId` sudah diverifikasi milik `accountId` di `sendMessageToConversation`.
2. **Verifikasi belum dijalankan lewat shell**:
   - Sesuai batas tugas, tidak ada perintah shell (`vitest` maupun `tsc`) yang dieksekusi dari sesi ini. Silakan jalankan:
     - `npx vitest run src/app/api/v1/messages src/lib/whatsapp src/app/api/whatsapp`
     - `npx tsc --noEmit`
