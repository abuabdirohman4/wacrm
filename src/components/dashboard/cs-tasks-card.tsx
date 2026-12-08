'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useTranslations } from 'next-intl'

import { createClient } from '@/lib/supabase/client'
import { useAuth } from '@/hooks/use-auth'
import { buttonVariants } from '@/components/ui/button'
import { fetchTodayTasks } from '@/lib/cs/tasks'
import { Skeleton } from './skeleton'

export function CsTasksCard() {
  const t = useTranslations('CsTasks.dashboard')
  const { accountId } = useAuth()
  const [counts, setCounts] = useState<{ unpaid: number; followup: number; testimoni: number } | null>(null)

  useEffect(() => {
    if (!accountId) return
    fetchTodayTasks(createClient(), accountId)
      .then((d) =>
        setCounts({
          unpaid: d.unpaid.length,
          followup: d.followup.length,
          testimoni: d.testimoniWave.rows.length,
        }),
      )
      .catch((err) => console.error('[dashboard] cs tasks failed:', err))
  }, [accountId])

  const rows = [
    ['unpaid', t('unpaid')],
    ['followup', t('followup')],
    ['testimoni', t('testimoni')],
  ] as const

  return (
    <section className="flex flex-col gap-3 rounded-xl bg-card p-5 ring-1 ring-foreground/10">
      <h2 className="text-base font-medium text-foreground">{t('title')}</h2>
      <ul className="space-y-2">
        {rows.map(([key, label]) => (
          <li key={key} className="flex items-center justify-between text-sm">
            <span className="text-muted-foreground">{label}</span>
            {counts ? (
              <span className="font-semibold text-foreground tabular-nums">{counts[key]}</span>
            ) : (
              <Skeleton className="h-5 w-8" />
            )}
          </li>
        ))}
      </ul>
      <Link href="/tasks" className={buttonVariants({ variant: 'outline', size: 'sm' })}>
        {t('open')}
      </Link>
    </section>
  )
}
