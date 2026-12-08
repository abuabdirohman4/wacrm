import type { SupabaseClient } from '@supabase/supabase-js';
import type { Contact, Tag, TestimoniStatus } from '@/types';

export type CustomerStage = 1 | 2 | 3 | 4 | 5;

export const STAGE_TAG_REGEX = /^([1-5]) /;
export const OFFERED_TAG_PREFIX = 'ditawari ';
export const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;

export const TESTIMONI_WAVE_SIZE = 3;
export const TESTIMONI_WAVE_GAP_DAYS = 2;
export const MAX_FOLLOWUPS = 3;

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

export type FollowupStatusFilter = 'active' | 'stopped' | 'all';

export interface TestimoniWaveResult {
  rows: CsContact[];
  nextWaveDate: string | null;
}

export interface TodayCsTasksData {
  unpaid: CsContact[];
  followup: CsContact[];
  testimoniWave: TestimoniWaveResult;
}

export type TaskSortColumn =
  | 'name'
  | 'phone'
  | 'stage'
  | 'offered'
  | 'order_at'
  | 'followup_at'
  | 'followup_count'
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

/** Tanggal batas `hari ini (WIB) - TESTIMONI_WAVE_GAP_DAYS`, format `YYYY-MM-DD`. */
export function getTestimoniWaveCutoffDateWib(now: Date = new Date()): string {
  return addDaysWibDate(-TESTIMONI_WAVE_GAP_DAYS, now);
}

/**
 * Batas akhir hari `hari ini (WIB) - 2 hari` dalam format ISO ber-offset WIB.
 * Permintaan testimoni (`testimoni_status = 'diminta'`) dengan `testimoni_at`
 * sesudah batas ini masih berusia kurang dari 2 hari kalender WIB.
 */
