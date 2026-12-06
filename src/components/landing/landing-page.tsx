import Link from 'next/link'
import { MessageSquare, Clock, FolderSearch, Smartphone } from 'lucide-react'
import { FeatureTabs, type FeatureTab } from './feature-tabs'
import { RevealOnScroll } from './reveal-on-scroll'

const CONTACT_EMAIL = process.env.NEXT_PUBLIC_CONTACT_EMAIL?.trim()

const TABS: FeatureTab[] = [
  {
    label: 'Kotak masuk',
    title: 'Satu kotak masuk untuk semua chat',
    text: 'Percakapan WhatsApp bisnismu masuk lewat ekstensi, lengkap dengan riwayat. Balas dari sini, tim ikut bisa membantu.',
    image: '/landing/kotak-masuk.webp',
    alt: 'Kotak masuk Better CRM dengan daftar percakapan pelanggan',
  },
  {
    label: 'Kontak & tag',
    title: 'Kenali tiap pelanggan',
    text: 'Kontak, tag, dan catatan tersimpan rapi. Filter berdasarkan tag untuk menyiapkan daftar kontak, dan urutkan dari judul kolom.',
    image: '/landing/kontak.webp',
    alt: 'Tabel kontak Better CRM dengan tag dan kolom yang bisa diurutkan',
  },
  {
    label: 'Antrean balasan',
    title: 'Tahu siapa yang menunggu',
    text: 'Dasbor menunjukkan pelanggan yang belum dibalas dan sudah berapa lama, yang terlama paling atas.',
    image: '/landing/dasbor.webp',
    alt: 'Dasbor Better CRM dengan antrean balasan dan volume pesan',
  },
]

const PROBLEMS = [
  { icon: Clock, title: 'Balasan terlambat', text: 'Pelanggan menunggu berjam-jam tanpa kamu sadari.' },
  { icon: FolderSearch, title: 'Riwayat hilang', text: 'Dia beli apa dan pernah bilang apa, sulit dicari lagi.' },
  { icon: Smartphone, title: 'Terikat satu HP', text: 'Tim tidak bisa ikut membantu menjawab.' },
]

const COMPARE = [
  ['Semua chat di satu tempat', 'Tersebar di HP'],
  ['Riwayat dan catatan per pelanggan', 'Scroll chat lama'],
  ['Antrean siapa menunggu paling lama', 'Tebak-tebakan'],
  ['Tim ikut membalas', 'Satu HP, satu orang'],
]

const STEPS = [
  ['Terima undangan', 'Kami mengundangmu lewat email.'],
  ['Pasang ekstensi', 'Sambungkan WhatsApp Web bisnismu.'],
  ['Balas dari satu tempat', 'Chat dan riwayatnya sudah ada.'],
]

function Cta({ className = '' }: { className?: string }) {
  return (
    <div className={`flex flex-wrap gap-3 ${className}`}>
      <Link
        href="/login"
        className="rounded-full bg-primary px-6 py-3 font-semibold text-primary-foreground transition-opacity hover:opacity-90"
      >
        Masuk
      </Link>
      {CONTACT_EMAIL && (
        <a
          href={`mailto:${CONTACT_EMAIL}`}
          className="rounded-full border border-border bg-card px-6 py-3 font-semibold transition-colors hover:bg-muted"
        >
          Tanya lewat email
        </a>
      )}
    </div>
  )
}

