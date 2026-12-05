# PROMPT_STATUS_WAWEB — status WhatsApp ikut jalur WhatsApp Web

Better CRM memakai WhatsApp Web (pesan dicatat lewat `POST /api/v1/messages/ingest`, `message_id` berawalan `waweb:`), bukan Cloud API. Status "WhatsApp tidak terhubung" menyesatkan. Ubah supaya ikut jalur WA Web. TANPA migrasi DB.

## Batas
- Jangan menjalankan perintah shell selain perintah cek di bawah. Tanpa commit/push, DB/produksi, credential, hapus berkas.
- Hanya sentuh berkas yang disebut.

## 1. `src/lib/whatsapp/phone-health.ts`
`PhoneHealth.state` tambah dua nilai: `'web_active' | 'web_idle'`.

## 2. `src/app/api/whatsapp/health/route.ts`
Di cabang `!config || config.status !== 'connected' || !config.phone_number_id`, ganti `return reply({ state: 'disconnected', ...EMPTY })` dengan:
```ts
const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
const { data: recent } = await supabase
  .from('messages')
  .select('id, conversations!inner(account_id)')
  .eq('conversations.account_id', accountId)
  .like('message_id', 'waweb:%')
  .gte('created_at', since)
  .limit(1)
return reply({ state: recent && recent.length > 0 ? 'web_active' : 'web_idle', ...EMPTY })
```
Komentar satu baris: tanpa Cloud API, status ikut pesan WhatsApp Web 24 jam terakhir.

## 3. `src/components/dashboard/whatsapp-health-chip.tsx`
- label: `web_active` → `t('webActive')`, `web_idle` → `t('webIdle')` (sebelum cabang lain).
- dot: `web_active` → `DOT_CLASS.GREEN`, `web_idle` → `DOT_CLASS.UNKNOWN`.
- `href`: untuk state web arahkan ke `/inbox`, selain itu tetap `/settings?tab=whatsapp`.

## 4. `messages/*.json` (en, id, es, pt, ko)
Di objek `Dashboard.overview.health` (tempat kunci `disconnected`), tambah setelah `disconnected`:
- en: `"webActive": "WhatsApp Web active"`, `"webIdle": "WhatsApp Web waiting for chats"`
- id: `"webActive": "WhatsApp Web aktif"`, `"webIdle": "WhatsApp Web menunggu chat"`
- es: `"webActive": "WhatsApp Web activo"`, `"webIdle": "WhatsApp Web esperando chats"`
- pt: `"webActive": "WhatsApp Web ativo"`, `"webIdle": "WhatsApp Web aguardando conversas"`
- ko: `"webActive": "WhatsApp Web 활성"`, `"webIdle": "WhatsApp Web 채팅 대기 중"`
Edit teks persis, jangan memformat ulang berkas JSON.

## 5. `src/lib/dashboard/overview.ts`
Di `setupSteps`, langkah whatsapp: `done: setup.whatsappConnected || setup.hasConversations`. Komentar satu baris: percakapan dari WhatsApp Web juga berarti nomor sudah tersambung. Perbarui tes `overview` yang ada bila ada yang memeriksa ini, dan tambah satu tes: `whatsappConnected: false, hasConversations: true` → langkah whatsapp `done: true`.

## 6. `src/app/(dashboard)/inbox/page.tsx`
Di `checkConnection` (sekitar baris 230), setelah membaca `whatsapp_config`: bila status bukan `connected`, cek apakah akun punya percakapan:
```ts
const { count } = await supabase
  .from("conversations")
  .select("id", { count: "exact", head: true })
  .eq("account_id", accountId);
setWhatsappConnected(data?.status === "connected" || (count ?? 0) > 0);
```
(ganti baris `setWhatsappConnected(data?.status === "connected");`).

## Cek (boleh dijalankan)
`npx vitest run src/lib/dashboard src/i18n src/app/api/whatsapp` dan `npx tsc --noEmit`.
