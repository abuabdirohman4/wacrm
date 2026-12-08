# PROMPT_CS — Better CRM untuk CS (manajemen pelanggan)

Kartu: sb-q6lh (second-brain), app kerja: lihat `bd show` kartu `[bcrm] Halaman Tugas CS`.
Disetujui Abu 8 Des 2026: Better CRM difokuskan ke manajemen pelanggan, bukan balas chat.

## Tujuan

CS membuka satu halaman tiap pagi dan langsung tahu siapa yang harus dihubungi hari ini.
Chat tetap dibalas lewat WhatsApp Web; CRM hanya memberi tombol "Buka WA" (tautan `https://wa.me/<nomor>`).

Empat fitur:
1. **Tugas CS harian** — belum bayar, follow-up hari ini, waktunya minta testimoni.
2. **List building** — pembeli lunas sebagai calon pembeli produk berikutnya, dengan tanda sudah ditawari produk apa.
3. **Asal iklan per pembeli** — UTM per kontak, laporan kampanye/iklan mana menghasilkan pembeli lunas.
4. **Status testimoni** — diminta, membalas, diizinkan tayang, ditolak.

## Keadaan sekarang (baca dulu)

- Tahap pelanggan disimpan sebagai **tag** bernama `1 tanya belum order`, `2 checkout ditinggal`, `3 order belum dibayar`, `4 janji bayar`, `5 lunas` (awalan angka + spasi). Kenali tahap dengan regex `^([1-5]) ` pada `tags.name`, jangan dengan id.
- Custom field (`custom_fields`, `contact_custom_values`) hanya bertipe teks; JANGAN dipakai untuk fitur ini.
- Komponen tabel standar: `src/components/ui/table-pager.tsx` (`PageSizeSelect` kiri atas, `TablePager` di bawah, 50/100/200). Tabel wajib bisa diurutkan per kolom (lihat `src/app/(dashboard)/contacts/page.tsx`).
- Sidebar: `src/components/layout/sidebar.tsx` (array nav baris ±91).
- i18n: `messages/{en,id,es,ko,pt}.json`. Semua teks baru masuk ke kelima berkas (id = bahasa utama, lainnya boleh Inggris).
- Warna chip tag: `color-mix(in srgb, ${color} 55%, var(--chip-ink))` (pola di `contacts/page.tsx`).
- Data terikat `account_id` (bukan `user_id`). Ikuti pola query yang sudah ada di `contacts/page.tsx`.

## Langkah

### 1. Migrasi `supabase/migrations/066_cs_pelanggan.sql`

```sql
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
```
Tabel lama sudah punya RLS + GRANT, jadi tidak perlu policy baru. Tambahkan kolom ke tipe `Contact` di `src/types/index.ts`.

"Sudah ditawari produk apa" = **tag berawalan `ditawari `** (mis. `ditawari Dompet Berdua`). Tanpa tabel baru.

### 2. Halaman `src/app/(dashboard)/tasks/page.tsx` — "Tugas CS"

Masuk sidebar tepat di bawah Dashboard, ikon `ListChecks` (lucide), label "Tugas CS". Empat tab (state di URL `?tab=`):

| Tab | Isi | Urutan bawaan |
|---|---|---|
| **Hari ini** (bawaan) | gabungan tiga daftar di bawah, masing-masing judul kecil + jumlah | — |
| Belum bayar | kontak bertag tahap 2, 3, atau 4 | `order_at` terlama dulu |
| Follow-up | `followup_at <= hari ini` (WIB) | `followup_at` terlama dulu |
| Minta testimoni | bertag tahap 5, `order_at <= hari ini - 7 hari`, `testimoni_status IS NULL` | `order_at` terlama dulu |
| Calon pembeli | bertag tahap 5; kolom chip tag `ditawari …` | `order_at` terbaru dulu |

Tab "Hari ini" menampilkan maksimal 10 baris per daftar + tautan "Lihat semua" ke tab-nya. Tab lain memakai tabel standar (PageSizeSelect + TablePager + urut kolom).

Kolom tiap baris: Nama (tautan ke detail kontak), Telepon, Tahap (chip), Tanggal order, Follow-up, Testimoni, Aksi.

