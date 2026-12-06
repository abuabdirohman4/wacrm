import type { SupabaseClient } from '@supabase/supabase-js';
import type { Notification } from '@/types';

export interface NotificationList {
  rows: Notification[];
  actorNames: Record<string, string>;
  contactNames: Record<string, string>;
}

/** Latest notifications plus the actor/contact names their copy needs. */
export async function fetchNotifications(
  supabase: SupabaseClient,
  accountId: string,
  limit: number
): Promise<NotificationList> {
  const { data, error } = await supabase
    .from('notifications')
    .select('*')
    .eq('account_id', accountId)
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) throw error;
  const rows = (data ?? []) as Notification[];
  const actorIds = [...new Set(rows.flatMap((row) => (row.actor_user_id ? [row.actor_user_id] : [])))];
  const contactIds = [...new Set(rows.flatMap((row) => (row.contact_id ? [row.contact_id] : [])))];
  // The database stores English notification copy. Resolve the structured
  // references so the UI can translate it while preserving people's names.
  const [actors, contacts] = await Promise.all([
    actorIds.length
      ? supabase.from('profiles').select('user_id, full_name').eq('account_id', accountId).in('user_id', actorIds)
      : Promise.resolve({ data: [] as { user_id: string; full_name: string | null }[] }),
    contactIds.length
      ? supabase.from('contacts').select('id, name, phone').eq('account_id', accountId).in('id', contactIds)
      : Promise.resolve({ data: [] as { id: string; name: string | null; phone: string | null }[] }),
  ]);
  return {
    rows,
    actorNames: Object.fromEntries((actors.data ?? []).map((row) => [row.user_id, row.full_name?.trim() || ''])),
    contactNames: Object.fromEntries((contacts.data ?? []).map((row) => [row.id, row.name?.trim() || row.phone || ''])),
  };
}
