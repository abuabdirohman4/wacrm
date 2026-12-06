import type { SupabaseClient } from '@supabase/supabase-js';

import { supabaseAdmin } from '@/lib/flows/admin-client';
import { SendMessageError } from './send-message';

// Daftar kode galat resmi yang boleh dilaporkan host WhatsApp Web.
export const WAWEB_ERROR_CODES = [
  'chat_tidak_ketemu',
  'lid_tidak_cocok',
  'tab_tidak_siap',
  'bukan_nomor_bisnis',
] as const;

// Simpan pesan teks keluar ke tabel messages dan masukkan ke antrean waweb_outbox.
export async function queueWebMessage(
  db: SupabaseClient,
  accountId: string,
  args: {
    conversationId: string;
    contact: { id: string; phone?: string | null; wa_lid?: string | null };
    messageType: string;
    contentText?: string | null;
    senderId?: string | null;
  }
): Promise<{ messageId: string }> {
  const { conversationId, contact, messageType, contentText, senderId } = args;

  if (messageType !== 'text') {
    throw new SendMessageError(
      'waweb_text_only',
      'WhatsApp Web only supports text messages',
      400
    );
  }

  if (typeof contentText !== 'string' || !contentText.trim()) {
    throw new SendMessageError(
      'bad_request',
      'content_text is required for text messages',
      400
    );
  }

  if (contentText.length > 4096) {
    throw new SendMessageError(
      'bad_request',
      'content_text must be at most 4096 characters',
      400
    );
  }

  const hasWaLid = Boolean(contact?.wa_lid?.trim());
  const hasPhone = Boolean(contact?.phone?.trim());
  if (!hasWaLid && !hasPhone) {
    throw new SendMessageError(
      'bad_request',
      'Contact has no phone number or WhatsApp Web id',
      400
    );
  }

  const { data: msgRow, error: msgError } = await db
    .from('messages')
    .insert({
      conversation_id: conversationId,
      sender_type: 'agent',
      sender_id: senderId ?? null,
      content_type: 'text',
      content_text: contentText,
      message_id: null,
      status: 'sending',
    })
    .select('id')
    .single();

  if (msgError || !msgRow) {
    throw new SendMessageError(
      'db_error',
      msgError?.message || 'Failed to save message',
      500
    );
  }

  const admin = supabaseAdmin();
  const { error: outboxError } = await admin.from('waweb_outbox').insert({
    account_id: accountId,
    message_id: msgRow.id,
  });

  if (outboxError) {
    // Hapus baris messages yatim secara best-effort bila gagal masuk antrean.
    try {
      await admin.from('messages').delete().eq('id', msgRow.id);
    } catch {
      // Abaikan kegagalan hapus best-effort.
    }
    throw new SendMessageError('db_error', 'Failed to queue message', 500);
  }

  const now = new Date().toISOString();
  await db
    .from('conversations')
    .update({
      last_message_text: contentText,
      last_message_at: now,
      updated_at: now,
    })
    .eq('id', conversationId);

  return { messageId: msgRow.id };
}
