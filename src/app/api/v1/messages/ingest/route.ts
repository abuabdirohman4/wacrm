// ============================================================
// POST /api/v1/messages/ingest — record an external message without sending.
//
// Lets an external channel bridge (e.g. WhatsApp Web) log inbound and
// outbound messages into the CRM inbox without invoking Meta's send API,
// flows, automations, or AI replies.
//
// Auth: API key with the `messages:ingest` scope. Account context (and
// the service-role client) come from `requireApiKey`.
//
// Body (`application/json` or `multipart/form-data`):
//   {
//     "phone": "+6281234567890",            // optional if wa_lid is provided, E.164
//     "wa_lid": "123456789012345@lid",      // optional WhatsApp LID (phone or wa_lid required)
//     "name": "Jane Doe",                   // optional, names a newly-created contact
//     "direction": "in" | "out",            // required
//     "text": "Hello!",                     // required for JSON (optional caption with file), <=4096 chars
//     "external_id": "abc123",              // required, <=200 chars, idempotency key
//     "sent_at": "2026-01-01T00:00:00.000Z" // optional ISO timestamp (default: now)
//   }
//
// Multipart (`multipart/form-data`) accepts the same string fields plus:
//   - "media_type": "image" | "video" | "audio" | "document" | "sticker" (required with file)
//   - "file": File (required in multipart, <=16 MB, allowed chat-media MIME types)
//
// Response (201 new / 200 duplicate):
//   { "data": { "message_id", "conversation_id", "contact_id",
//               "contact_created", "duplicate" } }
// ============================================================

import { after } from 'next/server';

import { requireApiKey } from '@/lib/auth/api-context';
import { ok, fail, toApiErrorResponse } from '@/lib/api/v1/respond';
import { buildMediaPath, MEDIA_MAX_BYTES } from '@/lib/storage/upload-media';
import {
  MIRROR_BUCKET,
  mirrorFileName,
  normalizeMimeType,
} from '@/lib/whatsapp/mirror-inbound-media';
import {
  resolveConversationByPhone,
  resolveConversationByWaLid,
} from '@/lib/whatsapp/resolve-conversation';
import { SendMessageError } from '@/lib/whatsapp/send-message';
import { dispatchWebhookEvent } from '@/lib/webhooks/deliver';

const WAWEB_MEDIA_MIME = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'video/mp4',
  'video/3gpp',
  'audio/ogg',
  'audio/mpeg',
  'audio/aac',
  'audio/mp4',
  'audio/amr',
  'application/pdf',
  'text/plain',
  'application/msword',
  'application/vnd.ms-excel',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
]);

type WaWebMediaType = 'image' | 'video' | 'audio' | 'document' | 'sticker';

const WAWEB_MEDIA_LABELS: Record<WaWebMediaType, string> = {
  image: '[foto]',
  video: '[video]',
  sticker: '[stiker]',
  audio: '[pesan suara]',
  document: '[dokumen]',
};

