# PROMPT_INGEST_MEDIA — ingest WhatsApp Web menerima berkas media (app-4f6yt)

`POST /api/v1/messages/ingest` sekarang hanya JSON teks. Ekstensi WA Web akan mengirim foto/video/stiker/pesan suara/dokumen. UI sudah bisa menampilkan media dari `messages.content_type` (`image|video|audio|document`) + `messages.media_url`; bucket publik `chat-media` (16 MB, MIME terbatas, migrasi 023) sudah ada. TANPA migrasi DB.

## Batas
- JANGAN menjalankan perintah shell apa pun; hanya baca dan edit berkas. Setiap percobaan perintah mengakhiri tugas. Pemanggil yang menjalankan tes.
- Tanpa commit/push, DB/produksi, credential, hapus berkas. Hanya sentuh berkas yang disebut.

## 1. `src/app/api/v1/messages/ingest/route.ts`
Terima DUA bentuk body:
- `application/json` (perilaku lama, tidak berubah).
- `multipart/form-data` (baru): field teks sama dengan JSON (`phone`, `wa_lid`, `name`, `direction`, `text`, `external_id`, `sent_at`) ditambah:
  - `media_type`: wajib bila ada `file`; salah satu `image|video|audio|document|sticker`, selain itu 400.
  - `file`: `File`, wajib di multipart. Ukuran > `MEDIA_MAX_BYTES` (`@/lib/storage/upload-media`) → 413 `payload_too_large` `"'file' must be at most 16 MB"`. MIME dinormalisasi dengan `normalizeMimeType` (`@/lib/whatsapp/mirror-inbound-media`); bila tidak ada di daftar izin di bawah → 415 `unsupported_media_type`.
  - Daftar izin (sama dengan bucket 023): `image/png image/jpeg image/webp video/mp4 video/3gpp audio/ogg audio/mpeg audio/aac audio/mp4 audio/amr application/pdf text/plain` + MIME Office yang ada di migrasi 023 (`application/msword`, `application/vnd.ms-excel`, `application/vnd.ms-powerpoint`, dan tiga `application/vnd.openxmlformats-officedocument.*`). Taruh sebagai konstanta `WAWEB_MEDIA_MIME` di berkas ini.
- Cara bedakan: `request.headers.get('content-type')` diawali `multipart/form-data` → `await request.formData()`, ubah field string ke objek `body` yang sama lalu validasi lama tetap dipakai (refactor kecil: satu objek `body: Record<string, unknown>` untuk kedua bentuk).
- `text` jadi OPSIONAL bila ada `file` (caption); tetap wajib tanpa file. Batas 4096 tetap.
- Validasi semua dulu, baru resolver (pola lama).
- Upload (setelah resolver, sebelum upsert pesan), pakai `ctx.supabase.storage` (service role):
  ```ts
  const path = buildMediaPath(ctx.accountId, mirrorFileName({ mediaId: safeId, mimeType: mime, fileName: file.name || null }), null, 'waweb');
  // safeId = externalId.replace(/[^A-Za-z0-9_-]+/g, '_').slice(0, 60)
  await ctx.supabase.storage.from(MIRROR_BUCKET).upload(path, new Uint8Array(await file.arrayBuffer()), { contentType: mime, cacheControl: '31536000', upsert: true });
  const media_url = ctx.supabase.storage.from(MIRROR_BUCKET).getPublicUrl(path).data.publicUrl;
  ```
  Galat upload → 502 `storage_error` `"Failed to store media"` (pesan TIDAK dicatat). `mirrorFileName`, `MIRROR_BUCKET` dari `@/lib/whatsapp/mirror-inbound-media`; `buildMediaPath` dari `@/lib/storage/upload-media`.
- Upsert pesan: `content_type` = `media_type` kecuali `sticker` → `'image'`; `media_url`; `content_text` = `text || null`, untuk `document` tanpa caption = nama berkas (`file.name`) bila ada. Sisanya sama (message_id `waweb:<external_id>`, onConflict sama, duplikat = 200 `duplicate: true`).
- `last_message_text` di percakapan (rpc `bump_conversation_on_inbound` dan update keluar): pakai `text` bila ada, selain itu label `[foto]`/`[video]`/`[stiker]`/`[pesan suara]`/`[dokumen]` sesuai `media_type`.
- Perbarui komentar header: tambahkan bentuk multipart dan field `media_type`, `file`.

## 2. `src/app/api/v1/messages/ingest/route.test.ts`
Tambah tes (pakai `new Request(url, { method: 'POST', body: formData })` dengan `FormData` + `new File([...], 'a.jpg', { type: 'image/jpeg' })`; supabase palsu ditambah `storage.from()` dengan `upload` vi.fn → `{ error: null }` dan `getPublicUrl` → `{ data: { publicUrl: 'https://x/a.jpg' } }`):
1. multipart foto tanpa text → 201; upload dipanggil dengan path diawali `account-<acc>/waweb/`, `contentType: 'image/jpeg'`, `upsert: true`; upsert pesan `content_type: 'image'`, `media_url: 'https://x/a.jpg'`, `content_text: null`; rpc bump dipanggil dengan `p_last_message_text: '[foto]'`.
2. `media_type: 'sticker'` + `image/webp` → `content_type: 'image'`.
3. MIME `application/zip` → 415, upload tidak dipanggil, resolver tidak dipanggil.
4. `media_type` tidak valid → 400.
5. upload error → 502, upsert pesan tidak dipanggil.
6. JSON tanpa `text` tetap 400 (perilaku lama).
Tes lama tetap lolos.

## 3. `docs/public-api.md`
Di bagian ingest: satu paragraf + contoh `curl -F` untuk multipart (`media_type`, `file`, caption lewat `text`), batas 16 MB dan daftar jenis; sebut `sticker` disimpan sebagai gambar.

## Cek (oleh pemanggil)
`npx vitest run src/app/api/v1/messages/ingest` dan `npx tsc --noEmit`.
