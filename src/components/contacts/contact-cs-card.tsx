'use client';

import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { ListChecks, Loader2, Play, StopCircle, Trash2 } from 'lucide-react';

import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/hooks/use-auth';
import { useCan } from '@/hooks/use-can';
import type { Contact, TestimoniStatus } from '@/types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { formatRupiah, MAX_FOLLOWUPS, TESTIMONI_STATUSES } from '@/lib/cs/tasks';

interface ContactCsCardProps {
  contact: Contact;
  onUpdated?: () => void;
}

function formatOrderDate(iso: string, locale: string): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return '';
  return new Date(ms).toLocaleDateString(locale, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Jakarta',
  });
}

export function ContactCsCard({ contact, onUpdated }: ContactCsCardProps) {
  const t = useTranslations('CsTasks');
  const locale = useLocale();
  const supabase = createClient();
  const { accountId } = useAuth();
  const canEdit = useCan('send-messages');

  const [savingFollowup, setSavingFollowup] = useState(false);
  const [savingTestimoni, setSavingTestimoni] = useState(false);
  const [savingStop, setSavingStop] = useState(false);
  const [followupDraft, setFollowupDraft] = useState<{
    contactId: string;
    base: string;
    value: string;
  } | null>(null);
  const [testimoniDraft, setTestimoniDraft] = useState<{
    contactId: string;
    base: TestimoniStatus | '';
    value: TestimoniStatus | '';
  } | null>(null);

  const propFollowup = contact.followup_at
    ? contact.followup_at.slice(0, 10)
    : '';
  const propTestimoni: TestimoniStatus | '' = contact.testimoni_status ?? '';

  const followupValue =
    followupDraft &&
    followupDraft.contactId === contact.id &&
    followupDraft.base === propFollowup
      ? followupDraft.value
      : propFollowup;

  const testimoniValue =
    testimoniDraft &&
    testimoniDraft.contactId === contact.id &&
    testimoniDraft.base === propTestimoni
      ? testimoniDraft.value
      : propTestimoni;

  const effectiveAccountId = accountId ?? contact.account_id;

  async function saveFollowup(nextDate: string | null) {
    if (!effectiveAccountId) return;
    setFollowupDraft({
      contactId: contact.id,
      base: propFollowup,
      value: nextDate ?? '',
    });
    setSavingFollowup(true);
    try {
      const { error } = await supabase
        .from('contacts')
        .update({
          followup_at: nextDate,
          updated_at: new Date().toISOString(),
        })
        .eq('id', contact.id)
        .eq('account_id', effectiveAccountId);

      if (error) throw error;
      toast.success(
        nextDate ? t('toast.followupSaved') : t('toast.followupCleared')
      );
      onUpdated?.();
    } catch {
      setFollowupDraft(null);
      toast.error(t('toast.saveFailed'));
    } finally {
      setSavingFollowup(false);
    }
  }

  async function saveStopped(stop: boolean) {
    if (!effectiveAccountId) return;
    setSavingStop(true);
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
        .eq('account_id', effectiveAccountId);

      if (error) throw error;
      toast.success(stop ? t('toast.followupStopped') : t('toast.followupResumed'));
      onUpdated?.();
    } catch {
      toast.error(t('toast.saveFailed'));
    } finally {
      setSavingStop(false);
    }
  }

  async function saveTestimoni(nextStatus: TestimoniStatus | null) {
    if (!effectiveAccountId) return;
    setTestimoniDraft({
      contactId: contact.id,
      base: propTestimoni,
      value: nextStatus ?? '',
    });
    setSavingTestimoni(true);
    try {
      const nowIso = new Date().toISOString();
      const { error } = await supabase
        .from('contacts')
        .update({
          testimoni_status: nextStatus,
          testimoni_at: nextStatus ? nowIso : null,
          updated_at: nowIso,
        })
        .eq('id', contact.id)
        .eq('account_id', effectiveAccountId);

      if (error) throw error;
      toast.success(t('toast.testimoniSaved'));
      onUpdated?.();
    } catch {
      setTestimoniDraft(null);
      toast.error(t('toast.saveFailed'));
    } finally {
      setSavingTestimoni(false);
    }
  }

  const orderDateText = contact.order_at
    ? formatOrderDate(contact.order_at, locale)
    : '';
  const hasOrderTotal =
    contact.order_total !== null && contact.order_total !== undefined;
  const orderTotalText = hasOrderTotal ? formatRupiah(contact.order_total) : '';
  const orderParts = [orderDateText, orderTotalText].filter(Boolean);

  const utmParts = [
    contact.utm_source?.trim(),
    contact.utm_campaign?.trim(),
    contact.utm_content?.trim(),
  ].filter((part): part is string => Boolean(part));

  return (
    <div className="space-y-3 rounded-lg border border-border bg-muted/30 p-3">
      <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
        <ListChecks className="size-3.5" />
        <span>{t('card.title')}</span>
      </div>

      {orderParts.length > 0 && (
        <div className="space-y-1">
          <Label className="text-xs text-muted-foreground">
            {t('card.orderInfo')}
          </Label>
          <p className="text-sm font-medium text-foreground">
            {orderParts.join(' · ')}
          </p>
        </div>
      )}

      <div className="space-y-1.5">
        <Label className="text-xs text-muted-foreground">
          {t('card.followupLabel')}
        </Label>
        <div className="flex items-center gap-2">
          <Input
            type="date"
            value={followupValue}
            disabled={!canEdit || savingFollowup}
            onChange={(e) => void saveFollowup(e.target.value || null)}
            className="h-8 flex-1 border-border bg-muted text-sm text-foreground"
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!canEdit || !followupValue || savingFollowup}
            onClick={() => void saveFollowup(null)}
          >
            {savingFollowup ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <Trash2 className="size-3.5" />
            )}
            {t('card.clearFollowup')}
          </Button>
        </div>
      </div>

      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          {t('card.followupCount')}:{' '}
          <span className="font-medium tabular-nums text-foreground">
            {contact.followup_count ?? 0}/{MAX_FOLLOWUPS}
          </span>
          {contact.followup_stopped_at && (
            <span className="ml-1.5 rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium">
              {t('stoppedChip')}
            </span>
          )}
        </p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!canEdit || savingStop}
          onClick={() => void saveStopped(!contact.followup_stopped_at)}
        >
          {savingStop ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : contact.followup_stopped_at ? (
            <Play className="size-3.5" />
          ) : (
            <StopCircle className="size-3.5" />
          )}
          {contact.followup_stopped_at
            ? t('actions.resume')
            : t('actions.stop')}
        </Button>
      </div>

      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <Label className="text-xs text-muted-foreground">
            {t('card.testimoniLabel')}
          </Label>
          {savingTestimoni && (
            <Loader2 className="size-3.5 animate-spin text-muted-foreground" />
          )}
        </div>
        <select
          value={testimoniValue}
          disabled={!canEdit || savingTestimoni}
          onChange={(e) =>
            void saveTestimoni(
              (e.target.value || null) as TestimoniStatus | null
            )
          }
          className="h-8 w-full rounded-lg border border-border bg-muted px-2.5 text-sm text-foreground outline-none focus:border-primary focus:ring-1 focus:ring-primary disabled:cursor-not-allowed disabled:opacity-60"
        >
          <option value="">{t('testimoniStatus.empty')}</option>
          {TESTIMONI_STATUSES.map((status) => (
            <option key={status} value={status}>
              {t(`testimoniStatus.${status}`)}
            </option>
          ))}
        </select>
      </div>

      {utmParts.length > 0 && (
        <div className="space-y-1">
          <Label className="text-xs text-muted-foreground">
            {t('card.adOriginLabel')}
          </Label>
          <p className="break-words text-xs text-foreground">
            {utmParts.join(' · ')}
          </p>
        </div>
      )}
    </div>
  );
}
