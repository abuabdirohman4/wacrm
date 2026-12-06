'use client';

import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export const PAGE_SIZE_OPTIONS = [50, 100, 200] as const;

/** Toolbar kiri atas tabel: "Tampilkan [50] entri" (pola kit tabel Generus Mandiri). */
export function PageSizeSelect({
  value,
  onChange,
  options = PAGE_SIZE_OPTIONS,
}: {
  value: number;
  onChange: (n: number) => void;
  options?: readonly number[];
}) {
  const t = useTranslations('Table');
  return (
    <label className="flex items-center gap-2 text-sm text-muted-foreground">
      {t('show')}
      <select
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="h-9 rounded-md border border-border bg-background px-2 text-sm text-foreground"
      >
        {options.map((n) => (
          <option key={n} value={n}>{n}</option>
        ))}
      </select>
      {t('entries')}
    </label>
  );
}

function pageNumbers(current: number, total: number): (number | '…')[] {
  if (total <= 5) return Array.from({ length: total }, (_, i) => i);
  const out: (number | '…')[] = [0];
  if (current > 2) out.push('…');
  for (let i = Math.max(1, current - 1); i <= Math.min(total - 2, current + 1); i++) out.push(i);
  if (current < total - 3) out.push('…');
  out.push(total - 1);
  return out;
}

/** Footer tabel: jumlah data kiri, tombol halaman kanan. `page` mulai dari 0. */
export function TablePager({
  page,
  pageSize,
  total,
  onPage,
}: {
  page: number;
  pageSize: number;
  total: number;
  onPage: (p: number) => void;
}) {
  const t = useTranslations('Table');
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  if (total === 0) return null;
  return (
    <div className="flex flex-col items-center justify-between gap-3 sm:flex-row">
      <p className="text-sm text-muted-foreground">
        {t('showing', {
          start: page * pageSize + 1,
          end: Math.min((page + 1) * pageSize, total),
          total,
        })}
      </p>
      {pageCount > 1 && (
        <div className="flex items-center gap-1">
          <Button variant="outline" size="icon-sm" disabled={page === 0} onClick={() => onPage(page - 1)} aria-label={t('prev')}>
            <ChevronLeft className="size-4" />
          </Button>
          {pageNumbers(page, pageCount).map((n, i) =>
            n === '…' ? (
              <span key={`e${i}`} className="px-1 text-sm text-muted-foreground">…</span>
            ) : (
              <Button
                key={n}
                variant={n === page ? 'default' : 'outline'}
                size="icon-sm"
                onClick={() => onPage(n)}
                className={cn('tabular-nums', n === page && 'pointer-events-none')}
                aria-current={n === page ? 'page' : undefined}
              >
                {n + 1}
              </Button>
            ),
          )}
          <Button variant="outline" size="icon-sm" disabled={page >= pageCount - 1} onClick={() => onPage(page + 1)} aria-label={t('next')}>
            <ChevronRight className="size-4" />
          </Button>
        </div>
      )}
    </div>
  );
}