Aksi per baris (tombol `size="sm"`, ikon + teks pendek, tampil spinner saat menyimpan):
- **Buka WA** — `<a href="https://wa.me/<digit nomor tanpa +>" target="_blank">`. Nonaktif bila telepon kosong.
- **Follow-up** — menu: Besok, 3 hari, 7 hari, Hapus. Menulis `followup_at`.
- **Testimoni** (tab Minta testimoni dan Calon pembeli) — menu status; menulis `testimoni_status` + `testimoni_at = now()`.
- **Tandai ditawari** (tab Calon pembeli) — menu berisi semua tag berawalan `ditawari `; memilih = menambah/mencabut tag itu. Bila belum ada tag seperti itu, menu berisi teks "Buat tag 'ditawari <produk>' di Pengaturan".

Kosong → keadaan kosong yang ramah ("Tidak ada tugas hari ini").

Query: tulis satu fungsi per daftar di `src/lib/cs/tasks.ts` (supabase-js, filter `account_id`), lengkap dengan tes unit di `src/lib/cs/tasks.test.ts` untuk logika tanggal (batas hari ini WIB, batas 7 hari) dan pengenalan tahap dari nama tag. Logika murni (tanggal, regex tahap) dipisah ke fungsi tanpa supabase supaya bisa dites.

### 3. Detail kontak — bagian "CS"

Di `src/components/contacts/contact-detail-view.tsx` (dan panel samping kotak masuk `src/components/inbox/contact-sidebar.tsx` bila mudah), tambah satu kartu "CS":
- Tanggal order + total (baca saja bila terisi).
- Follow-up: `<input type="date">` (pakai komponen input yang ada) + tombol hapus.
- Testimoni: select status (kosong / diminta / membalas / diizinkan / ditolak).
- Asal iklan: `utm_source` · `utm_campaign` · `utm_content`, baca saja; "—" tidak dipakai, sembunyikan baris bila kosong.

### 4. Laporan "Asal pembeli" — tab ke-5 di halaman Tugas CS, label "Asal pembeli"

Tabel dikelompokkan per `utm_campaign` lalu `utm_content`:
Kolom: Kampanye, Iklan (utm_content), Sumber (utm_source), Kontak (semua), Lunas (bertag tahap 5), Konversi (Lunas/Kontak, persen), Omzet (jumlah `order_total` yang lunas, format Rupiah dengan pemisah ribuan titik).
Baris tanpa UTM dikumpulkan sebagai "(tanpa UTM)". Bisa diurutkan per kolom, bawaan Lunas terbanyak. Hitungan dilakukan di klien dari satu query kontak akun (data < 1000 kontak; tambahkan komentar `ponytail:` bahwa ini perlu dipindah ke RPC bila kontak > 1000).

## Kriteria lolos

- `npx tsc --noEmit` bersih, `npx vitest run src/lib/cs` lolos.
- Halaman `/tasks` tampil tanpa error dengan data kosong (semua kolom baru NULL).
- Semua teks lewat i18n, tidak ada string Indonesia/Inggris keras di JSX.
- Tidak ada perubahan pada alur kotak masuk, siaran, atau impor WA Web.

## Batas

- Jangan commit, push, atau deploy. Jangan menjalankan migrasi ke DB mana pun (pemanggil yang menjalankan).
- Jangan menghapus berkas di luar tugas. Jangan menyentuh `.env*`.
- Jangan menambah dependensi baru.
- Jangan menjalankan perintah shell; hanya baca dan edit berkas. Pemanggil yang menjalankan tsc dan tes. Setiap percobaan perintah mengakhiri tugas.
- Tulis `docs/prompt/LAPORAN_CS.md`: berkas yang diubah, keputusan yang diambil, hal yang belum selesai.

## Putaran 2 — Sembunyikan Kotak Masuk (app-d413y, disetujui Abu 8 Des 14.46)

- Hapus entri `/inbox` dari array nav di `src/components/layout/sidebar.tsx` (halaman tetap ada lewat URL; lencana belum dibaca ikut hilang).
- Detail kontak (`contact-detail-view.tsx`): tab "Riwayat chat" baca saja, berisi pesan dari `messages` milik percakapan kontak itu (urut waktu, gelembung kiri/kanan menurut arah, tanpa kolom balas). Kosong → "Belum ada chat yang diimpor".

