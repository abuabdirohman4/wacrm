import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { LandingPage } from '@/components/landing/landing-page'

const DESCRIPTION =
  'Lihat siapa yang menunggu balasan, ingat riwayat tiap pelanggan, dan jangan ada yang terlewat. Semua chat WhatsApp pelanggan di satu tempat.'

// The app is noindex (private data); only this public page is indexable.
export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL ?? 'https://crm.abuabdirohman.com'),
  title: { absolute: 'Better CRM — semua chat WhatsApp pelanggan di satu tempat' },
  description: DESCRIPTION,
  robots: { index: true, follow: true },
  openGraph: {
    title: 'Better CRM',
    description: DESCRIPTION,
    images: [{ url: '/landing/og.jpg', width: 1200, height: 630 }],
    type: 'website',
    locale: 'id_ID',
  },
  twitter: { card: 'summary_large_image', images: ['/landing/og.jpg'] },
}

export default async function RootPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (user) redirect('/dashboard')
  return <LandingPage />
}
