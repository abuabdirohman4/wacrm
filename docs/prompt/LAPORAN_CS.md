# LAPORAN_CS — Halaman Tugas CS & Manajemen Pelanggan

Tanggal: 8 Desember 2026
Rujukan: `docs/prompt/PROMPT_CS.md` (Langkah 1–4)

## 1. Berkas yang Dibuat & Diubah

### Berkas Baru
- `supabase/migrations/066_cs_pelanggan.sql` — Migrasi penambahan kolom CS pada tabel `contacts` (`order_at`, `order_total`, `followup_at`, `testimoni_status` dengan constraint `CHECK`, `testimoni_at`, `utm_source`, `utm_campaign`, `utm_content`) serta indeks `idx_contacts_account_followup(account_id, followup_at)`.
- `src/lib/cs/tasks.ts` — Fungsi logika murni tanpa Supabase (pengenalan tahap dari nama tag `^([1-5]) `, pengenalan tag `ditawari `, perhitungan tanggal hari ini WIB `UTC+7`, batas akhir hari `hari ini - 7 hari` WIB, format Rupiah bertitik, normalisasi tautan `wa.me`, pengelompokan & pengurutan laporan Asal pembeli) serta fungsi query Supabase terpisah per daftar dengan filter `account_id` (`fetchUnpaidTasks`, `fetchFollowupTasks`, `fetchTestimoniTasks`, `fetchProspectTasks`, `fetchBuyerOriginReport`, `fetchAccountTags`).
- `src/lib/cs/tasks.test.ts` — Tes unit Vitest untuk regex pengenalan tahap pelanggan, tag `ditawari `, batas pergantian hari WIB (`UTC+7`), perhitungan `followup_at <= hari ini (WIB)`, batas 7 hari minta testimoni dalam WIB, pengurutan keempat daftar, URL `wa.me`, format Rupiah, dan pengelompokan laporan Asal pembeli.
- `src/app/(dashboard)/tasks/page.tsx` — Halaman "Tugas CS" (`/tasks`) dengan state tab di URL (`?tab=`), meliputi tab **Hari ini** (gabungan 3 daftar harian maks. 10 baris + tautan "Lihat semua" + keadaan kosong ramah), **Belum bayar**, **Follow-up**, **Minta testimoni**, **Calon pembeli** (dengan kolom chip `ditawari …`), serta tab laporan **Asal pembeli**, lengkap dengan `PageSizeSelect`, `TablePager`, `SortableHead`, aksi per baris (Buka WA, Follow-up, Testimoni, Tandai ditawari dengan spinner saat menyimpan), dan sheet `ContactDetailView`.
- `src/components/contacts/contact-cs-card.tsx` — Komponen kartu "CS" yang menampilkan Tanggal order + total (baca saja bila terisi), input tanggal Follow-up + tombol hapus, pilihan status Testimoni (`kosong` / `diminta` / `membalas` / `diizinkan` / `ditolak`), dan baris Asal iklan (`utm_source · utm_campaign · utm_content` baca saja, disembunyikan bila kosong tanpa tanda `"—"`).

### Berkas yang Diubah
- `src/types/index.ts` — Menambahkan tipe `TestimoniStatus` dan kedelapan kolom CS opsional/nullable pada interface `Contact`.
- `src/components/layout/sidebar.tsx` — Menambahkan item navigasi `/tasks` berikon `ListChecks` dengan label `tasks` ("Tugas CS") tepat di bawah Dashboard.
- `src/components/layout/header.tsx` — Menambahkan pemetaan judul halaman `"/tasks": "tasks"` agar judul header konsisten saat membuka `/tasks`.
- `src/components/contacts/contact-detail-view.tsx` — Memasang kartu `ContactCsCard` pada tab detail kontak dan menyambungkan `onUpdated` untuk menyegarkan data kontak serta daftar pemanggil.
- `src/components/inbox/contact-sidebar.tsx` — Memasang kartu `ContactCsCard` pada panel samping kontak di kotak masuk tanpa mengubah alur percakapan/kotak masuk, lengkap dengan penyegaran baris `contacts` terkini.
- `messages/id.json`, `messages/en.json`, `messages/es.json`, `messages/ko.json`, `messages/pt.json` — Menambahkan kunci `Sidebar.tasks`, `Header.tasks`, serta namespace `CsTasks` di kelima berkas bahasa dengan paritas kunci penuh.

## 2. Keputusan Teknis yang Diambil