export async function POST(request: Request) {
  try {
    const ctx = await requireApiKey(request, 'messages:ingest');

    const contentTypeHeader = request.headers.get('content-type') ?? '';
    const isMultipart = contentTypeHeader
      .toLowerCase()
      .startsWith('multipart/form-data');

    let body: Record<string, unknown>;
    let file: File | null = null;
    let mediaType: WaWebMediaType | null = null;
    let mime: string | null = null;

    if (isMultipart) {
      const formData = await request.formData().catch(() => null);
      if (!formData) {
        return fail('bad_request', 'Invalid multipart form data', 400);
      }

      body = {};
      for (const [key, value] of formData.entries()) {
        if (key !== 'file') {
          body[key] = value;
        }
      }

      const rawFile = formData.get('file');
      if (!(rawFile instanceof File)) {
        return fail('bad_request', "'file' is required", 400);
      }

      const rawMediaType =
        typeof body.media_type === 'string' ? body.media_type.trim() : '';
      if (
        rawMediaType !== 'image' &&
        rawMediaType !== 'video' &&
        rawMediaType !== 'audio' &&
        rawMediaType !== 'document' &&
        rawMediaType !== 'sticker'
      ) {
        return fail(
          'bad_request',
          "'media_type' must be one of image, video, audio, document, sticker",
          400
        );
      }

      if (rawFile.size > MEDIA_MAX_BYTES) {
        return fail('payload_too_large', "'file' must be at most 16 MB", 413);
      }

      const normalizedMime = normalizeMimeType(rawFile.type);
      if (!normalizedMime || !WAWEB_MEDIA_MIME.has(normalizedMime)) {
        return fail(
          'unsupported_media_type',
          'Unsupported file MIME type',
          415
        );
      }

      file = rawFile;
      mediaType = rawMediaType;
      mime = normalizedMime;
    } else {
      const parsed = (await request.json().catch(() => null)) as Record<
        string,
        unknown
      > | null;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return fail('bad_request', 'Request body must be a JSON object', 400);
      }
      body = parsed;
    }

    if (
      body.phone !== undefined &&
      body.phone !== null &&
      typeof body.phone !== 'string'
    ) {
      return fail('bad_request', "'phone' must be a string", 400);
    }
    const phone = typeof body.phone === 'string' ? body.phone.trim() : '';

    if (
      body.wa_lid !== undefined &&
      body.wa_lid !== null &&
      typeof body.wa_lid !== 'string'
    ) {
      return fail('bad_request', "'wa_lid' must be a string", 400);
    }
    const waLid = typeof body.wa_lid === 'string' ? body.wa_lid.trim() : '';
    if (waLid) {
      if (waLid.length > 40 || !/^[0-9A-Za-z@._:-]+$/.test(waLid)) {
        return fail(
          'bad_request',
          "'wa_lid' must be at most 40 characters and contain only [0-9A-Za-z@._:-]",
          400
        );
      }
    }

    if (!phone && !waLid) {
      return fail('bad_request', "'phone' or 'wa_lid' is required", 400);
    }

    if (
      body.name !== undefined &&
      body.name !== null &&
      typeof body.name !== 'string'
    ) {
      return fail('bad_request', "'name' must be a string", 400);
    }
    const name = typeof body.name === 'string' ? body.name : undefined;

    const direction = body.direction;
    if (direction !== 'in' && direction !== 'out') {
      return fail('bad_request', "'direction' must be 'in' or 'out'", 400);
    }

    if (!file) {
      if (typeof body.text !== 'string') {
        return fail('bad_request', "'text' is required", 400);
      }
    } else if (
      body.text !== undefined &&
      body.text !== null &&
      typeof body.text !== 'string'
    ) {
      return fail('bad_request', "'text' must be a string", 400);
    }
    const text = typeof body.text === 'string' ? body.text.trim() : '';
    if (!file && !text) {
      return fail('bad_request', "'text' must not be empty", 400);
    }
    if (text.length > 4096) {
      return fail(
        'bad_request',
        "'text' must be at most 4096 characters",
        400
      );
    }

    const externalId =
      typeof body.external_id === 'string' ? body.external_id.trim() : '';
    if (!externalId) {
      return fail('bad_request', "'external_id' is required", 400);
    }
    if (externalId.length > 200) {
      return fail(
        'bad_request',
        "'external_id' must be at most 200 characters",
        400
      );
    }

    let sentAt: string;
    if (
      body.sent_at === undefined ||
      body.sent_at === null ||
      (typeof body.sent_at === 'string' && body.sent_at.trim() === '')
    ) {
      sentAt = new Date().toISOString();
    } else if (
      typeof body.sent_at !== 'string' ||
      Number.isNaN(Date.parse(body.sent_at))
    ) {
      return fail(
        'bad_request',
        "'sent_at' must be a valid ISO 8601 timestamp",
        400
      );
    } else {
      sentAt = new Date(body.sent_at).toISOString();
    }

    const resolved = waLid
      ? await resolveConversationByWaLid(
          ctx.supabase,
          ctx.accountId,
          waLid,
          phone || null,
          name ?? null
        )
      : await resolveConversationByPhone(
          ctx.supabase,
          ctx.accountId,
          phone,
          name ?? null,
          { requireWhatsAppConfig: false }
        );

    const {
      conversationId: conversation_id,
      contactId: contact_id,
      contactCreated: contact_created,
    } = resolved;

    let media_url: string | undefined;
    if (file && mediaType && mime) {
      const safeId = externalId.replace(/[^A-Za-z0-9_-]+/g, '_').slice(0, 60);
      const path = buildMediaPath(
        ctx.accountId,
        mirrorFileName({
          mediaId: safeId,
          mimeType: mime,
          fileName: file.name || null,
        }),
        null,
        'waweb'
      );
      const { error: uploadError } = await ctx.supabase.storage
        .from(MIRROR_BUCKET)
        .upload(path, new Uint8Array(await file.arrayBuffer()), {
          contentType: mime,
          cacheControl: '31536000',
          upsert: true,
        });
      if (uploadError) {
        return fail('storage_error', 'Failed to store media', 502);
      }
      media_url = ctx.supabase.storage
        .from(MIRROR_BUCKET)
        .getPublicUrl(path).data.publicUrl;
    }

    const contentType = mediaType
      ? mediaType === 'sticker'
        ? 'image'
        : mediaType
      : 'text';
    const contentText = mediaType
      ? text || (mediaType === 'document' ? file?.name || null : null)
      : text;

    const { data: rows, error } = await ctx.supabase
      .from('messages')
      .upsert(
        {
          conversation_id,
          sender_type: direction === 'in' ? 'customer' : 'agent',
          content_type: contentType,
          content_text: contentText,
          ...(media_url !== undefined ? { media_url } : {}),
          message_id: `waweb:${externalId}`,
          status: direction === 'in' ? 'delivered' : 'sent',
          created_at: sentAt,
        },
        { onConflict: 'conversation_id,message_id', ignoreDuplicates: true }
      )
      .select('id');

    if (error) {
      return fail('db_error', 'Failed to record message', 500);
    }

    if (!rows || rows.length === 0) {
      return ok(
        {
          message_id: null,
          conversation_id,
          contact_id,
          contact_created,
          duplicate: true,
        },
        200
      );
    }

    const lastMessageText =
      text || (mediaType ? WAWEB_MEDIA_LABELS[mediaType] : '');

    if (direction === 'in') {
      await ctx.supabase.rpc('bump_conversation_on_inbound', {
        p_conversation_id: conversation_id,
        p_last_message_text: lastMessageText,
      });
      await ctx.supabase
        .from('conversations')
        .update({ last_inbound_at: sentAt })
        .eq('id', conversation_id);
      await ctx.supabase
        .from('conversations')
        .update({ status: 'open', closed_at: null })
        .eq('id', conversation_id)
        .eq('status', 'closed');
    } else {
      await ctx.supabase
        .from('conversations')
        .update({
          last_message_text: lastMessageText,
          last_message_at: sentAt,
          last_reply_at: sentAt,
          updated_at: new Date().toISOString(),
        })
        .eq('id', conversation_id);
    }

    if (resolved.conversationCreated) {
      after(() =>
        dispatchWebhookEvent(
          ctx.supabase,
          ctx.accountId,
          'conversation.created',
          {
            conversation_id,
            contact_id,
          }
        )
      );
    }

    return ok(
      {
        message_id: rows[0].id,
        conversation_id,
        contact_id,
        contact_created,
        duplicate: false,
      },
      201
    );
  } catch (err) {
    if (err instanceof SendMessageError) {
      return fail(err.code, err.message, err.status);
    }
    return toApiErrorResponse(err);
  }
}
