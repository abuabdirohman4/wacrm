// ============================================================
// Resolve (or create) the conversation for a phone number.
//
// The dashboard composer always has a `conversation_id` in hand. The
// public API doesn't — an external automation knows a *phone number*,
// not an internal UUID. This helper bridges that: given an E.164
// phone, it finds-or-creates the contact and its conversation so the
// shared `sendMessageToConversation` core can run unchanged.
//
// It deliberately reuses the exact find-or-create logic the inbound
// webhook uses (the `findExistingContact` dedupe helper, the
// one-conversation-per-(account, contact) convention, the
// account_id-tenancy / user_id-audit split) so a contact created via
// the API is indistinguishable from one created by an inbound message.
//
// Audit user: created rows need a NOT NULL `user_id`. As with the
// webhook (where there's no logged-in human either), we attribute
// them to the WhatsApp config owner — a stable account-level default.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';

import { findExistingContact, isUniqueViolation } from '@/lib/contacts/dedupe';
import { parseInternationalPhone } from '@/lib/whatsapp/phone-utils';
import { SendMessageError } from '@/lib/whatsapp/send-message';
import { resolveAuditUserId, ContactError } from '@/lib/api/v1/contacts';

export interface ResolvedConversation {
  conversationId: string;
  contactId: string;
  /** True if this call created the contact (vs matched an existing one). */
  contactCreated: boolean;
  conversationCreated: boolean;
}

/**
 * Find or create the contact + conversation for `phone` within
 * `accountId`. Throws `SendMessageError` (shared with the send core,
 * so the route maps one error family) on a bad phone, a missing
 * WhatsApp config, or a DB failure.
 */
export async function resolveConversationByPhone(
  db: SupabaseClient,
  accountId: string,
  phone: string,
  name?: string | null,
  opts?: { requireWhatsAppConfig?: boolean }
): Promise<ResolvedConversation> {
  // Raw integrator input: the leading `+` is required so the country
  // code is explicit — "4155551212" would otherwise be delivered to
  // Switzerland, not the US (issue #586).
  const sanitized = parseInternationalPhone(phone);
  if (!sanitized) {
    throw new SendMessageError(
      'bad_request',
      "'to' must be an international phone number with a leading + and country code (e.g. +14155550123)",
      400
    );
  }

  if (opts?.requireWhatsAppConfig !== false) {
    // Fail fast (and create nothing) when the account has no WhatsApp
    // connected — the same error the send would raise anyway.
    const { data: config } = await db
      .from('whatsapp_config')
      .select('id')
      .eq('account_id', accountId)
      .maybeSingle();
    if (!config) {
      throw new SendMessageError(
        'whatsapp_not_configured',
        'WhatsApp not configured. Please set up your WhatsApp integration first.',
        400
      );
    }
  }

  // Audit user for created rows = the single account-wide default used
  // by every public-API write (see resolveAuditUserId), so a contact
  // created here is attributed identically to one created via
  // POST /api/v1/contacts. resolveAuditUserId throws ContactError only
  // if the owner can't be resolved — remap it to the send error family
  // the callers already handle.
  let ownerUserId: string;
  try {
    ownerUserId = await resolveAuditUserId(db, accountId);
  } catch (err) {
    if (err instanceof ContactError) {
      throw new SendMessageError('db_error', err.message, err.status);
    }
    throw err;
  }

  // ---- contact -------------------------------------------------
  let contactId: string;
  let contactCreated = false;

  const existing = await findExistingContact(db, accountId, sanitized);
  if (existing) {
    contactId = existing.id;
  } else {
    const { data: created, error: createErr } = await db
      .from('contacts')
      .insert({
        account_id: accountId,
        user_id: ownerUserId,
        phone: sanitized,
        name: name || sanitized,
      })
      .select('id')
      .single();

    if (createErr || !created) {
      // Lost a race against a concurrent inbound/API create — the
      // unique index (migration 022) rejected the duplicate. Re-resolve.
      if (isUniqueViolation(createErr)) {
        const raced = await findExistingContact(db, accountId, sanitized);
        if (raced) {
          contactId = raced.id;
        } else {
          throw new SendMessageError(
            'db_error',
            'Failed to create contact',
            500
          );
        }
      } else {
        console.error(
          '[resolve-conversation] contact create error:',
          createErr
        );
        throw new SendMessageError('db_error', 'Failed to create contact', 500);
      }
    } else {
      contactId = created.id;
      contactCreated = true;
    }
  }

  // ---- conversation -------------------------------------------
  // One conversation per (account, contact) — same convention as the
  // webhook. Order oldest-first and take one row rather than
  // `.maybeSingle()`, which errors on ≥2 rows: if duplicates predate the
  // unique index (migration 036), we resolve to the canonical survivor
  // instead of falling through and creating yet another (issue #363).
  const conversation = await findOrCreateConversationRow(
    db,
    accountId,
    contactId,
    ownerUserId
  );

  return {
    conversationId: conversation.id,
    contactId,
    contactCreated,
    conversationCreated: conversation.created,
  };
}

