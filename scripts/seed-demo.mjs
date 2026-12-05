// Seed akun demo Better CRM dengan data fiktif; aman diulang (data demo lama dihapus lalu diisi ulang).
// Pakai (di server, butuh .env Better CRM): echo '{"email":"..","password":".."}' | node seed-demo.mjs /path/.env
// Hanya menyentuh baris milik akun demo; berhenti bila akun itu bukan milik email demo.
import { readFileSync } from 'node:fs';

process.loadEnvFile(process.argv[2] ?? '.env');
const { email, password } = JSON.parse(readFileSync(0, 'utf8'));
if (!email?.startsWith('demo.') || !password) throw new Error('email demo harus berawalan "demo." dan password wajib');

const URL_ = process.env.NEXT_PUBLIC_SUPABASE_URL, KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const H = { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' };
async function api(path, opt = {}) {
  const r = await fetch(`${URL_}${path}`, { ...opt, headers: { ...H, ...(opt.headers ?? {}) } });
  const t = await r.text();
  if (!r.ok) throw new Error(`${opt.method ?? 'GET'} ${path.split('?')[0]} ${r.status}: ${t.slice(0, 300)}`);
  return t ? JSON.parse(t) : null;
}
const rest = (p, opt) => api(`/rest/v1/${p}`, opt);
const insert = (t, rows) => rest(t, { method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify(rows) });

// 1. Pengguna demo: buat bila belum ada, selalu samakan password.
const users = await api('/auth/v1/admin/users?per_page=1000');
let user = users.users.find((u) => u.email === email);
if (user) {
  await api(`/auth/v1/admin/users/${user.id}`, { method: 'PUT', body: JSON.stringify({ password, email_confirm: true }) });
} else {
  user = await api('/auth/v1/admin/users', { method: 'POST', body: JSON.stringify({
    email, password, email_confirm: true, user_metadata: { full_name: 'Demo Toko Senja' } }) });
}
const uid = user.id;

// 2. Akun milik pengguna demo (dibuat trigger saat daftar).
const [acc] = await rest(`accounts?owner_user_id=eq.${uid}&select=id,owner_user_id`);
if (!acc || acc.owner_user_id !== uid) throw new Error('akun demo tidak ditemukan');
const aid = acc.id;
await rest(`accounts?id=eq.${aid}`, { method: 'PATCH', body: JSON.stringify({ name: 'Toko Senja (Demo)', default_currency: 'IDR' }) });
await rest(`profiles?user_id=eq.${uid}`, { method: 'PATCH', body: JSON.stringify({ full_name: 'Demo Toko Senja' }) });

// 3. Hapus data demo lama (hanya akun ini). Pesan, tag kontak, dan tahap ikut terhapus lewat cascade.
for (const t of ['deals', 'contact_notes', 'conversations', 'contacts', 'tags', 'pipelines']) {
  await rest(`${t}?account_id=eq.${aid}`, { method: 'DELETE' });
}

// 4. Data fiktif. Waktu relatif ke sekarang supaya selalu tampak baru.
const now = Date.now(), ago = (min) => new Date(now - min * 60_000).toISOString();
const base = { user_id: uid, account_id: aid };

const tags = await insert('tags', [
  { ...base, name: 'Pelanggan baru', color: '#3B82F6' },
  { ...base, name: 'Langganan', color: '#10B981' },
  { ...base, name: 'Komplain', color: '#EF4444' },
  { ...base, name: 'Reseller', color: '#F59E0B' },
]);
const tag = Object.fromEntries(tags.map((t) => [t.name, t.id]));

const people = [
  ['Rina Kartika', '+6289900000101', 'Pelanggan baru'],
  ['Budi Santoso', '+6289900000102', 'Langganan'],
  ['Sari Wulandari', '+6289900000103', 'Reseller'],
  ['Andi Pratama', '+6289900000104', 'Komplain'],
  ['Dewi Lestari', '+6289900000105', 'Langganan'],
  ['Fajar Nugroho', '+6289900000106', 'Pelanggan baru'],
  ['Maya Anggraini', '+6289900000107', 'Reseller'],
  ['Hendra Wijaya', '+6289900000108', 'Langganan'],
];
const contacts = await insert('contacts', people.map(([name, phone]) => ({
  ...base, name, phone, created_at: ago(60 * 24 * 14) })));
await insert('contact_tags', contacts.map((c, i) => ({ contact_id: c.id, tag_id: tag[people[i][2]] })));

// [indeks kontak, status, belum dibaca, [[menit lalu, 'c'|'a', teks], ...]]
const chats = [
  [0, 'open', 2, [[18, 'c', 'Halo kak, kopi susu gula aren literan masih ada?'], [17, 'c', 'Mau pesan 2 buat besok pagi']]],
  [1, 'open', 0, [[95, 'c', 'Pesanan saya yang kemarin sudah dikirim belum ya?'], [90, 'a', 'Sudah kak, resi JNE dikirim lewat chat ini ya 🙏'], [88, 'c', 'Siap, makasih kak!']]],
  [2, 'pending', 1, [[240, 'c', 'Kak, harga reseller untuk 20 botol berapa?'], [230, 'a', 'Untuk 20 botol dapat potongan 15% kak. Mau dikirim ke kota mana?'], [45, 'c', 'Ke Bandung kak, ongkirnya berapa?']]],
  [3, 'open', 1, [[30, 'c', 'Kak botol yang saya terima bocor sedikit 😕'], [29, 'c', 'Bisa diganti?']]],
  [4, 'closed', 0, [[60 * 26, 'c', 'Mau pesan biji kopi 250 gram'], [60 * 25, 'a', 'Siap kak, sudah kami proses ya'], [60 * 25 - 5, 'c', 'Oke, ditunggu']]],
  [5, 'open', 0, [[12, 'c', 'Buka sampai jam berapa kak?'], [10, 'a', 'Sampai jam 21.00 kak, pesan online bisa 24 jam 😊']]],
  [6, 'pending', 0, [[60 * 5, 'a', 'Kak Maya, katalog reseller terbaru sudah kami kirim ya'], [60 * 4, 'c', 'Oke kak, saya cek dulu']]],
];
for (const [ci, status, unread, msgs] of chats) {
  const last = msgs[msgs.length - 1], inbound = msgs.filter((m) => m[1] === 'c'), replies = msgs.filter((m) => m[1] === 'a');
  const [conv] = await insert('conversations', [{
    ...base, contact_id: contacts[ci].id, status, unread_count: unread,
    last_message_text: last[2], last_message_at: ago(last[0]),
    first_inbound_at: inbound.length ? ago(inbound[0][0]) : null,
    last_inbound_at: inbound.length ? ago(inbound[inbound.length - 1][0]) : null,
    last_reply_at: replies.length ? ago(replies[replies.length - 1][0]) : null,
    closed_at: status === 'closed' ? ago(last[0] - 1) : null,
    created_at: ago(msgs[0][0] + 1),
  }]);
  await insert('messages', msgs.map(([min, who, text]) => ({
    conversation_id: conv.id, sender_type: who === 'c' ? 'customer' : 'agent', sender_id: who === 'a' ? uid : null,
    content_type: 'text', content_text: text, status: who === 'c' ? 'read' : 'read', created_at: ago(min) })));
}

const [pipe] = await insert('pipelines', [{ ...base, name: 'Penjualan' }]);
const stages = await insert('pipeline_stages', ['Tanya-tanya', 'Penawaran', 'Menunggu bayar', 'Selesai'].map((name, i) => ({
  pipeline_id: pipe.id, name, position: i, color: ['#94A3B8', '#3B82F6', '#F59E0B', '#10B981'][i] })));
await insert('deals', [
  [0, 0, 'Kopi susu literan x2', 170000, 'open'],
  [2, 1, 'Paket reseller 20 botol', 1530000, 'open'],
  [6, 2, 'Restock reseller Desember', 2400000, 'open'],
  [4, 3, 'Biji kopi 250 gram', 95000, 'won'],
].map(([ci, si, title, value, status]) => ({
  ...base, pipeline_id: pipe.id, stage_id: stages[si].id, contact_id: contacts[ci].id, title, value, currency: 'IDR', status })));
await insert('contact_notes', [
  { ...base, contact_id: contacts[1].id, note_text: 'Suka kopi tanpa gula, pesan tiap Senin.' },
  { ...base, contact_id: contacts[3].id, note_text: 'Kirim botol pengganti, cek kemasan sebelum kirim.' },
]);

console.log(JSON.stringify({ user_id: uid, account_id: aid, contacts: contacts.length, conversations: chats.length }));
