import { requireApiKey } from '@/lib/auth/api-context';
import { ok, fail, toApiErrorResponse } from '@/lib/api/v1/respond';

// Klaim item antrean keluar WhatsApp Web dengan sewa 5 menit untuk akun terkait.
export async function GET(request: Request) {
  try {
    const ctx = await requireApiKey(request, 'messages:ingest');

    const rawLimit = new URL(request.url).searchParams.get('limit');
    let limit = 1;
    if (rawLimit !== null) {
      if (!/^\d+$/.test(rawLimit)) {
        return fail(
          'bad_request',
          "'limit' must be an integer between 1 and 5",
          400
        );
      }
      limit = Number(rawLimit);
      if (limit < 1 || limit > 5) {
        return fail(
          'bad_request',
          "'limit' must be an integer between 1 and 5",
          400
        );
      }
    }

    const { data, error } = await ctx.supabase.rpc('claim_waweb_outbox', {
      p_account_id: ctx.accountId,
      p_limit: limit,
    });

    if (error) {
      return fail('db_error', 'Failed to claim outbox', 500);
    }

    return ok({ items: data ?? [] }, 200);
  } catch (err) {
    return toApiErrorResponse(err);
  }
}