export function getTestimoniWaveCutoffIso(now: Date = new Date()): string {
  return `${getTestimoniWaveCutoffDateWib(now)}T23:59:59.999+07:00`;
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

export function isFollowupStopped(
  contact: Pick<Contact, 'followup_stopped_at'>
): boolean {
  return Boolean(contact.followup_stopped_at);
}

export function filterByFollowupStatus<
  T extends Pick<Contact, 'followup_stopped_at'>,
>(contacts: readonly T[], mode: FollowupStatusFilter): T[] {
  if (mode === 'active') {
    return contacts.filter((c) => !isFollowupStopped(c));
  }
  if (mode === 'stopped') {
    return contacts.filter((c) => isFollowupStopped(c));
  }
  return [...contacts];
}

/**
 * Aturan jatuh tempo Belum bayar di tab Hari ini:
 * `followup_stopped_at IS NULL` DAN (`followup_at <= hari ini` ATAU (`followup_at IS NULL` DAN `followup_count = 0`)).
 */
export function isUnpaidDueToday(
  contact: Pick<Contact, 'followup_at' | 'followup_count' | 'followup_stopped_at'>,
  now: Date = new Date()
): boolean {
  if (contact.followup_stopped_at) return false;
  if (isFollowupDue(contact.followup_at, now)) return true;
  return !contact.followup_at && (contact.followup_count ?? 0) === 0;
}

/**
 * Aturan jatuh tempo Follow-up di tab Hari ini:
 * `followup_at <= hari ini` (WIB), tanpa yang berhenti.
 */
export function isFollowupDueToday(
  contact: Pick<Contact, 'followup_at' | 'followup_stopped_at'>,
  now: Date = new Date()
): boolean {
  return !contact.followup_stopped_at && isFollowupDue(contact.followup_at, now);
}

/**
 * Menghitung langkah berikutnya saat tombol "Sudah follow-up" diklik:
 * `followup_count + 1`, `followup_at = hari ini + 2 hari`. Bila `followup_count`
 * mencapai `MAX_FOLLOWUPS`, `followup_at = NULL`.
 */
export function computeNextFollowup(
  currentCount: number | null | undefined,
  now: Date = new Date()
): {
  followup_count: number;
  followup_at: string | null;
  reachedMax: boolean;
} {
  const base = Math.max(0, Math.trunc(Number(currentCount) || 0));
  const nextCount = base + 1;
  if (nextCount >= MAX_FOLLOWUPS) {
    return {
      followup_count: nextCount,
      followup_at: null,
      reachedMax: true,
    };
  }
  return {
    followup_count: nextCount,
    followup_at: addDaysWibDate(2, now),
    reachedMax: false,
  };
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

/**
 * Memeriksa apakah ada gelombang testimoni aktif (`testimoni_status = 'diminta'`
 * dengan `testimoni_at` kurang dari 2 hari kalender WIB lalu). Mengembalikan
 * tanggal pembukaan gelombang berikut (`YYYY-MM-DD` WIB), atau `null` bila
 * gelombang boleh dibuka sekarang.
 */
export function getNextTestimoniWaveDate(
  requestedContacts: readonly Pick<Contact, 'testimoni_status' | 'testimoni_at'>[],
  now: Date = new Date()
): string | null {
  const todayWib = getTodayWibDate(now);
  let latestUnlockDate: string | null = null;

  for (const contact of requestedContacts) {
    if (contact.testimoni_status !== 'diminta' || !contact.testimoni_at) {
      continue;
    }
    const ms = Date.parse(contact.testimoni_at);
    if (Number.isNaN(ms)) continue;
    const unlockDate = addDaysWibDate(TESTIMONI_WAVE_GAP_DAYS, new Date(ms));
    if (unlockDate > todayWib) {
      if (!latestUnlockDate || unlockDate > latestUnlockDate) {
        latestUnlockDate = unlockDate;
      }
    }
  }

  return latestUnlockDate;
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

/** Mengenali nilai UTM yang seluruhnya angka (ID kampanye/iklan). */
export function isNumericUtmValue(value: string | null | undefined): boolean {
  const trimmed = (value ?? '').trim();
  return trimmed.length > 0 && /^\d+$/.test(trimmed);
}

/** Mengambil label tampilan UTM bila ada di `utm_labels`, atau nilai mentahnya. */
export function resolveUtmDisplay(
  rawValue: string,
  labels: Readonly<Record<string, string>>,
  noUtmLabel?: string
): string {
  if (noUtmLabel && rawValue === noUtmLabel) return rawValue;
  const custom = labels[rawValue]?.trim();
  return custom || rawValue;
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

export function filterTodayUnpaidContacts(
  contacts: readonly CsContact[],
  now: Date = new Date()
): CsContact[] {
  return filterUnpaidContacts(contacts).filter((c) => isUnpaidDueToday(c, now));
}

export function filterFollowupContacts(
  contacts: readonly CsContact[],
  now: Date = new Date()
): CsContact[] {
  return contacts
    .filter(
      (c) =>
        isFollowupDue(c.followup_at, now) ||
        Boolean(c.followup_stopped_at) ||
        (!c.followup_at && (c.followup_count ?? 0) >= MAX_FOLLOWUPS)
    )
    .sort((a, b) => {
      const cmp = compareNullableIsoAsc(a.followup_at, b.followup_at);
      return cmp !== 0 ? cmp : compareNullableIsoAsc(a.created_at, b.created_at);
    });
}

export function filterTodayFollowupContacts(
  contacts: readonly CsContact[],
  now: Date = new Date()
): CsContact[] {
  return contacts
    .filter((c) => isFollowupDueToday(c, now))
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

export function buildTestimoniWave(
  candidates: readonly CsContact[],
  requestedContacts: readonly Pick<Contact, 'testimoni_status' | 'testimoni_at'>[],
  now: Date = new Date()
): TestimoniWaveResult {
  const sortedCandidates = filterTestimoniContacts(candidates, now);
  const nextWaveDate = getNextTestimoniWaveDate(requestedContacts, now);
  if (nextWaveDate) {
    return { rows: [], nextWaveDate };
  }
  return {
    rows: sortedCandidates.slice(0, TESTIMONI_WAVE_SIZE),
    nextWaveDate: null,
  };
}

export function buildTodayTasks(
  input: {
    unpaid: readonly CsContact[];
    followup: readonly CsContact[];
    testimoni: readonly CsContact[];
    activeRequests: readonly Pick<Contact, 'testimoni_status' | 'testimoni_at'>[];
  },
  now: Date = new Date()
): TodayCsTasksData {
  return {
    unpaid: filterTodayUnpaidContacts(input.unpaid, now),
    followup: filterTodayFollowupContacts(input.followup, now),
    testimoniWave: buildTestimoniWave(
      input.testimoni,
      input.activeRequests,
      now
    ),
  };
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
      case 'followup_count': {
        const ca = a.followup_count ?? 0;
        const cb = b.followup_count ?? 0;
        const cmp = ca - cb;
        return cmp !== 0 ? cmp * dir : a.id.localeCompare(b.id);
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
  sort: OriginSort,
  labels: Readonly<Record<string, string>> = {}
): BuyerOriginRow[] {
  const dir = sort.ascending ? 1 : -1;
  return [...rows].sort((a, b) => {
    let cmp = 0;
    switch (sort.column) {
      case 'campaign':
        cmp = resolveUtmDisplay(a.campaign, labels).localeCompare(
          resolveUtmDisplay(b.campaign, labels)
        );
        break;
      case 'content':
        cmp = resolveUtmDisplay(a.content, labels).localeCompare(
          resolveUtmDisplay(b.content, labels)
        );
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

/**
 * Daftar 2: Follow-up — `followup_at <= hari ini` (WIB), beserta kontak yang
 * dihentikan / mencapai batas follow-up untuk saringan tab penuh.
 */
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
    .or(
      `followup_at.lte.${todayWib},followup_stopped_at.not.is.null,and(followup_at.is.null,followup_count.gte.${MAX_FOLLOWUPS})`
    )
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

/**
 * Mengambil kontak yang sudah diminta testimoni (`testimoni_status = 'diminta'`)
 * dalam jendela < 2 hari WIB untuk menentukan status gelombang aktif.
 */
export async function fetchActiveTestimoniRequests(
  supabase: SupabaseClient,
  accountId: string,
  now: Date = new Date()
): Promise<Pick<Contact, 'testimoni_status' | 'testimoni_at'>[]> {
  const waveCutoffIso = getTestimoniWaveCutoffIso(now);
  const { data, error } = await supabase
    .from('contacts')
    .select('testimoni_status, testimoni_at')
    .eq('account_id', accountId)
    .eq('testimoni_status', 'diminta')
    .not('testimoni_at', 'is', null)
    .gt('testimoni_at', waveCutoffIso);

  if (error) throw error;
  return (data ?? []) as Pick<Contact, 'testimoni_status' | 'testimoni_at'>[];
}

/**
 * Gabungan tugas CS yang jatuh tempo hari ini — dipakai bersama oleh tab
 * "Hari ini" di `/tasks` dan kartu ringkas "Tugas CS hari ini" di `/dashboard`.
 */
export async function fetchTodayTasks(
  supabase: SupabaseClient,
  accountId: string,
  now: Date = new Date()
): Promise<TodayCsTasksData> {
  const [unpaid, followup, testimoni, activeRequests] = await Promise.all([
    fetchUnpaidTasks(supabase, accountId),
    fetchFollowupTasks(supabase, accountId, now),
    fetchTestimoniTasks(supabase, accountId, now),
    fetchActiveTestimoniRequests(supabase, accountId, now),
  ]);

  return buildTodayTasks(
    { unpaid, followup, testimoni, activeRequests },
    now
  );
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

/** Mengambil pemetaan `utm_value -> label` milik akun dari tabel `utm_labels`. */
export async function fetchUtmLabels(
  supabase: SupabaseClient,
  accountId: string
): Promise<Record<string, string>> {
  const { data, error } = await supabase
    .from('utm_labels')
    .select('utm_value, label')
    .eq('account_id', accountId);

  if (error) {
    // Tetap aman bila halaman dibuka sebelum migrasi 067 dijalankan.
    if (error.code === '42P01' || error.code === 'PGRST205') {
      return {};
    }
    throw error;
  }

  const map: Record<string, string> = {};
  for (const row of (data ?? []) as { utm_value: string; label: string }[]) {
    if (row.utm_value && row.label) {
      map[row.utm_value] = row.label;
    }
  }
  return map;
}

/** Upsert (atau hapus bila dikosongkan) label untuk suatu `utm_value`. */
export async function saveUtmLabel(
  supabase: SupabaseClient,
  accountId: string,
  utmValue: string,
  label: string
): Promise<void> {
  const trimmedValue = utmValue.trim();
  const trimmedLabel = label.trim();
  if (!trimmedValue) return;

  if (!trimmedLabel) {
    const { error } = await supabase
      .from('utm_labels')
      .delete()
      .eq('account_id', accountId)
      .eq('utm_value', trimmedValue);
    if (error) throw error;
    return;
  }

  const { error } = await supabase.from('utm_labels').upsert(
    {
      account_id: accountId,
      utm_value: trimmedValue,
      label: trimmedLabel,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'account_id,utm_value' }
  );
  if (error) throw error;
}
