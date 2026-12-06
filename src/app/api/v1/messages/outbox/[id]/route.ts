import { requireApiKey } from '@/lib/auth/api-context';
import { ok, fail, toApiErrorResponse } from '@/lib/api/v1/respond';
import { WAWEB_ERROR_CODES } from '@/lib/whatsapp/waweb-outbox';

// Laporkan hasil pengiriman item antrean keluar WhatsApp Web ('sent' atau 'failed').
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireApiKey(request, 'messages:ingest');
    const { id } = await params;

    const body = (await request.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return fail('bad_request', 'Request body must be a JSON object', 400);
    }

    const status = body.status;
    if (status !== 'sent' && status !== 'failed') {
      return fail('bad_request', "'status' must be 'sent' or 'failed'", 400);
    }

    let externalId = '';
    let errorCode: (typeof WAWEB_ERROR_CODES)[number] | '' = '';

    if (status === 'sent') {
      if (typeof body.external_id !== 'string') {
        return fail(
          'bad_request',
          "'external_id' is required when status is 'sent'",
          400
        );
      }
      externalId = body.external_id.trim();
      if (!externalId || externalId.length > 200) {
        return fail(
          'bad_request',
          "'external_id' must be 1..200 characters",
          400
        );
      }
    } else {
      if (
        typeof body.error !== 'string' ||
        !(WAWEB_ERROR_CODES as readonly string[]).includes(body.error)
      ) {
        return fail(
          'bad_request',
          `'error' must be one of: ${WAWEB_ERROR_CODES.join(', ')}`,
          400
        );
      }
      errorCode = body.error as (typeof WAWEB_ERROR_CODES)[number];
    }

    const { data: row, error: fetchErr } = await ctx.supabase
      .from('waweb_outbox')
      .select('id, message_id, status, external_id')
      .eq('id', id)
      .eq('account_id', ctx.accountId)
      .maybeSingle();

    if (fetchErr) {
      return fail('db_error', 'Failed to load outbox item', 500);
    }
    if (!row) {
      return fail('not_found', 'Outbox item not found', 404);
    }

    if (
      status === 'sent' &&
      row.status === 'sent' &&
      row.external_id === externalId
    ) {
      return ok({ id, status: 'sent', duplicate: true }, 200);
    }

    if (row.status !== 'sending') {
      return fail('conflict', 'Outbox item is not in sending state', 409);
    }

    const now = new Date().toISOString();

    if (status === 'sent') {
      const { data: msgRow, error: msgFetchErr } = await ctx.supabase
        .from('messages')
        .select('conversation_id')
        .eq('id', row.message_id)
        .maybeSingle();

      if (msgFetchErr || !msgRow) {
        return fail('db_error', 'Failed to load message', 500);
      }

      const wawebMessageId = `waweb:${externalId}`;

      // Hapus duplikat yang mungkin lebih dulu tercatat oleh ingest WA Web.
      const { error: delErr } = await ctx.supabase
        .from('messages')
        .delete()
        .eq('conversation_id', msgRow.conversation_id)
        .eq('message_id', wawebMessageId)
        .neq('id', row.message_id);

      if (delErr) {
        return fail('db_error', 'Failed to clean duplicate message', 500);
      }

      const { error: msgUpdateErr } = await ctx.supabase
        .from('messages')
        .update({ status: 'sent', message_id: wawebMessageId })
        .eq('id', row.message_id);

      if (msgUpdateErr) {
        return fail('db_error', 'Failed to update message status', 500);
      }

      const { error: outboxUpdateErr } = await ctx.supabase
        .from('waweb_outbox')
        .update({
          status: 'sent',
          external_id: externalId,
          lease_until: null,
          updated_at: now,
        })
        .eq('id', id);

      if (outboxUpdateErr) {
        return fail('db_error', 'Failed to update outbox item', 500);
      }
    } else {
      const { error: msgUpdateErr } = await ctx.supabase
        .from('messages')
        .update({ status: 'failed', error_title: errorCode })
        .eq('id', row.message_id);

      if (msgUpdateErr) {
        return fail('db_error', 'Failed to update message status', 500);
      }

      const { error: outboxUpdateErr } = await ctx.supabase
        .from('waweb_outbox')
        .update({
          status: 'failed',
          error_code: errorCode,
          lease_until: null,
          updated_at: now,
        })
        .eq('id', id);

      if (outboxUpdateErr) {
        return fail('db_error', 'Failed to update outbox item', 500);
      }
    }

    return ok({ id, status, duplicate: false }, 200);
  } catch (err) {
    return toApiErrorResponse(err);
  }
}