export function LandingPage() {
  return (
    <main className="bg-background text-foreground">
      <RevealOnScroll />
      <nav className="sticky top-0 z-10 border-b border-border bg-background/90 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-5">
          <div className="flex items-center gap-2.5 font-bold">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/icon.svg" alt="" width={30} height={30} className="rounded-lg" />
            Better CRM
          </div>
          <Link href="/login" className="rounded-full border border-border px-5 py-2 text-sm font-semibold hover:bg-muted">
            Masuk
          </Link>
        </div>
      </nav>

      <section className="mx-auto grid max-w-6xl items-center gap-10 px-5 py-16 md:grid-cols-[1.1fr_0.9fr]">
        <div>
          <h1 className="lp-hero-1 text-4xl font-extrabold leading-[1.1] tracking-tight md:text-5xl">
            Semua chat WhatsApp pelanggan, <span className="text-primary">di satu tempat</span>.
          </h1>
          <p className="lp-hero-2 mt-4 text-lg text-muted-foreground md:text-xl">
            Lihat siapa yang menunggu balasan, ingat riwayat tiap pelanggan, dan jangan ada yang terlewat. Tanpa bolak-balik buka HP.
          </p>
          <Cta className="lp-hero-3 mt-7" />
          <p className="lp-hero-3 mt-4 text-sm text-muted-foreground">Dipakai untuk bisnis tertentu. Akun dibuat lewat undangan.</p>
        </div>
        <div className="lp-hero-4 lp-float mx-auto w-full max-w-[340px] overflow-hidden rounded-[28px] border-8 border-neutral-900 bg-[#EFEAE2] shadow-2xl">
          <div className="bg-[#008069] px-4 py-3 text-sm font-semibold text-white">Rina Kartika</div>
          <div className="flex min-h-[300px] flex-col gap-2 p-3.5 text-sm text-[#111B21]">
            <div className="max-w-[80%] rounded-lg bg-white px-3 py-2 shadow-sm">Halo kak, kelas yang kemarin masih ada?</div>
            <div className="max-w-[80%] self-end rounded-lg bg-[#D9FDD3] px-3 py-2 shadow-sm">Ada kak, tinggal 3 kursi. Mau saya kirim detailnya?</div>
            <div className="max-w-[80%] rounded-lg bg-white px-3 py-2 shadow-sm">Boleh, sekalian harganya ya</div>
            <div className="max-w-[80%] self-end rounded-lg bg-[#D9FDD3] px-3 py-2 shadow-sm">Siap, ini detail dan harganya 👇</div>
          </div>
        </div>
      </section>

      <section className="bg-muted/50 py-16">
        <div className="mx-auto max-w-6xl px-5">
          <h2 data-reveal className="text-3xl font-bold tracking-tight">Pelanggan bertanya, balasan datang terlambat.</h2>
          <p data-reveal className="mt-2 max-w-2xl text-lg text-muted-foreground">
            Chat tersebar di HP, tertimbun di grup, dan tidak ada yang tahu siapa menunggu paling lama.
          </p>
          <div className="mt-8 grid gap-4 md:grid-cols-3">
            {PROBLEMS.map(({ icon: Icon, title, text }, i) => (
              <div key={title} data-reveal style={{ ['--d' as string]: `${i * 100}ms` }} className="rounded-2xl border border-border bg-card p-6">
                <div className="flex size-11 items-center justify-center rounded-xl bg-primary/15 text-primary"><Icon className="size-5" /></div>
                <b className="mt-3 block text-lg">{title}</b>
                <p className="mt-1 text-muted-foreground">{text}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="py-16">
        <div className="mx-auto max-w-6xl px-5">
          <h2 data-reveal className="text-3xl font-bold tracking-tight">Tiga hal yang langsung terasa.</h2>
          <p data-reveal className="mb-8 mt-2 text-lg text-muted-foreground">Klik tiap tab untuk melihat tampilannya.</p>
          <div data-reveal><FeatureTabs tabs={TABS} /></div>
        </div>
      </section>

      <section className="bg-muted/50 py-16">
        <div className="mx-auto max-w-4xl px-5">
          <h2 data-reveal className="text-3xl font-bold tracking-tight">Beda dari sekadar chat di HP.</h2>
          <p data-reveal className="mb-8 mt-2 text-lg text-muted-foreground">Dibuat untuk bisnis yang jualan lewat WhatsApp.</p>
          <div data-reveal className="overflow-hidden rounded-2xl border border-border bg-card">
            <table className="w-full text-left">
              <thead>
                <tr className="border-b border-border">
                  <th className="p-4" />
                  <th className="p-4 text-primary">Better CRM</th>
                  <th className="p-4 text-muted-foreground">Chat di HP saja</th>
                </tr>
              </thead>
              <tbody>
                {COMPARE.map(([a, b]) => (
                  <tr key={a} className="border-b border-border last:border-0">
                    <td className="p-4 font-semibold">{a}</td>
                    <td className="p-4 font-bold text-primary">Ya</td>
                    <td className="p-4 text-muted-foreground">{b}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      <section className="py-16">
        <div className="mx-auto max-w-6xl px-5">
          <h2 data-reveal className="text-3xl font-bold tracking-tight">Cara mulai.</h2>
          <p data-reveal className="mb-8 mt-2 text-lg text-muted-foreground">Tiga langkah, tanpa pendaftaran terbuka.</p>
          <div className="grid gap-4 md:grid-cols-3">
            {STEPS.map(([t, d], i) => (
              <div key={t} data-reveal style={{ ['--d' as string]: `${i * 100}ms` }}>
                <div className="mb-3 flex size-9 items-center justify-center rounded-full bg-primary font-bold text-primary-foreground">{i + 1}</div>
                <b className="text-lg">{t}</b>
                <p className="text-muted-foreground">{d}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-5 pb-16">
        <div data-reveal className="rounded-3xl bg-neutral-900 p-10 text-center text-white md:p-14">
          <MessageSquare className="mx-auto mb-3 size-8 text-[#25D366]" />
          <h2 className="text-3xl font-bold">Sudah punya akun?</h2>
          <p className="mx-auto mb-6 mt-2 max-w-md text-neutral-300">Masuk dan lihat siapa yang menunggu balasan.</p>
          <Cta className="justify-center [&_a:last-child:not(:first-child)]:border-white/30 [&_a:last-child:not(:first-child)]:bg-transparent" />
        </div>
      </section>

      <footer className="border-t border-border py-6 text-sm text-muted-foreground">
        <div className="mx-auto flex max-w-6xl flex-wrap justify-between gap-2 px-5">
          <span>© 2026 Better CRM</span>
          {CONTACT_EMAIL && <a href={`mailto:${CONTACT_EMAIL}`} className="hover:text-foreground">{CONTACT_EMAIL}</a>}
        </div>
      </footer>
    </main>
  )
}