## Putaran 3 — Temuan CS 8 Des (Marketer · CS)

Kolom baru (migrasi `supabase/migrations/067_cs_followup_label.sql`, pemanggil yang menjalankan):
```sql
ALTER TABLE contacts
  ADD COLUMN IF NOT EXISTS followup_count INT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS followup_stopped_at TIMESTAMPTZ;
CREATE TABLE IF NOT EXISTS utm_labels (
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  utm_value TEXT NOT NULL,
  label TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (account_id, utm_value)
);
ALTER TABLE utm_labels ENABLE ROW LEVEL SECURITY;
CREATE POLICY utm_labels_member ON utm_labels FOR ALL
  USING (account_id IN (SELECT account_id FROM profiles WHERE id = auth.uid()))
  WITH CHECK (account_id IN (SELECT account_id FROM profiles WHERE id = auth.uid()));
GRANT SELECT, INSERT, UPDATE, DELETE ON utm_labels TO authenticated;
```
Cek dulu pola policy keanggotaan akun yang dipakai tabel lain (mis. `tags` sesudah migrasi 017/047) dan pakai pola yang sama bila berbeda dari contoh di atas.

1. **Tab Hari ini hanya yang jatuh tempo** (konstanta di `src/lib/cs/tasks.ts`: `TESTIMONI_WAVE_SIZE = 3`, `TESTIMONI_WAVE_GAP_DAYS = 2`, `MAX_FOLLOWUPS = 3`):
   - Belum bayar: hanya yang `followup_stopped_at IS NULL` DAN (`followup_at <= hari ini` ATAU (`followup_at IS NULL` DAN `followup_count = 0`)).
   - Follow-up: `followup_at <= hari ini`, tanpa yang berhenti.
   - Minta testimoni = **gelombang aktif**: bila ada kontak dengan `testimoni_status='diminta'` dan `testimoni_at` kurang dari 2 hari lalu, gelombang belum boleh dibuka (tampilkan baris info "Gelombang berikut <tanggal>"). Selain itu tampilkan 3 kandidat terlama saja.
   - Tab Belum bayar, Follow-up, dan Minta testimoni (penuh) tetap menampilkan semuanya seperti sekarang.
2. **Berhenti follow-up** (tab Belum bayar dan Follow-up):
   - Aksi baru "Sudah follow-up": `followup_count + 1`, `followup_at = hari ini + 2 hari`. Bila `followup_count` mencapai `MAX_FOLLOWUPS`, `followup_at = NULL` dan tampil tombol "Berhenti".
   - Aksi "Berhenti follow-up" mengisi `followup_stopped_at = now()`, `followup_at = NULL`; "Lanjutkan" mengosongkannya.
   - Kolom baru "Follow-up ke" (`followup_count`/`MAX_FOLLOWUPS`, mis. `2/3`); baris berhenti tampil redup dengan chip "Berhenti". Saringan di toolbar: Aktif (bawaan) / Berhenti / Semua.
   - Kartu CS di detail kontak ikut menampilkan hitungan dan tombol berhenti/lanjutkan.
3. **Nama kampanye/iklan di Asal pembeli**: tampilkan `utm_labels.label` bila ada untuk nilai `utm_campaign`/`utm_content`, jika tidak nilai mentahnya. Nilai yang seluruhnya angka diberi ikon pensil; klik membuka input kecil untuk memberi nama (upsert ke `utm_labels`). Pengelompokan tetap memakai nilai mentah.
4. **Dasbor tanpa Kotak Masuk**: di halaman dasbor, hapus `ReplyQueueCard` dan petak-petak `AttentionRow` yang menaut ke `/inbox`; ganti dengan satu kartu ringkas "Tugas CS hari ini" (jumlah Belum bayar, Follow-up, Testimoni dari fungsi yang sama dengan tab Hari ini + tombol "Buka Tugas CS" ke `/tasks`). Tautan `/inbox` di `activity-feed.tsx` dan `setup-checklist.tsx` dihapus atau diarahkan ke `/contacts`. `failed-messages-dialog.tsx` biarkan.

Tes: perbarui `src/lib/cs/tasks.test.ts` untuk aturan jatuh tempo, gelombang testimoni (ada/tanpa gelombang aktif, batas 2 hari WIB), dan batas 3 follow-up.
