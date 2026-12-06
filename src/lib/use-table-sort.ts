'use client';

import { useMemo, useState } from 'react';

export type SortDir = 'asc' | 'desc';

function compare(a: unknown, b: unknown): number {
  if (a == null && b == null) return 0;
  if (a == null) return 1; // kosong selalu di bawah
  if (b == null) return -1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
}

/** Urut sisi-klien untuk tabel yang datanya sudah termuat penuh. Nilai asli (angka/tanggal ISO), bukan teks tampilan. */
export function useTableSort<T>(
  rows: T[],
  accessors: Record<string, (row: T) => unknown>,
  initial: { key: string; dir: SortDir },
) {
  const [sort, setSort] = useState(initial);

  const sorted = useMemo(() => {
    const get = accessors[sort.key];
    if (!get) return rows;
    const sign = sort.dir === 'asc' ? 1 : -1;
    return [...rows].sort((x, y) => {
      const ax = get(x);
      const ay = get(y);
      // kosong tetap di bawah, apa pun arahnya
      if (ax == null || ay == null) return compare(ax, ay);
      return sign * compare(ax, ay);
    });
    // accessors dibuat statis oleh pemanggil
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, sort]);

  const sortBy = (key: string) =>
    setSort((s) => ({ key, dir: s.key === key && s.dir === 'asc' ? 'desc' : 'asc' }));
  const dirOf = (key: string): SortDir | null => (sort.key === key ? sort.dir : null);

  return { sorted, sortBy, dirOf };
}
