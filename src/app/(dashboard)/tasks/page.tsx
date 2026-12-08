'use client';

import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import {
  CalendarClock,
  Check,
  ExternalLink,
  ListChecks,
  Loader2,
  Pencil,
  Star,
  Tag as TagIcon,
} from 'lucide-react';
import { Input } from '@/components/ui/input';

import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/hooks/use-auth';
import { useCan } from '@/hooks/use-can';
import { cn } from '@/lib/utils';
import { addContactTag, deleteContactTag } from '@/lib/contacts/tag-api';
import type { Tag, TestimoniStatus } from '@/types';
import { Button, buttonVariants } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { PageSizeSelect, TablePager } from '@/components/ui/table-pager';
import { SortableHead } from '@/components/ui/sortable-head';
import { ContactDetailView } from '@/components/contacts/contact-detail-view';
import {
  addDaysWibDate,
  buildTestimoniWave,
  buildWaMeUrl,
  computeNextFollowup,
  DEFAULT_ORIGIN_SORT,
  fetchAccountTags,
  fetchActiveTestimoniRequests,
  fetchBuyerOriginReport,
  fetchFollowupTasks,
  fetchProspectTasks,
  fetchTestimoniTasks,
  fetchUnpaidTasks,
  fetchUtmLabels,
  filterByFollowupStatus,
  filterTodayFollowupContacts,
  filterTodayUnpaidContacts,
  formatRupiah,
  getContactStageTag,
  getOfferedTags,
  isFollowupStopped,
  isNumericUtmValue,
  MAX_FOLLOWUPS,
  nextOriginSort,
  nextTaskSort,
  resolveUtmDisplay,
  saveUtmLabel,
  sortBuyerOriginRows,
  sortCsContacts,
  TESTIMONI_STATUSES,
  type BuyerOriginRow,
  type CsContact,
  type FollowupStatusFilter,
  type OriginSort,
  type OriginSortColumn,
  type TaskSort,
  type TaskSortColumn,
  type TestimoniWaveResult,
} from '@/lib/cs/tasks';

const TASK_TABS = [
  'today',
  'unpaid',
  'followup',
  'testimoni',
  'prospects',
  'origins',
] as const;

type TaskTab = (typeof TASK_TABS)[number];
type ListKind = 'unpaid' | 'followup' | 'testimoni' | 'prospects';
type StatusKind = 'unpaid' | 'followup';
type PagedTab = ListKind | 'origins';

function resolveTab(raw: string | null): TaskTab {
  if (raw && (TASK_TABS as readonly string[]).includes(raw)) {
    return raw as TaskTab;
  }
  return 'today';
}

const INITIAL_TASK_SORTS: Record<ListKind, TaskSort> = {
  unpaid: { column: 'order_at', ascending: true },
  followup: { column: 'followup_at', ascending: true },
  testimoni: { column: 'order_at', ascending: true },
  prospects: { column: 'order_at', ascending: false },
};

const INITIAL_PAGES: Record<PagedTab, number> = {
  unpaid: 0,
  followup: 0,
  testimoni: 0,
  prospects: 0,
  origins: 0,
};

function formatWibOrderDate(iso: string | null | undefined, locale: string): string {
  if (!iso) return '';
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return '';
  return new Date(ms).toLocaleDateString(locale, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Jakarta',
  });
}

