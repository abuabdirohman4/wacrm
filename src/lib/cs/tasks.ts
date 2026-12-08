import type { SupabaseClient } from '@supabase/supabase-js';
import type { Contact, Tag, TestimoniStatus } from '@/types';

export type CustomerStage = 1 | 2 | 3 | 4 | 5;

export const STAGE_TAG_REGEX = /^([1-5]) /;
export const OFFERED_TAG_PREFIX = 'ditawari ';
export const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;

export const TESTIMONI_STATUSES: readonly TestimoniStatus[] = [
  'diminta',
  'membalas',
  'diizinkan',
  'ditolak',
] as const;

export interface CsContact extends Contact {
  tags: Tag[];
}

type RawCsContact = Omit<Contact, 'tags'> & {
  contact_tags?: { tags: Tag | null }[] | null;
};

export const CS_CONTACT_SELECT = '*, contact_tags(tags(*))';

export type TaskSortColumn =
  | 'name'
  | 'phone'
  | 'stage'
  | 'offered'
  | 'order_at'
  | 'followup_at'
  | 'testimoni_status';

export interface TaskSort {
  column: TaskSortColumn;
  ascending: boolean;
}

export interface BuyerOriginRow {
  campaign: string;
  content: string;
  source: string;
  contacts: number;
  paid: number;
  conversion: number;
  revenue: number;
}

export type OriginSortColumn =
  | 'campaign'
  | 'content'
  | 'source'
  | 'contacts'
  | 'paid'
  | 'conversion'
  | 'revenue';

export interface OriginSort {
  column: OriginSortColumn;
  ascending: boolean;
}

export const DEFAULT_ORIGIN_SORT: OriginSort = {
  column: 'paid',
  ascending: false,
};

// ============================================================
// Logika murni (tanpa Supabase) — tahap, tag, tanggal WIB, format
// ============================================================

/** Kenali tahap pelanggan 1..5 dari awalan nama tag `^([1-5]) `. */
export function parseStageFromTagName(tagName: string): CustomerStage | null {
  const match = STAGE_TAG_REGEX.exec(tagName);
  if (!match) return null;
  return Number(match[1]) as CustomerStage;
}

export function isOfferedTagName(tagName: string): boolean {
  return tagName.startsWith(OFFERED_TAG_PREFIX);
}

export function getOfferedTags<T extends Pick<Tag, 'name'>>(
  tags: readonly T[] | undefined
): T[] {
  if (!tags) return [];
  return tags.filter((tag) => isOfferedTagName(tag.name));
}

export function hasAnyStage(
  tags: readonly Pick<Tag, 'name'>[] | undefined,
  allowedStages: readonly CustomerStage[]
): boolean {
  if (!tags || tags.length === 0) return false;
  return tags.some((tag) => {
    const stage = parseStageFromTagName(tag.name);
    return stage !== null && allowedStages.includes(stage);
  });
}

/**
 * Mengambil tag tahap utama kontak. Bila kontak memiliki lebih dari satu tag
 * tahap, tahap dengan angka tertinggi dipakai sebagai representasi chip.
 */
export function getContactStageTag(
  tags: readonly Tag[] | undefined
): { stage: CustomerStage; tag: Tag } | null {
  if (!tags || tags.length === 0) return null;
  let best: { stage: CustomerStage; tag: Tag } | null = null;
  for (const tag of tags) {
    const stage = parseStageFromTagName(tag.name);
    if (stage !== null && (!best || stage > best.stage)) {
      best = { stage, tag };
    }
  }
  return best;
}

function formatUtcDateParts(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Tanggal hari ini dalam zona waktu WIB (UTC+7), format `YYYY-MM-DD`. */
export function getTodayWibDate(now: Date = new Date()): string {
  const wib = new Date(now.getTime() + WIB_OFFSET_MS);
  return formatUtcDateParts(wib);
}

/** Tanggal `hari ini (WIB) + days`, format `YYYY-MM-DD`. */
export function addDaysWibDate(days: number, now: Date = new Date()): string {
  const wib = new Date(now.getTime() + WIB_OFFSET_MS);
  wib.setUTCDate(wib.getUTCDate() + days);
  return formatUtcDateParts(wib);
}

/** Tanggal batas `hari ini (WIB) - 7 hari`, format `YYYY-MM-DD`. */
export function getTestimoniCutoffDateWib(now: Date = new Date()): string {
  return addDaysWibDate(-7, now);
}

/**
 * Batas akhir hari `hari ini (WIB) - 7 hari` dalam format ISO ber-offset WIB,
 * untuk membandingkan kolom TIMESTAMPTZ `order_at <= hari ini - 7 hari`.
 */
export function getTestimoniCutoffIso(now: Date = new Date()): string {
  return `${getTestimoniCutoffDateWib(now)}T23:59:59.999+07:00`;
}

export function isFollowupDue(
  followupAt: string | null | undefined,
  now: Date = new Date()
): boolean {
  if (!followupAt) return false;
  const datePart = followupAt.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(datePart)) return false;
  return datePart <= getTodayWibDate(now);
}