1. **Perhitungan batas waktu WIB yang deterministik di semua zona waktu server/klien**:
   - Karena WIB tetap `UTC+07:00` tanpa DST, `getTodayWibDate(now)` dan `addDaysWibDate(days, now)` menggeser timestamp sebesar `+7 jam` lalu membaca komponen tanggal UTC. Hasilnya konsisten baik saat tes dijalankan pada mesin `UTC` maupun `Asia/Jakarta`.
   - Untuk daftar **Minta testimoni** (`order_at <= hari ini - 7 hari`), batas `getTestimoniCutoffIso(now)` ditetapkan ke akhir hari kalender WIB (`YYYY-MM-DDT23:59:59.999+07:00`), sehingga ketika CS membuka halaman pada pagi hari, seluruh pesanan dari 7 hari kalender sebelumnya sudah masuk daftar tanpa bergantung pada jam transaksi.
2. **Menghindari pemotongan tag tersemat oleh PostgREST**:
   - Pada daftar berbasis tag tahap (`Belum bayar`, `Minta testimoni`, `Calon pembeli`), memfilter langsung pada relasi embed `contact_tags` yang sama akan membuat PostgREST hanya mengembalikan tag tahap dan menghilangkan chip tag `ditawari …` milik kontak tersebut. Karena itu, ID kontak diambil lebih dulu lewat tag akun yang cocok dengan regex `^([1-5]) `, lalu `contacts` diambil beserta seluruh `contact_tags(tags(*))` dalam potongan batch (`IN_CHUNK_SIZE = 200`) dengan filter `account_id`.
3. **Mutasi tag `ditawari ` memakai endpoint tag kontak yang sudah ada**:
   - Aksi **Tandai ditawari** menggunakan helper `addContactTag` dan `deleteContactTag` (`src/lib/contacts/tag-api.ts`) sehingga validasi kepemilikan `account_id` dan pencatatan event tag tetap konsisten dengan bagian aplikasi lainnya.
4. **Kepatuhan parser ICU `next-intl` pada teks `<produk>`**:
   - Teks `"Buat tag 'ditawari <produk>' di Pengaturan"` ditulis menggunakan quoting ICU `'<'produk>` (`"Buat tag 'ditawari '<'produk>' di Pengaturan"` di `id.json` dan `"Create tag 'ditawari '<'product>' in Settings"` di bahasa lain) sehingga dirender persis sebagai `Buat tag 'ditawari <produk>' di Pengaturan` tanpa dianggap sebagai tag rich-text yang tidak ditutup oleh `next-intl` (`messages.test.ts` & `icu-safety.test.ts`).
5. **Suspense boundary untuk `useSearchParams` di Next.js 16**:
   - `TasksPage` membungkus komponen klien pembaca `?tab=` di dalam `<Suspense fallback={null}>` mengikuti pola `settings/page.tsx` dan panduan App Router Next.js 16 agar prerendering produksi tidak gagal oleh CSR bailout.
6. **Laporan Asal pembeli di klien + catatan `ponytail:`**:
   - Sesuai rencana Langkah 4, agregasi per `utm_campaign` lalu `utm_content` dihitung di klien dari satu query `contacts` milik `account_id`, disertai komentar `// ponytail: perlu dipindah ke RPC bila kontak > 1000`.

## 3. Hal yang Belum Selesai / Perlu Dijalankan Pemanggil

- **Eksekusi migrasi database**: Berkas `supabase/migrations/066_cs_pelanggan.sql` belum dijalankan ke database mana pun sesuai batas tugas.
- **Verifikasi perintah shell (`tsc` dan `vitest`)**: Sesuai instruksi tugas yang melarang eksekusi perintah shell apa pun, pemeriksaan `npx tsc --noEmit` serta `npx vitest run src/lib/cs` (dan tes paritas i18n `npx vitest run src/i18n`) diserahkan kepada pemanggil untuk dijalankan.
- **Pengisian kolom order & UTM otomatis**: Saat ini kolom `order_at`, `order_total`, dan `utm_*` siap dibaca/diringkas di UI dan diisi lewat integrasi/impor/API eksternal; belum ada form input manual untuk mengedit `order_at`, `order_total`, atau `utm_*` dari UI karena spesifikasi Langkah 3 menetapkannya sebagai baca-saja.

---

## Putaran 2 — Sembunyikan Kotak Masuk (app-d413y)

Tanggal: 8 Desember 2026
Rujukan: `docs/prompt/PROMPT_CS.md` (Bagian "Putaran 2 — Sembunyikan Kotak Masuk")