function formatCalendarDate(dateStr: string | null | undefined, locale: string): string {
  if (!dateStr) return '';
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateStr);
  if (!match) return '';
  const utc = new Date(
    Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
  );
  return utc.toLocaleDateString(locale, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

function formatPercent(value: number, locale: string): string {
  const formatted = new Intl.NumberFormat(locale, {
    maximumFractionDigits: 1,
  }).format(Number.isFinite(value) ? value : 0);
  return `${formatted}%`;
}

export default function TasksPage() {
  return (
    <Suspense fallback={null}>
      <TasksPageInner />
    </Suspense>
  );
}

function TasksPageInner() {
  const t = useTranslations('CsTasks');
  const locale = useLocale();
  const router = useRouter();
  const searchParams = useSearchParams();
  const supabase = createClient();
  const { accountId, profileLoading } = useAuth();
  const canEdit = useCan('send-messages');

  const activeTab = resolveTab(searchParams.get('tab'));

  const [loading, setLoading] = useState(true);
  const [unpaidList, setUnpaidList] = useState<CsContact[]>([]);
  const [followupList, setFollowupList] = useState<CsContact[]>([]);
  const [testimoniList, setTestimoniList] = useState<CsContact[]>([]);
  const [prospectList, setProspectList] = useState<CsContact[]>([]);
  const [originRows, setOriginRows] = useState<BuyerOriginRow[]>([]);
  const [accountTags, setAccountTags] = useState<Tag[]>([]);
  const [activeRequests, setActiveRequests] = useState<
    Pick<CsContact, 'testimoni_status' | 'testimoni_at'>[]
  >([]);
  const [utmLabels, setUtmLabels] = useState<Record<string, string>>({});
  const [statusFilter, setStatusFilter] = useState<
    Record<StatusKind, FollowupStatusFilter>
  >({ unpaid: 'active', followup: 'active' });
  const [editingUtm, setEditingUtm] = useState<{
    value: string;
    draft: string;
  } | null>(null);

  const [pageSize, setPageSize] = useState<number>(50);
  const [pages, setPages] = useState<Record<PagedTab, number>>(INITIAL_PAGES);
  const [taskSorts, setTaskSorts] =
    useState<Record<ListKind, TaskSort>>(INITIAL_TASK_SORTS);
  const [originSort, setOriginSort] = useState<OriginSort>(DEFAULT_ORIGIN_SORT);

  const [savingKeys, setSavingKeys] = useState<Set<string>>(new Set());
  const [detailOpen, setDetailOpen] = useState(false);
  const [detailContactId, setDetailContactId] = useState<string | null>(null);

  const fetchSeq = useRef(0);
  const noUtmLabel = t('origins.noUtm');

  const loadAll = useCallback(
    async (options?: { silent?: boolean }) => {
      if (profileLoading) return;
      if (!accountId) {
        setUnpaidList([]);
        setFollowupList([]);
        setTestimoniList([]);
        setProspectList([]);
        setOriginRows([]);
        setAccountTags([]);
        setActiveRequests([]);
        setUtmLabels({});
        setLoading(false);
        return;
      }

      const seq = ++fetchSeq.current;
      if (!options?.silent) setLoading(true);

      try {
        const now = new Date();
        const [
          unpaid,
          followup,
          testimoni,
          prospects,
          origins,
          tags,
          requests,
          labels,
        ] =
          await Promise.all([
            fetchUnpaidTasks(supabase, accountId),
            fetchFollowupTasks(supabase, accountId, now),
            fetchTestimoniTasks(supabase, accountId, now),
            fetchProspectTasks(supabase, accountId),
            fetchBuyerOriginReport(supabase, accountId, noUtmLabel),
            fetchAccountTags(supabase, accountId),
            fetchActiveTestimoniRequests(supabase, accountId, now),
            fetchUtmLabels(supabase, accountId),
          ]);

        if (seq !== fetchSeq.current) return;
        setUnpaidList(unpaid);
        setFollowupList(followup);
        setTestimoniList(testimoni);
        setProspectList(prospects);
        setOriginRows(origins);
        setAccountTags(tags);
        setActiveRequests(requests);
        setUtmLabels(labels);
      } catch {
        if (seq !== fetchSeq.current) return;
        toast.error(t('loadFailed'));
      } finally {
        if (seq === fetchSeq.current) {
          setLoading(false);
        }
      }
    },
    [accountId, noUtmLabel, profileLoading, supabase, t]
  );

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadAll();
  }, [loadAll]);

  const offeredAccountTags = useMemo(
    () => getOfferedTags(accountTags),
    [accountTags]
  );

  const todayUnpaid = useMemo(
    () => filterTodayUnpaidContacts(unpaidList),
    [unpaidList]
  );
  const todayFollowup = useMemo(
    () => filterTodayFollowupContacts(followupList),
    [followupList]
  );
  const wave: TestimoniWaveResult = useMemo(
    () => buildTestimoniWave(testimoniList, activeRequests),
    [testimoniList, activeRequests]
  );
  const todayTotal =
    todayUnpaid.length + todayFollowup.length + wave.rows.length;

  function goTab(next: TaskTab) {
    const params = new URLSearchParams(searchParams.toString());
    if (next === 'today') {
      params.delete('tab');
    } else {
      params.set('tab', next);
    }
    const qs = params.toString();
    router.replace(qs ? `/tasks?${qs}` : '/tasks', { scroll: false });
  }

  function setPageFor(tab: PagedTab, nextPage: number) {
    setPages((prev) => ({ ...prev, [tab]: nextPage }));
  }

  function handleSortList(kind: ListKind, column: TaskSortColumn) {
    setTaskSorts((prev) => ({
      ...prev,
      [kind]: nextTaskSort(prev[kind], column),
    }));
    setPageFor(kind, 0);
  }

  function handleSortOrigin(column: OriginSortColumn) {
    setOriginSort((prev) => nextOriginSort(prev, column));
    setPageFor('origins', 0);
  }

  function markSaving(key: string, active: boolean) {
    setSavingKeys((prev) => {
      const next = new Set(prev);
      if (active) next.add(key);
      else next.delete(key);
      return next;
    });
  }

  async function handleSetFollowup(contactId: string, nextDate: string | null) {
    if (!accountId) return;
    const key = `${contactId}:followup`;
    markSaving(key, true);
    try {
      const { error } = await supabase
        .from('contacts')
        .update({
          followup_at: nextDate,
          updated_at: new Date().toISOString(),
        })
        .eq('id', contactId)
        .eq('account_id', accountId);

      if (error) throw error;
      toast.success(
        nextDate ? t('toast.followupSaved') : t('toast.followupCleared')
      );
      await loadAll({ silent: true });
    } catch {
      toast.error(t('toast.saveFailed'));
    } finally {
      markSaving(key, false);
    }
  }

  async function handleDoneFollowup(contact: CsContact) {
    if (!accountId) return;
    const key = `${contact.id}:followup`;
    markSaving(key, true);
    try {
      const next = computeNextFollowup(contact.followup_count);
      const { error } = await supabase
        .from('contacts')
        .update({
          followup_count: next.followup_count,
          followup_at: next.followup_at,
          updated_at: new Date().toISOString(),
        })
        .eq('id', contact.id)
        .eq('account_id', accountId);
      if (error) throw error;
      toast.success(t('toast.followupDone'));
      await loadAll({ silent: true });
    } catch {
      toast.error(t('toast.saveFailed'));
    } finally {
      markSaving(key, false);
    }
  }

  async function handleSetStopped(contact: CsContact, stop: boolean) {
    if (!accountId) return;
    const key = `${contact.id}:followup`;
    markSaving(key, true);
    try {
      const nowIso = new Date().toISOString();
      const { error } = await supabase
        .from('contacts')
        .update({
          followup_stopped_at: stop ? nowIso : null,
          ...(stop ? { followup_at: null } : {}),
          updated_at: nowIso,
        })
        .eq('id', contact.id)
        .eq('account_id', accountId);
      if (error) throw error;
      toast.success(stop ? t('toast.followupStopped') : t('toast.followupResumed'));
      await loadAll({ silent: true });
    } catch {
      toast.error(t('toast.saveFailed'));
    } finally {
      markSaving(key, false);
    }
  }

  async function handleSaveUtmLabel() {
    if (!accountId || !editingUtm) return;
    const key = `utm:${editingUtm.value}`;
    markSaving(key, true);
    try {
      await saveUtmLabel(supabase, accountId, editingUtm.value, editingUtm.draft);
      toast.success(t('toast.labelSaved'));
      setEditingUtm(null);
      await loadAll({ silent: true });
    } catch {
      toast.error(t('toast.saveFailed'));
    } finally {
      markSaving(key, false);
    }
  }

  async function handleSetTestimoni(
    contactId: string,
    status: TestimoniStatus | null
  ) {
    if (!accountId) return;
    const key = `${contactId}:testimoni`;
    markSaving(key, true);
    try {
      const nowIso = new Date().toISOString();
      const { error } = await supabase
        .from('contacts')
        .update({
          testimoni_status: status,
          testimoni_at: status ? nowIso : null,
          updated_at: nowIso,
        })
        .eq('id', contactId)
        .eq('account_id', accountId);

      if (error) throw error;
      toast.success(t('toast.testimoniSaved'));
      await loadAll({ silent: true });
    } catch {
      toast.error(t('toast.saveFailed'));
    } finally {
      markSaving(key, false);
    }
  }

  async function handleToggleOfferedTag(contact: CsContact, tag: Tag) {
    const key = `${contact.id}:offered`;
    const isAssigned = contact.tags.some((ct) => ct.id === tag.id);
    markSaving(key, true);
    try {
      if (isAssigned) {
        await deleteContactTag(contact.id, tag.id);
      } else {
        await addContactTag(contact.id, tag.id);
      }
      toast.success(t('toast.offeredUpdated'));
      await loadAll({ silent: true });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('toast.saveFailed'));
    } finally {
      markSaving(key, false);
    }
  }

  function openContactDetail(contactId: string) {
    setDetailContactId(contactId);
    setDetailOpen(true);
  }

  function renderTaskRow(contact: CsContact, listKind: ListKind) {
    const stageInfo = getContactStageTag(contact.tags);
    const offeredTags =
      listKind === 'prospects' ? getOfferedTags(contact.tags) : [];
    const waUrl = buildWaMeUrl(contact.phone);

    const savingFollowup = savingKeys.has(`${contact.id}:followup`);
    const savingTestimoni = savingKeys.has(`${contact.id}:testimoni`);
    const savingOffered = savingKeys.has(`${contact.id}:offered`);

    const showTestimoniAction =
      listKind === 'testimoni' || listKind === 'prospects';
    const showOfferedColumn = listKind === 'prospects';
    const showStopColumns = listKind === 'unpaid' || listKind === 'followup';
    const stopped = isFollowupStopped(contact);

    return (
      <TableRow
        key={contact.id}
        className={cn(
          'border-border hover:bg-muted/50',
          stopped && 'opacity-60'
        )}
      >
        <TableCell className="font-medium text-foreground">
          <button
            type="button"
            onClick={() => openContactDetail(contact.id)}
            className="cursor-pointer text-left font-medium text-primary underline-offset-4 hover:underline"
          >
            {contact.name || (
              <span className="italic text-muted-foreground">
                {t('unnamed')}
              </span>
            )}
          </button>
          {showStopColumns && stopped && (
            <span className="ml-2 inline-flex items-center rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
              {t('stoppedChip')}
            </span>
          )}
        </TableCell>
        <TableCell className="font-mono text-xs text-muted-foreground">
          {contact.phone}
        </TableCell>
        <TableCell>
          {stageInfo ? (
            <span
              className="inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium"
              style={{
                backgroundColor: `${stageInfo.tag.color}20`,
                color: `color-mix(in srgb, ${stageInfo.tag.color} 55%, var(--chip-ink))`,
              }}
            >
              {stageInfo.tag.name}
            </span>
          ) : null}
        </TableCell>
        {showOfferedColumn && (
          <TableCell>
            <div className="flex flex-wrap gap-1">
              {offeredTags.map((tag) => (
                <span
                  key={tag.id}
                  className="inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium"
                  style={{
                    backgroundColor: `${tag.color}20`,
                    color: `color-mix(in srgb, ${tag.color} 55%, var(--chip-ink))`,
                  }}
                >
                  {tag.name}
                </span>
              ))}
            </div>
          </TableCell>
        )}
        <TableCell className="text-xs text-muted-foreground">
          {formatWibOrderDate(contact.order_at, locale)}
        </TableCell>
        <TableCell className="text-xs text-muted-foreground">
          {formatCalendarDate(contact.followup_at, locale)}
        </TableCell>
        {showStopColumns && (
          <TableCell className="text-xs tabular-nums text-muted-foreground">
            {contact.followup_count ?? 0}/{MAX_FOLLOWUPS}
          </TableCell>
        )}
        <TableCell className="text-xs text-muted-foreground">
          {contact.testimoni_status
            ? t(`testimoniStatus.${contact.testimoni_status}`)
            : ''}
        </TableCell>
        <TableCell>
          <div className="flex flex-wrap items-center gap-1.5">
            {waUrl ? (
              <a
                href={waUrl}
                target="_blank"
                rel="noopener noreferrer"
                className={cn(buttonVariants({ variant: 'outline', size: 'sm' }))}
              >
                <ExternalLink className="size-3.5" />
                {t('actions.openWa')}
              </a>
            ) : (
              <Button variant="outline" size="sm" disabled>
                <ExternalLink className="size-3.5" />
                {t('actions.openWa')}
              </Button>
            )}

            {showStopColumns && !stopped && (
              <Button
                variant="outline"
                size="sm"
                disabled={!canEdit || savingFollowup}
                onClick={() => void handleDoneFollowup(contact)}
              >
                {savingFollowup ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <Check className="size-3.5" />
                )}
                {t('actions.doneFollowup')}
              </Button>
            )}
            {showStopColumns && (
              <Button
                variant="outline"
                size="sm"
                disabled={!canEdit || savingFollowup}
                onClick={() => void handleSetStopped(contact, !stopped)}
              >
                {savingFollowup && (
                  <Loader2 className="size-3.5 animate-spin" />
                )}
                {stopped ? t('actions.resume') : t('actions.stop')}
              </Button>
            )}

            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={!canEdit || savingFollowup}
                  />
                }
              >
                {savingFollowup ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <CalendarClock className="size-3.5" />
                )}
                {t('actions.followup')}
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="border-border bg-popover">
                <DropdownMenuItem
                  onClick={() =>
                    void handleSetFollowup(contact.id, addDaysWibDate(1))
                  }
                >
                  {t('actions.followupTomorrow')}
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() =>
                    void handleSetFollowup(contact.id, addDaysWibDate(3))
                  }
                >
                  {t('actions.followup3Days')}
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() =>
                    void handleSetFollowup(contact.id, addDaysWibDate(7))
                  }
                >
                  {t('actions.followup7Days')}
                </DropdownMenuItem>
                <DropdownMenuSeparator className="bg-border" />
                <DropdownMenuItem
                  variant="destructive"
                  disabled={!contact.followup_at}
                  onClick={() => void handleSetFollowup(contact.id, null)}
                >
                  {t('actions.followupClear')}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>

            {showTestimoniAction && (
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={!canEdit || savingTestimoni}
                    />
                  }
                >
                  {savingTestimoni ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <Star className="size-3.5" />
                  )}
                  {t('actions.testimoni')}
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  align="end"
                  className="border-border bg-popover"
                >
                  {TESTIMONI_STATUSES.map((status) => (
                    <DropdownMenuItem
                      key={status}
                      onClick={() => void handleSetTestimoni(contact.id, status)}
                    >
                      <Check
                        className={cn(
                          'size-3.5',
                          contact.testimoni_status === status
                            ? 'opacity-100'
                            : 'opacity-0'
                        )}
                      />
                      {t(`testimoniStatus.${status}`)}
                    </DropdownMenuItem>
                  ))}
                  {contact.testimoni_status && (
                    <>
                      <DropdownMenuSeparator className="bg-border" />
                      <DropdownMenuItem
                        variant="destructive"
                        onClick={() => void handleSetTestimoni(contact.id, null)}
                      >
                        {t('testimoniStatus.empty')}
                      </DropdownMenuItem>
                    </>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            )}

            {showOfferedColumn && (
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={!canEdit || savingOffered}
                    />
                  }
                >
                  {savingOffered ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <TagIcon className="size-3.5" />
                  )}
                  {t('actions.markOffered')}
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  align="end"
                  className="w-64 border-border bg-popover"
                >
                  {offeredAccountTags.length === 0 ? (
                    <DropdownMenuItem
                      render={<Link href="/settings?tab=fields" />}
                      className="whitespace-normal text-xs text-muted-foreground"
                    >
                      {t('actions.createOfferedTagHint')}
                    </DropdownMenuItem>
                  ) : (
                    offeredAccountTags.map((tag) => {
                      const checked = contact.tags.some(
                        (ct) => ct.id === tag.id
                      );
                      return (
                        <DropdownMenuCheckboxItem
                          key={tag.id}
                          checked={checked}
                          onCheckedChange={() =>
                            void handleToggleOfferedTag(contact, tag)
                          }
                        >
                          <span
                            className="size-2 shrink-0 rounded-full"
                            style={{ backgroundColor: tag.color }}
                          />
                          <span className="truncate">{tag.name}</span>
                        </DropdownMenuCheckboxItem>
                      );
                    })
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        </TableCell>
      </TableRow>
    );
  }

  function renderPreviewTable(rows: CsContact[], listKind: ListKind) {
    return (
      <div className="overflow-hidden rounded-lg border border-border">
        <Table>
          <TableHeader>
            <TableRow className="border-border hover:bg-transparent">
              <TableHead className="text-muted-foreground">
                {t('columns.name')}
              </TableHead>
              <TableHead className="text-muted-foreground">
                {t('columns.phone')}
              </TableHead>
              <TableHead className="text-muted-foreground">
                {t('columns.stage')}
              </TableHead>
              <TableHead className="text-muted-foreground">
                {t('columns.orderAt')}
              </TableHead>
              <TableHead className="text-muted-foreground">
                {t('columns.followup')}
              </TableHead>
              {(listKind === 'unpaid' || listKind === 'followup') && (
                <TableHead className="text-muted-foreground">
                  {t('columns.followupCount')}
                </TableHead>
              )}
              <TableHead className="text-muted-foreground">
                {t('columns.testimoni')}
              </TableHead>
              <TableHead className="text-muted-foreground">
                {t('columns.actions')}
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.slice(0, 10).map((contact) => renderTaskRow(contact, listKind))}
          </TableBody>
        </Table>
      </div>
    );
  }

  function renderFullTaskTab(
    rows: CsContact[],
    listKind: ListKind,
    emptyMessage: string
  ) {
    const sort = taskSorts[listKind];
    const showStop = listKind === 'unpaid' || listKind === 'followup';
    const filtered = showStop
      ? filterByFollowupStatus(rows, statusFilter[listKind])
      : rows;
    const sorted = sortCsContacts(filtered, sort);
    const maxPage = Math.max(0, Math.ceil(sorted.length / pageSize) - 1);
    const currentPage = Math.min(pages[listKind], maxPage);
    const pageRows = sorted.slice(
      currentPage * pageSize,
      (currentPage + 1) * pageSize
    );
    const dirOf = (col: TaskSortColumn) =>
      sort.column === col ? (sort.ascending ? 'asc' : 'desc') : null;
    const showOffered = listKind === 'prospects';
    const colSpan = (showOffered ? 8 : 7) + (showStop ? 1 : 0);

    return (
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <PageSizeSelect
            value={pageSize}
            onChange={(n) => {
              setPageSize(n);
              setPageFor(listKind, 0);
            }}
          />
          {showStop && (
            <div className="flex items-center gap-1 rounded-lg bg-muted p-1">
              {(['active', 'stopped', 'all'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => {
                    setStatusFilter((prev) => ({ ...prev, [listKind]: mode }));
                    setPageFor(listKind, 0);
                  }}
                  className={cn(
                    'cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
                    statusFilter[listKind] === mode
                      ? 'bg-background text-foreground shadow-sm'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  {t(`statusFilter.${mode}`)}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="overflow-hidden rounded-lg border border-border">
          <Table>
            <TableHeader>
              <TableRow className="border-border hover:bg-transparent">
                <SortableHead
                  direction={dirOf('name')}
                  onSort={() => handleSortList(listKind, 'name')}
                >
                  {t('columns.name')}
                </SortableHead>
                <SortableHead
                  direction={dirOf('phone')}
                  onSort={() => handleSortList(listKind, 'phone')}
                >
                  {t('columns.phone')}
                </SortableHead>
                <SortableHead
                  direction={dirOf('stage')}
                  onSort={() => handleSortList(listKind, 'stage')}
                >
                  {t('columns.stage')}
                </SortableHead>
                {showOffered && (
                  <SortableHead
                    direction={dirOf('offered')}
                    onSort={() => handleSortList(listKind, 'offered')}
                  >
                    {t('columns.offered')}
                  </SortableHead>
                )}
                <SortableHead
                  direction={dirOf('order_at')}
                  onSort={() => handleSortList(listKind, 'order_at')}
                >
                  {t('columns.orderAt')}
                </SortableHead>
                <SortableHead
                  direction={dirOf('followup_at')}
                  onSort={() => handleSortList(listKind, 'followup_at')}
                >
                  {t('columns.followup')}
                </SortableHead>
                {showStop && (
                  <SortableHead
                    direction={dirOf('followup_count')}
                    onSort={() => handleSortList(listKind, 'followup_count')}
                  >
                    {t('columns.followupCount')}
                  </SortableHead>
                )}
                <SortableHead
                  direction={dirOf('testimoni_status')}
                  onSort={() => handleSortList(listKind, 'testimoni_status')}
                >
                  {t('columns.testimoni')}
                </SortableHead>
                <TableHead className="text-muted-foreground">
                  {t('columns.actions')}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {pageRows.length === 0 ? (
                <TableRow className="border-border">
                  <TableCell colSpan={colSpan} className="py-12 text-center">
                    <div className="flex flex-col items-center gap-2">
                      <ListChecks className="size-8 text-muted-foreground" />
                      <p className="text-sm text-muted-foreground">
                        {emptyMessage}
                      </p>
                    </div>
                  </TableCell>
                </TableRow>
              ) : (
                pageRows.map((contact) => renderTaskRow(contact, listKind))
              )}
            </TableBody>
          </Table>
        </div>

        <TablePager
          page={currentPage}
          pageSize={pageSize}
          total={sorted.length}
          onPage={(p) => setPageFor(listKind, p)}
        />
      </div>
    );
  }

  function renderUtmCell(raw: string) {
    const display = resolveUtmDisplay(raw, utmLabels, noUtmLabel);
    if (!isNumericUtmValue(raw)) return display;

    if (editingUtm?.value === raw) {
      const saving = savingKeys.has(`utm:${raw}`);
      return (
        <form
          className="flex items-center gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            void handleSaveUtmLabel();
          }}
        >
          <Input
            autoFocus
            value={editingUtm.draft}
            disabled={saving}
            placeholder={t('origins.labelPlaceholder')}
            onChange={(e) =>
              setEditingUtm({ value: raw, draft: e.target.value })
            }
            className="h-7 w-44 text-xs"
          />
          <Button type="submit" size="sm" disabled={saving}>
            {saving && <Loader2 className="size-3.5 animate-spin" />}
            {t('origins.saveLabel')}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={saving}
            onClick={() => setEditingUtm(null)}
          >
            {t('origins.cancelLabel')}
          </Button>
        </form>
      );
    }

    return (
      <span className="inline-flex items-center gap-1.5">
        <span title={raw}>{display}</span>
        {canEdit && (
          <button
            type="button"
            aria-label={t('origins.nameIt')}
            title={t('origins.nameIt')}
            onClick={() =>
              setEditingUtm({ value: raw, draft: utmLabels[raw] ?? '' })
            }
            className="cursor-pointer rounded p-0.5 text-muted-foreground hover:text-foreground"
          >
            <Pencil className="size-3.5" />
          </button>
        )}
      </span>
    );
  }

  function renderOriginsTab() {
    const sorted = sortBuyerOriginRows(originRows, originSort, utmLabels);
    const maxPage = Math.max(0, Math.ceil(sorted.length / pageSize) - 1);
    const currentPage = Math.min(pages.origins, maxPage);
    const pageRows = sorted.slice(
      currentPage * pageSize,
      (currentPage + 1) * pageSize
    );
    const dirOf = (col: OriginSortColumn) =>
      originSort.column === col ? (originSort.ascending ? 'asc' : 'desc') : null;

    return (
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <PageSizeSelect
            value={pageSize}
            onChange={(n) => {
              setPageSize(n);
              setPageFor('origins', 0);
            }}
          />
        </div>

        <div className="overflow-hidden rounded-lg border border-border">
          <Table>
            <TableHeader>
              <TableRow className="border-border hover:bg-transparent">
                <SortableHead
                  direction={dirOf('campaign')}
                  onSort={() => handleSortOrigin('campaign')}
                >
                  {t('origins.columns.campaign')}
                </SortableHead>
                <SortableHead
                  direction={dirOf('content')}
                  onSort={() => handleSortOrigin('content')}
                >
                  {t('origins.columns.content')}
                </SortableHead>
                <SortableHead
                  direction={dirOf('source')}
                  onSort={() => handleSortOrigin('source')}
                >
                  {t('origins.columns.source')}
                </SortableHead>
                <SortableHead
                  direction={dirOf('contacts')}
                  onSort={() => handleSortOrigin('contacts')}
                  className="text-right"
                >
                  {t('origins.columns.contacts')}
                </SortableHead>
                <SortableHead
                  direction={dirOf('paid')}
                  onSort={() => handleSortOrigin('paid')}
                  className="text-right"
                >
                  {t('origins.columns.paid')}
                </SortableHead>
                <SortableHead
                  direction={dirOf('conversion')}
                  onSort={() => handleSortOrigin('conversion')}
                  className="text-right"
                >
                  {t('origins.columns.conversion')}
                </SortableHead>
                <SortableHead
                  direction={dirOf('revenue')}
                  onSort={() => handleSortOrigin('revenue')}
                  className="text-right"
                >
                  {t('origins.columns.revenue')}
                </SortableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {pageRows.length === 0 ? (
                <TableRow className="border-border">
                  <TableCell colSpan={7} className="py-12 text-center">
                    <div className="flex flex-col items-center gap-2">
                      <ListChecks className="size-8 text-muted-foreground" />
                      <p className="text-sm text-muted-foreground">
                        {t('empty.origins')}
                      </p>
                    </div>
                  </TableCell>
                </TableRow>
              ) : (
                pageRows.map((row) => (
                  <TableRow
                    key={`${row.campaign}\u0000${row.content}`}
                    className="border-border hover:bg-muted/50"
                  >
                    <TableCell className="font-medium text-foreground">
                      {renderUtmCell(row.campaign)}
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {renderUtmCell(row.content)}
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {row.source}
                    </TableCell>
                    <TableCell className="text-right tabular-nums text-foreground">
                      {row.contacts}
                    </TableCell>
                    <TableCell className="text-right font-medium tabular-nums text-foreground">
                      {row.paid}
                    </TableCell>
                    <TableCell className="text-right tabular-nums text-muted-foreground">
                      {formatPercent(row.conversion, locale)}
                    </TableCell>
                    <TableCell className="text-right font-medium tabular-nums text-foreground">
                      {formatRupiah(row.revenue)}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>

        <TablePager
          page={currentPage}
          pageSize={pageSize}
          total={sorted.length}
          onPage={(p) => setPageFor('origins', p)}
        />
      </div>
    );
  }

  function renderTodayTab() {
    if (todayTotal === 0 && !wave.nextWaveDate) {
      return (
        <div className="flex flex-col items-center justify-center gap-2 rounded-lg border border-border bg-card py-16 text-center">
          <ListChecks className="size-10 text-muted-foreground" />
          <p className="text-sm font-medium text-muted-foreground">
            {t('empty.today')}
          </p>
        </div>
      );
    }

    const sections: {
      key: ListKind;
      title: string;
      rows: CsContact[];
    }[] = [
      { key: 'unpaid', title: t('sections.unpaid'), rows: todayUnpaid },
      { key: 'followup', title: t('sections.followup'), rows: todayFollowup },
      { key: 'testimoni', title: t('sections.testimoni'), rows: wave.rows },
    ];

    return (
      <div className="space-y-6">
        {sections.map((section) => (
          <section key={section.key} className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-semibold text-foreground">
                  {section.title}
                </h2>
                <span className="inline-flex items-center rounded-full bg-muted px-2 py-0.5 text-xs font-medium tabular-nums text-muted-foreground">
                  {section.rows.length}
                </span>
              </div>
              {section.rows.length > 0 && (
                <button
                  type="button"
                  onClick={() => goTab(section.key)}
                  className="cursor-pointer text-xs font-medium text-primary underline-offset-4 hover:underline"
                >
                  {t('viewAll')}
                </button>
              )}
            </div>
            {section.rows.length === 0 ? (
              <p className="rounded-lg border border-border bg-card px-4 py-6 text-center text-xs text-muted-foreground">
                {section.key === 'testimoni' && wave.nextWaveDate
                  ? t('waveNext', {
                      date: formatCalendarDate(wave.nextWaveDate, locale),
                    })
                  : t('empty.section')}
              </p>
            ) : (
              renderPreviewTable(section.rows, section.key)
            )}
          </section>
        ))}
      </div>
    );
  }

  const tabMeta: { id: TaskTab; label: string; count?: number }[] = [
    {
      id: 'today',
      label: t('tabs.today'),
      count: todayTotal,
    },
    { id: 'unpaid', label: t('tabs.unpaid'), count: filterByFollowupStatus(unpaidList, 'active').length },
    { id: 'followup', label: t('tabs.followup'), count: filterByFollowupStatus(followupList, 'active').length },
    {
      id: 'testimoni',
      label: t('tabs.testimoni'),
      count: testimoniList.length,
    },
    {
      id: 'prospects',
      label: t('tabs.prospects'),
      count: prospectList.length,
    },
    { id: 'origins', label: t('tabs.origins') },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-foreground">{t('title')}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{t('subtitle')}</p>
      </div>

      {/* Tab navigasi (?tab=) */}
      <div
        role="tablist"
        className="flex flex-wrap items-center gap-1 rounded-lg bg-muted p-1 w-fit"
      >
        {tabMeta.map((tab) => {
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => goTab(tab.id)}
              className={cn(
                'inline-flex cursor-pointer items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors',
                isActive
                  ? 'bg-background text-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              <span>{tab.label}</span>
              {typeof tab.count === 'number' && !loading && (
                <span
                  className={cn(
                    'rounded-full px-1.5 py-0.5 text-[11px] tabular-nums',
                    isActive
                      ? 'bg-primary/10 text-primary'
                      : 'bg-background/60 text-muted-foreground'
                  )}
                >
                  {tab.count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {loading ? (
        <div className="flex flex-col items-center justify-center gap-2 rounded-lg border border-border py-16">
          <Loader2 className="size-6 animate-spin text-primary" />
          <p className="text-sm text-muted-foreground">{t('loading')}</p>
        </div>
      ) : (
        <>
          {activeTab === 'today' && renderTodayTab()}
          {activeTab === 'unpaid' &&
            renderFullTaskTab(unpaidList, 'unpaid', t('empty.unpaid'))}
          {activeTab === 'followup' &&
            renderFullTaskTab(followupList, 'followup', t('empty.followup'))}
          {activeTab === 'testimoni' &&
            renderFullTaskTab(testimoniList, 'testimoni', t('empty.testimoni'))}
          {activeTab === 'prospects' &&
            renderFullTaskTab(prospectList, 'prospects', t('empty.prospects'))}
          {activeTab === 'origins' && renderOriginsTab()}
        </>
      )}

      <ContactDetailView
        open={detailOpen}
        onOpenChange={setDetailOpen}
        contactId={detailContactId}
        onUpdated={() => {
          void loadAll({ silent: true });
        }}
      />
    </div>
  );
}