export function isTestimoniOrderDue(
  orderAt: string | null | undefined,
  now: Date = new Date()
): boolean {
  if (!orderAt) return false;
  const orderMs = Date.parse(orderAt);
  if (Number.isNaN(orderMs)) return false;
  return orderMs <= Date.parse(getTestimoniCutoffIso(now));
}

export function normalizeWaDigits(phone: string | null | undefined): string {
  if (!phone) return '';
  return phone.replace(/\D/g, '');
}

export function buildWaMeUrl(phone: string | null | undefined): string | null {
  const digits = normalizeWaDigits(phone);
  return digits ? `https://wa.me/${digits}` : null;
}

/** Format Rupiah dengan pemisah ribuan titik (mis. `Rp 1.250.000`). */
export function formatRupiah(amount: number | null | undefined): string {
  const rounded = Math.round(Number(amount) || 0);
  const sign = rounded < 0 ? '-' : '';
  const digits = Math.abs(rounded)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${sign}Rp ${digits}`;
}

export function normalizeCsContacts(rows: readonly RawCsContact[]): CsContact[] {
  return rows.map((row) => {
    const { contact_tags, ...contact } = row;
    const tags = (contact_tags ?? [])
      .map((ct) => ct.tags)
      .filter((t): t is Tag => t != null);
    return {
      ...contact,
      tags,
    };
  });
}

function compareNullableIsoAsc(
  a: string | null | undefined,
  b: string | null | undefined
): number {
  if (!a && !b) return 0;
  if (!a) return 1;
  if (!b) return -1;
  const ta = Date.parse(a);
  const tb = Date.parse(b);
  if (!Number.isNaN(ta) && !Number.isNaN(tb) && ta !== tb) return ta - tb;
  return a.localeCompare(b);
}

function compareNullableIsoDesc(
  a: string | null | undefined,
  b: string | null | undefined
): number {
  if (!a && !b) return 0;
  if (!a) return 1;
  if (!b) return -1;
  const ta = Date.parse(a);
  const tb = Date.parse(b);
  if (!Number.isNaN(ta) && !Number.isNaN(tb) && ta !== tb) return tb - ta;
  return b.localeCompare(a);
}

export function filterUnpaidContacts(
  contacts: readonly CsContact[]
): CsContact[] {
  return contacts
    .filter((c) => hasAnyStage(c.tags, [2, 3, 4]))
    .sort((a, b) => {
      const cmp = compareNullableIsoAsc(a.order_at, b.order_at);
      return cmp !== 0 ? cmp : compareNullableIsoAsc(a.created_at, b.created_at);
    });
}

export function filterFollowupContacts(
  contacts: readonly CsContact[],
  now: Date = new Date()
): CsContact[] {
  return contacts
    .filter((c) => isFollowupDue(c.followup_at, now))
    .sort((a, b) => {
      const cmp = compareNullableIsoAsc(a.followup_at, b.followup_at);
      return cmp !== 0 ? cmp : compareNullableIsoAsc(a.created_at, b.created_at);
    });
}

export function filterTestimoniContacts(
  contacts: readonly CsContact[],
  now: Date = new Date()
): CsContact[] {
  return contacts
    .filter(
      (c) =>
        hasAnyStage(c.tags, [5]) &&
        !c.testimoni_status &&
        isTestimoniOrderDue(c.order_at, now)
    )
    .sort((a, b) => {
      const cmp = compareNullableIsoAsc(a.order_at, b.order_at);
      return cmp !== 0 ? cmp : compareNullableIsoAsc(a.created_at, b.created_at);
    });
}

export function filterProspectContacts(
  contacts: readonly CsContact[]
): CsContact[] {
  return contacts
    .filter((c) => hasAnyStage(c.tags, [5]))
    .sort((a, b) => {
      const cmp = compareNullableIsoDesc(a.order_at, b.order_at);
      return cmp !== 0 ? cmp : compareNullableIsoDesc(a.created_at, b.created_at);
    });
}

export function nextTaskSort(
  current: TaskSort,
  column: TaskSortColumn
): TaskSort {
  if (current.column === column) {
    return { column, ascending: !current.ascending };
  }
  return { column, ascending: true };
}

export function sortCsContacts(
  contacts: readonly CsContact[],
  sort: TaskSort
): CsContact[] {
  const dir = sort.ascending ? 1 : -1;
  return [...contacts].sort((a, b) => {
    switch (sort.column) {
      case 'name': {
        const na = (a.name ?? '').trim();
        const nb = (b.name ?? '').trim();
        if (!na && !nb) return a.id.localeCompare(b.id);
        if (!na) return 1;
        if (!nb) return -1;
        const cmp = na.localeCompare(nb);
        return cmp !== 0 ? cmp * dir : a.id.localeCompare(b.id);
      }
      case 'phone': {
        const pa = (a.phone ?? '').trim();
        const pb = (b.phone ?? '').trim();
        if (!pa && !pb) return a.id.localeCompare(b.id);
        if (!pa) return 1;
        if (!pb) return -1;
        const cmp = pa.localeCompare(pb);
        return cmp !== 0 ? cmp * dir : a.id.localeCompare(b.id);
      }
      case 'stage': {
        const sa = getContactStageTag(a.tags)?.stage ?? null;
        const sb = getContactStageTag(b.tags)?.stage ?? null;
        if (sa === null && sb === null) return a.id.localeCompare(b.id);
        if (sa === null) return 1;
        if (sb === null) return -1;
        const cmp = sa - sb;
        return cmp !== 0 ? cmp * dir : a.id.localeCompare(b.id);
      }
      case 'offered': {
        const oa = getOfferedTags(a.tags)
          .map((t) => t.name)
          .sort()
          .join(', ');
        const ob = getOfferedTags(b.tags)
          .map((t) => t.name)
          .sort()
          .join(', ');
        if (!oa && !ob) return a.id.localeCompare(b.id);
        if (!oa) return 1;
        if (!ob) return -1;
        const cmp = oa.localeCompare(ob);
        return cmp !== 0 ? cmp * dir : a.id.localeCompare(b.id);
      }
      case 'order_at': {
        const cmp = sort.ascending
          ? compareNullableIsoAsc(a.order_at, b.order_at)
          : compareNullableIsoDesc(a.order_at, b.order_at);
        return cmp !== 0 ? cmp : a.id.localeCompare(b.id);
      }
      case 'followup_at': {
        const cmp = sort.ascending
          ? compareNullableIsoAsc(a.followup_at, b.followup_at)
          : compareNullableIsoDesc(a.followup_at, b.followup_at);
        return cmp !== 0 ? cmp : a.id.localeCompare(b.id);
      }
      case 'testimoni_status': {
        const ta = a.testimoni_status ?? '';
        const tb = b.testimoni_status ?? '';
        if (!ta && !tb) return a.id.localeCompare(b.id);
        if (!ta) return 1;
        if (!tb) return -1;
        const cmp = ta.localeCompare(tb);
        return cmp !== 0 ? cmp * dir : a.id.localeCompare(b.id);
      }
    }
  });
}

/**
 * Mengelompokkan kontak per `utm_campaign` lalu `utm_content` untuk laporan Asal pembeli.
 * ponytail: perlu dipindah ke RPC bila kontak > 1000
 */
export function buildBuyerOriginReport(
  contacts: readonly CsContact[],
  noUtmLabel: string
): BuyerOriginRow[] {
  const groups = new Map<
    string,
    {
      campaign: string;
      content: string;
      sources: Set<string>;
      contacts: number;
      paid: number;
      revenue: number;
    }
  >();

  for (const contact of contacts) {
    const campaign = contact.utm_campaign?.trim() || noUtmLabel;
    const content = contact.utm_content?.trim() || noUtmLabel;
    const source = contact.utm_source?.trim() || '';
    const key = `${campaign}\u0000${content}`;

    let bucket = groups.get(key);
    if (!bucket) {
      bucket = {
        campaign,
        content,
        sources: new Set<string>(),
        contacts: 0,
        paid: 0,
        revenue: 0,
      };
      groups.set(key, bucket);
    }

    if (source) bucket.sources.add(source);
    bucket.contacts += 1;

    if (hasAnyStage(contact.tags, [5])) {
      bucket.paid += 1;
      bucket.revenue += Number(contact.order_total) || 0;
    }
  }

  return Array.from(groups.values()).map((bucket) => ({
    campaign: bucket.campaign,
    content: bucket.content,
    source:
      bucket.sources.size > 0
        ? Array.from(bucket.sources).sort().join(', ')
        : noUtmLabel,
    contacts: bucket.contacts,
    paid: bucket.paid,
    conversion: bucket.contacts > 0 ? (bucket.paid / bucket.contacts) * 100 : 0,
    revenue: bucket.revenue,
  }));
}

export function nextOriginSort(
  current: OriginSort,
  column: OriginSortColumn
): OriginSort {
  if (current.column === column) {
    return { column, ascending: !current.ascending };
  }
  const numericCols: readonly OriginSortColumn[] = [
    'contacts',
    'paid',
    'conversion',
    'revenue',
  ];
  return {
    column,
    ascending: !numericCols.includes(column),
  };
}

export function sortBuyerOriginRows(
  rows: readonly BuyerOriginRow[],
  sort: OriginSort
): BuyerOriginRow[] {
  const dir = sort.ascending ? 1 : -1;
  return [...rows].sort((a, b) => {
    let cmp = 0;
    switch (sort.column) {
      case 'campaign':
        cmp = a.campaign.localeCompare(b.campaign);
        break;
      case 'content':
        cmp = a.content.localeCompare(b.content);
        break;
      case 'source':
        cmp = a.source.localeCompare(b.source);
        break;
      case 'contacts':
        cmp = a.contacts - b.contacts;
        break;
      case 'paid':
        cmp = a.paid - b.paid;
        break;
      case 'conversion':
        cmp = a.conversion - b.conversion;
        break;
      case 'revenue':
        cmp = a.revenue - b.revenue;
        break;
    }
    if (cmp !== 0) return cmp * dir;
    if (b.paid !== a.paid) return b.paid - a.paid;
    if (b.revenue !== a.revenue) return b.revenue - a.revenue;
    const cCmp = a.campaign.localeCompare(b.campaign);
    return cCmp !== 0 ? cCmp : a.content.localeCompare(b.content);
  });
}

// ============================================================
// Query Supabase (satu fungsi per daftar, filter account_id)
// ============================================================

const IN_CHUNK_SIZE = 200;

async function fetchStageContactIds(
  supabase: SupabaseClient,
  accountId: string,
  stages: readonly CustomerStage[]
): Promise<string[]> {
  const { data: tagRows, error: tagError } = await supabase
    .from('tags')
    .select('id, name')
    .eq('account_id', accountId);
  if (tagError) throw tagError;

  const matchingTagIds = (tagRows ?? [])
    .filter((row) => {
      const stage = parseStageFromTagName(row.name);
      return stage !== null && stages.includes(stage);
    })
    .map((row) => row.id);

  if (matchingTagIds.length === 0) return [];

  const { data: contactTagRows, error: ctError } = await supabase
    .from('contact_tags')
    .select('contact_id')
    .in('tag_id', matchingTagIds);
  if (ctError) throw ctError;

  return Array.from(
    new Set((contactTagRows ?? []).map((row) => row.contact_id))
  );
}

interface ContactBatchOptions {
  testimoniCutoffIso?: string;
  orderBy?: { column: 'order_at'; ascending: boolean };
}

async function fetchContactsByIds(
  supabase: SupabaseClient,
  accountId: string,
  contactIds: readonly string[],
  options: ContactBatchOptions = {}
): Promise<CsContact[]> {
  if (contactIds.length === 0) return [];

  const results: CsContact[] = [];
  for (let i = 0; i < contactIds.length; i += IN_CHUNK_SIZE) {
    const chunk = contactIds.slice(i, i + IN_CHUNK_SIZE);
    let query = supabase
      .from('contacts')
      .select(CS_CONTACT_SELECT)
      .eq('account_id', accountId)
      .in('id', chunk);

    if (options.testimoniCutoffIso) {
      query = query
        .not('order_at', 'is', null)
        .lte('order_at', options.testimoniCutoffIso)
        .is('testimoni_status', null);
    }
    if (options.orderBy) {
      query = query.order(options.orderBy.column, {
        ascending: options.orderBy.ascending,
        nullsFirst: false,
      });
    }

    const { data, error } = await query;
    if (error) throw error;
    results.push(
      ...normalizeCsContacts((data ?? []) as unknown as RawCsContact[])
    );
  }
  return results;
}

export async function fetchAccountTags(
  supabase: SupabaseClient,
  accountId: string
): Promise<Tag[]> {
  const { data, error } = await supabase
    .from('tags')
    .select('*')
    .eq('account_id', accountId)
    .order('name');
  if (error) throw error;
  return (data ?? []) as Tag[];
}

/** Daftar 1: Belum bayar — kontak bertag tahap 2, 3, atau 4; `order_at` terlama dulu. */
export async function fetchUnpaidTasks(
  supabase: SupabaseClient,
  accountId: string
): Promise<CsContact[]> {
  const contactIds = await fetchStageContactIds(supabase, accountId, [2, 3, 4]);
  const contacts = await fetchContactsByIds(supabase, accountId, contactIds, {
    orderBy: { column: 'order_at', ascending: true },
  });
  return filterUnpaidContacts(contacts);
}

/** Daftar 2: Follow-up — `followup_at <= hari ini` (WIB); `followup_at` terlama dulu. */
export async function fetchFollowupTasks(
  supabase: SupabaseClient,
  accountId: string,
  now: Date = new Date()
): Promise<CsContact[]> {
  const todayWib = getTodayWibDate(now);
  const { data, error } = await supabase
    .from('contacts')
    .select(CS_CONTACT_SELECT)
    .eq('account_id', accountId)
    .not('followup_at', 'is', null)
    .lte('followup_at', todayWib)
    .order('followup_at', { ascending: true, nullsFirst: false });

  if (error) throw error;
  return filterFollowupContacts(
    normalizeCsContacts((data ?? []) as unknown as RawCsContact[]),
    now
  );
}

/**
 * Daftar 3: Minta testimoni — bertag tahap 5, `order_at <= hari ini - 7 hari` (WIB),
 * `testimoni_status IS NULL`; `order_at` terlama dulu.
 */
export async function fetchTestimoniTasks(
  supabase: SupabaseClient,
  accountId: string,
  now: Date = new Date()
): Promise<CsContact[]> {
  const contactIds = await fetchStageContactIds(supabase, accountId, [5]);
  const cutoffIso = getTestimoniCutoffIso(now);
  const contacts = await fetchContactsByIds(supabase, accountId, contactIds, {
    testimoniCutoffIso: cutoffIso,
    orderBy: { column: 'order_at', ascending: true },
  });
  return filterTestimoniContacts(contacts, now);
}

/** Daftar 4: Calon pembeli — bertag tahap 5; `order_at` terbaru dulu. */
export async function fetchProspectTasks(
  supabase: SupabaseClient,
  accountId: string
): Promise<CsContact[]> {
  const contactIds = await fetchStageContactIds(supabase, accountId, [5]);
  const contacts = await fetchContactsByIds(supabase, accountId, contactIds, {
    orderBy: { column: 'order_at', ascending: false },
  });
  return filterProspectContacts(contacts);
}

/**
 * Daftar 5: Laporan Asal pembeli — dikelompokkan di klien dari satu query kontak akun.
 * ponytail: perlu dipindah ke RPC bila kontak > 1000
 */
export async function fetchBuyerOriginReport(
  supabase: SupabaseClient,
  accountId: string,
  noUtmLabel: string
): Promise<BuyerOriginRow[]> {
  // ponytail: perlu dipindah ke RPC bila kontak > 1000
  const { data, error } = await supabase
    .from('contacts')
    .select(CS_CONTACT_SELECT)
    .eq('account_id', accountId);
  if (error) throw error;

  const contacts = normalizeCsContacts(
    (data ?? []) as unknown as RawCsContact[]
  );
  return sortBuyerOriginRows(
    buildBuyerOriginReport(contacts, noUtmLabel),
    DEFAULT_ORIGIN_SORT
  );
}