### 1. Berkas yang Diubah
- `src/components/layout/sidebar.tsx` — Menghapus entri `/inbox` dari array `navItems` beserta indikator titik lencana belum dibaca (`showUnreadDot`) dan pemanggilan `useTotalUnread()` (halaman `/inbox` sendiri tidak disentuh sehingga tetap dapat diakses langsung lewat URL).
- `src/components/contacts/contact-detail-view.tsx` — Menambahkan tab baca-saja **"Riwayat chat"** (`value="chat"`) yang mengambil percakapan milik kontak (`conversations` berdasarkan `contact_id`) lalu memuat pesan dari tabel `messages` (`content_text`, diurutkan kronologis menurut `created_at` dan `id`, menggunakan komponen `MessageBubble` untuk perataan gelembung kiri bagi `sender_type === 'customer'` dan gelembung kanan bagi `sender_type === 'agent' | 'bot'`, tanpa kolom balas maupun toolbar aksi pesan). Ketika belum ada percakapan atau pesan, ditampilkan keadaan kosong `"Belum ada chat yang diimpor"`.
- `messages/id.json`, `messages/en.json`, `messages/es.json`, `messages/ko.json`, `messages/pt.json` — Menambahkan kunci `Contacts.detailView.tabs.chatHistory` dan `Contacts.detailView.chatTab.*` (`empty`, `today`, `yesterday`, `you`, `loadOlder`, `loadingOlder`) di kelima berkas bahasa dengan paritas kunci penuh.

### 2. Keputusan Teknis yang Diambil
1. **Pola query `conversations` → `messages` mengikuti `src/components/inbox/message-thread.tsx`**:
   - Query terlebih dahulu mengambil ID percakapan kontak dari `conversations` (`eq('contact_id', contactId)`), kemudian mengambil batch 200 pesan terbaru (`order('created_at', { ascending: false }).order('id', { ascending: false }).limit(200)`) lalu membalik urutannya (`.slice().reverse()`) agar pesan terbaru selalu ikut termuat dan tetap tampil berurutan waktu dari lama ke baru, dilengkapi tombol baca-saja `"Muat pesan lama"` bila riwayat melebihi 200 pesan.
2. **Penggunaan ulang `MessageBubble` secara baca-saja + latar `--chat-bg`**:
   - `MessageBubble` dari `src/components/inbox/message-bubble.tsx` dirender langsung tanpa pembungkus `MessageActions`, tanpa `onToggleReaction`, dan tanpa `MessageComposer`, sehingga seluruh tipe pesan (`text` dengan `content_text`, media, templat, lokasi, interaktif, maupun kutipan balasan) tampil konsisten secara baca-saja dengan kontras gelembung yang terjaga di tema terang maupun gelap (`bg-[var(--chat-bg)]`).
3. **Tata letak `TabsList` ramah lebar Sheet**:
   - Menambahkan `flex-wrap` pada `TabsList` di `ContactDetailView` agar keenam tab tetap rapi tanpa terpotong pada lebar panel samping (`sm:max-w-lg`) maupun layar seluler.

### 3. Hal yang Perlu Dijalankan Pemanggil
- Sesuai batas tugas (tanpa perintah shell), verifikasi `npx tsc --noEmit` dan `npx vitest run` (termasuk `src/i18n/messages.test.ts` dan `src/i18n/icu-safety.test.ts`) diserahkan kepada pemanggil.

## Putaran 3

Berkas diubah: `src/app/(dashboard)/tasks/page.tsx`, `src/components/contacts/contact-cs-card.tsx`, `src/app/(dashboard)/dashboard/page.tsx`, `src/components/dashboard/{attention-row,activity-feed,setup-checklist}.tsx`, `messages/{id,en,es,ko,pt}.json` (namespace CsTasks). Baru: `src/components/dashboard/cs-tasks-card.tsx`. Dihapus: `src/components/dashboard/reply-queue-card.tsx`.

Keputusan:
- Tab Hari ini diturunkan di klien dari daftar penuh lewat `filterTodayUnpaidContacts`, `filterTodayFollowupContacts`, `buildTestimoniWave` (+ `fetchActiveTestimoniRequests`); kartu dasbor memakai `fetchTodayTasks`.
- Tombol "Berhenti"/"Lanjutkan" tampil di semua baris Belum bayar/Follow-up (bukan hanya saat mencapai 3); "Sudah follow-up" disembunyikan pada baris berhenti. Berhenti mengosongkan `followup_at`; Lanjutkan hanya mengosongkan `followup_stopped_at`.
- Hitungan tab Belum bayar/Follow-up memakai kontak aktif saja.
- AttentionRow: tiga petak `/inbox` dihapus, petak "gagal terkirim" + dialog dipertahankan; prop `now`/`onlineCount` dibuang.
- Ikon pensil nama UTM hanya tampil bila `canEdit`; label kosong menghapus nama.
- `whatsapp-health-chip.tsx` masih menaut `/inbox` (di luar spek, tidak disentuh).
- Teks es/pt/ko memakai bahasa Inggris, kecuali sebagian es/pt.

Belum: tidak ada tes UI; tidak diuji di browser. tsc bersih, vitest src/lib/cs 15 lulus.