/**
 * Resolve or create the contact + conversation by WhatsApp Web LID
 * (`wa_lid`, e.g. `123456789012345@lid`), falling back to `phone`
 * backfill when unknown by LID or creating a phone-less contact when
 * no phone is available yet.
 */
export async function resolveConversationByWaLid(
  db: SupabaseClient,
  accountId: string,
  waLid: string,
  phone?: string | null,
  name?: string | null
): Promise<ResolvedConversation> {
  const { data: byLid, error: lidErr } = await db
    .from('contacts')
    .select('id')
    .eq('account_id', accountId)
    .eq('wa_lid', waLid)
    .limit(1);

  if (lidErr) {
    console.error('[resolve-conversation] wa_lid lookup error:', lidErr);
    throw new SendMessageError('db_error', 'Failed to resolve contact', 500);
  }

  if (!byLid || byLid.length === 0) {
    if (phone && phone.trim()) {
      const resolved = await resolveConversationByPhone(
        db,
        accountId,
        phone,
        name,
        { requireWhatsAppConfig: false }
      );
      const { error: updateErr } = await db
        .from('contacts')
        .update({ wa_lid: waLid })
        .eq('id', resolved.contactId)
        .is('wa_lid', null);
      if (updateErr && !isUniqueViolation(updateErr)) {
        console.error(
          '[resolve-conversation] contact wa_lid update error:',
          updateErr
        );
        throw new SendMessageError('db_error', 'Failed to update contact', 500);
      }
      return resolved;
    }
  }

  let ownerUserId: string;
  try {
    ownerUserId = await resolveAuditUserId(db, accountId);
  } catch (err) {
    if (err instanceof ContactError) {
      throw new SendMessageError('db_error', err.message, err.status);
    }
    throw err;
  }

  let contactId: string;
  let contactCreated = false;

  if (byLid && byLid.length > 0) {
    contactId = byLid[0].id;
  } else {
    const { data: created, error: createErr } = await db
      .from('contacts')
      .insert({
        account_id: accountId,
        user_id: ownerUserId,
        phone: '',
        name: name || 'WhatsApp ' + waLid.slice(-4),
        wa_lid: waLid,
      })
      .select('id')
      .single();

    if (createErr || !created) {
      if (isUniqueViolation(createErr)) {
        const { data: raced, error: raceErr } = await db
          .from('contacts')
          .select('id')
          .eq('account_id', accountId)
          .eq('wa_lid', waLid)
          .limit(1);
        if (raceErr) {
          console.error(
            '[resolve-conversation] wa_lid race lookup error:',
            raceErr
          );
          throw new SendMessageError(
            'db_error',
            'Failed to create contact',
            500
          );
        }
        if (raced && raced.length > 0) {
          contactId = raced[0].id;
        } else {
          throw new SendMessageError(
            'db_error',
            'Failed to create contact',
            500
          );
        }
      } else {
        console.error(
          '[resolve-conversation] contact create error:',
          createErr
        );
        throw new SendMessageError('db_error', 'Failed to create contact', 500);
      }
    } else {
      contactId = created.id;
      contactCreated = true;
    }
  }

  const conversation = await findOrCreateConversationRow(
    db,
    accountId,
    contactId,
    ownerUserId
  );

  return {
    conversationId: conversation.id,
    contactId,
    contactCreated,
    conversationCreated: conversation.created,
  };
}

/**
 * Find (oldest-first) or create the single conversation for
 * `(accountId, contactId)`. Handles the unique-index race the same way
 * the inbound webhook does: on a 23505 from a concurrent create,
 * re-resolve the winning row rather than failing the send.
 */
export async function findOrCreateConversationRow(
  db: SupabaseClient,
  accountId: string,
  contactId: string,
  ownerUserId: string
): Promise<{ id: string; created: boolean }> {
  const { data: existing, error: findErr } = await db
    .from('conversations')
    .select('id')
    .eq('account_id', accountId)
    .eq('contact_id', contactId)
    .order('created_at', { ascending: true })
    .limit(1);

  if (findErr) {
    console.error('[resolve-conversation] conversation lookup error:', findErr);
    throw new SendMessageError('db_error', 'Failed to resolve conversation', 500);
  }

  if (existing && existing.length > 0) {
    return { id: existing[0].id, created: false };
  }

  const { data: newConv, error: convErr } = await db
    .from('conversations')
    .insert({
      account_id: accountId,
      user_id: ownerUserId,
      contact_id: contactId,
    })
    .select('id')
    .single();

  if (convErr || !newConv) {
    if (isUniqueViolation(convErr)) {
      const { data: raced } = await db
        .from('conversations')
        .select('id')
        .eq('account_id', accountId)
        .eq('contact_id', contactId)
        .order('created_at', { ascending: true })
        .limit(1);
      if (raced && raced.length > 0) {
        return { id: raced[0].id, created: false };
      }
    }
    console.error('[resolve-conversation] conversation create error:', convErr);
    throw new SendMessageError('db_error', 'Failed to create conversation', 500);
  }

  return { id: newConv.id, created: true };
}
