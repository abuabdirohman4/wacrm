import { beforeEach, describe, expect, it, vi } from 'vitest';

interface RecordedQuery {
  table: string;
  upsertArgs?: [Record<string, unknown>, Record<string, unknown>?];
  selectArgs?: [string?];
  updatePayload?: Record<string, unknown>;
  eqCalls: Array<[string, unknown]>;
}

const mocks = vi.hoisted(() => {
  const state = {
    afterCallbacks: [] as Array<() => unknown>,
    requireApiKey: vi.fn(),
    resolveConversationByPhone: vi.fn(),
    resolveConversationByWaLid: vi.fn(),
    dispatchWebhookEvent: vi.fn(),
    queries: [] as RecordedQuery[],
    upsertRows: [{ id: 'msg-1' }] as Array<{ id: string }>,
    upsertError: null as unknown,
    rpc: vi.fn(async () => ({ data: null, error: null })),
    supabase: {} as {
      from: (table: string) => unknown;
      rpc: ReturnType<typeof vi.fn>;
    },
  };

  state.supabase = {
    rpc: state.rpc,
    from: vi.fn((table: string) => {
      const record: RecordedQuery = { table, eqCalls: [] };
      state.queries.push(record);

      const builder = {
        upsert: vi.fn(
          (
            payload: Record<string, unknown>,
            opts?: Record<string, unknown>
          ) => {
            record.upsertArgs = [payload, opts];
            return builder;
          }
        ),
        select: vi.fn((columns?: string) => {
          record.selectArgs = [columns];
          return builder;
        }),
        update: vi.fn((payload: Record<string, unknown>) => {
          record.updatePayload = payload;
          return builder;
        }),
        eq: vi.fn((col: string, val: unknown) => {
          record.eqCalls.push([col, val]);
          return builder;
        }),
        then: (
          onfulfilled?:
            | ((value: { data: unknown; error: unknown }) => unknown)
            | null,
          onrejected?: ((reason: unknown) => unknown) | null
        ) => {
          const result =
            table === 'messages'
              ? { data: state.upsertRows, error: state.upsertError }
              : { data: null, error: null };
          return Promise.resolve(result).then(onfulfilled, onrejected);
        },
      };

      return builder;
    }),
  };

  return state;
});

vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  after: (callback: () => unknown) => {
    mocks.afterCallbacks.push(callback);
  },
}));

vi.mock('@/lib/auth/api-context', () => ({
  requireApiKey: mocks.requireApiKey,
}));

vi.mock('@/lib/whatsapp/resolve-conversation', () => ({
  resolveConversationByPhone: mocks.resolveConversationByPhone,
  resolveConversationByWaLid: mocks.resolveConversationByWaLid,
}));

vi.mock('@/lib/webhooks/deliver', () => ({
  dispatchWebhookEvent: mocks.dispatchWebhookEvent,
}));

import { POST } from './route';

function ingestRequest(body: Record<string, unknown>) {
  return new Request('https://x.test/api/v1/messages/ingest', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  mocks.afterCallbacks = [];
  mocks.queries = [];
  mocks.upsertRows = [{ id: 'msg-1' }];
  mocks.upsertError = null;

  mocks.requireApiKey.mockReset();
  mocks.requireApiKey.mockResolvedValue({
    supabase: mocks.supabase,
    accountId: 'account-1',
  });

  mocks.resolveConversationByPhone.mockReset();
  mocks.resolveConversationByPhone.mockResolvedValue({
    conversationId: 'cv1',
    contactId: 'c1',
    contactCreated: true,
    conversationCreated: false,
  });

  mocks.resolveConversationByWaLid.mockReset();
  mocks.resolveConversationByWaLid.mockResolvedValue({
    conversationId: 'cv1',
    contactId: 'c1',
    contactCreated: true,
    conversationCreated: false,
  });

  mocks.dispatchWebhookEvent.mockReset();
  mocks.rpc.mockClear();
});

describe('POST /api/v1/messages/ingest', () => {
  it('records a new inbound message (201), bumps conversation, and skips WhatsApp config check', async () => {
    mocks.resolveConversationByPhone.mockResolvedValue({
      conversationId: 'cv1',
      contactId: 'c1',
      contactCreated: true,
      conversationCreated: true,
    });

    const res = await POST(
      ingestRequest({
        phone: '+6281234567890',
        name: 'Budi',
        direction: 'in',
        text: '  Halo dari WA Web  ',
        external_id: 'abc',
        sent_at: '2026-05-01T10:00:00.000Z',
      })
    );

    expect(res.status).toBe(201);
    await expect(res.json()).resolves.toEqual({
      data: {
        message_id: 'msg-1',
        conversation_id: 'cv1',
        contact_id: 'c1',
        contact_created: true,
        duplicate: false,
      },
    });

    expect(mocks.requireApiKey).toHaveBeenCalledWith(
      expect.any(Request),
      'messages:ingest'
    );
    expect(mocks.resolveConversationByPhone).toHaveBeenCalledWith(
      mocks.supabase,
      'account-1',
      '+6281234567890',
      'Budi',
      { requireWhatsAppConfig: false }
    );

    const msgQuery = mocks.queries.find((q) => q.table === 'messages');
    expect(msgQuery?.upsertArgs?.[0]).toMatchObject({
      conversation_id: 'cv1',
      sender_type: 'customer',
      content_type: 'text',
      content_text: 'Halo dari WA Web',
      message_id: 'waweb:abc',
      status: 'delivered',
      created_at: '2026-05-01T10:00:00.000Z',
    });
    expect(msgQuery?.upsertArgs?.[1]).toEqual({
      onConflict: 'conversation_id,message_id',
      ignoreDuplicates: true,
    });

    expect(mocks.rpc).toHaveBeenCalledWith('bump_conversation_on_inbound', {
      p_conversation_id: 'cv1',
      p_last_message_text: 'Halo dari WA Web',
    });

    const convUpdates = mocks.queries.filter(
      (q) => q.table === 'conversations'
    );
    expect(convUpdates).toHaveLength(2);
    expect(convUpdates[0].updatePayload).toEqual({
      last_inbound_at: '2026-05-01T10:00:00.000Z',
    });
    expect(convUpdates[1].updatePayload).toEqual({
      status: 'open',
      closed_at: null,
    });
    expect(convUpdates[1].eqCalls).toEqual([
      ['id', 'cv1'],
      ['status', 'closed'],
    ]);

    expect(mocks.afterCallbacks).toHaveLength(1);
    await mocks.afterCallbacks[0]();
    expect(mocks.dispatchWebhookEvent).toHaveBeenCalledWith(
      mocks.supabase,
      'account-1',
      'conversation.created',
      { conversation_id: 'cv1', contact_id: 'c1' }
    );
  });

  it('returns 200 duplicate: true without updating conversation when external_id already exists', async () => {
    mocks.upsertRows = [];

    const res = await POST(
      ingestRequest({
        phone: '+6281234567890',
        direction: 'in',
        text: 'Halo lagi',
        external_id: 'abc',
      })
    );

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      data: {
        message_id: null,
        conversation_id: 'cv1',
        contact_id: 'c1',
        contact_created: true,
        duplicate: true,
      },
    });

    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(
      mocks.queries.filter((q) => q.table === 'conversations')
    ).toHaveLength(0);
  });

  it('records an outbound message as agent, skips inbound rpc, and updates last_reply_at', async () => {
    const sentAt = '2026-05-01T11:30:00.000Z';

    const res = await POST(
      ingestRequest({
        phone: '+6281234567890',
        direction: 'out',
        text: 'Balasan agen',
        external_id: 'out-1',
        sent_at: sentAt,
      })
    );

    expect(res.status).toBe(201);
    await expect(res.json()).resolves.toEqual({
      data: {
        message_id: 'msg-1',
        conversation_id: 'cv1',
        contact_id: 'c1',
        contact_created: true,
        duplicate: false,
      },
    });

    const msgQuery = mocks.queries.find((q) => q.table === 'messages');
    expect(msgQuery?.upsertArgs?.[0]).toMatchObject({
      conversation_id: 'cv1',
      sender_type: 'agent',
      content_type: 'text',
      content_text: 'Balasan agen',
      message_id: 'waweb:out-1',
      status: 'sent',
      created_at: sentAt,
    });

    expect(mocks.rpc).not.toHaveBeenCalled();

    const convUpdates = mocks.queries.filter(
      (q) => q.table === 'conversations'
    );
    expect(convUpdates).toHaveLength(1);
    expect(convUpdates[0].updatePayload).toMatchObject({
      last_message_text: 'Balasan agen',
      last_message_at: sentAt,
      last_reply_at: sentAt,
    });
    expect(typeof convUpdates[0].updatePayload?.updated_at).toBe('string');
    expect(convUpdates[0].eqCalls).toEqual([['id', 'cv1']]);
  });

  it.each([
    [
      'invalid direction',
      {
        phone: '+6281234567890',
        direction: 'x',
        text: 'Hi',
        external_id: 'e1',
      },
    ],
    [
      'empty text',
      {
        phone: '+6281234567890',
        direction: 'in',
        text: '   ',
        external_id: 'e1',
      },
    ],
    [
      'missing external_id',
      {
        phone: '+6281234567890',
        direction: 'in',
        text: 'Hi',
      },
    ],
    [
      'invalid sent_at',
      {
        phone: '+6281234567890',
        direction: 'in',
        text: 'Hi',
        external_id: 'e1',
        sent_at: 'kemarin',
      },
    ],
  ])('returns 400 for %s without calling resolver', async (_label, payload) => {
    const res = await POST(ingestRequest(payload));

    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error?.code).toBe('bad_request');
    expect(mocks.resolveConversationByPhone).not.toHaveBeenCalled();
    expect(mocks.resolveConversationByWaLid).not.toHaveBeenCalled();
  });

  it('records a message by wa_lid without phone (201) via resolveConversationByWaLid', async () => {
    const res = await POST(
      ingestRequest({
        wa_lid: '123@lid',
        name: 'Rina',
        direction: 'in',
        text: 'hai',
        external_id: 'x1',
      })
    );

    expect(res.status).toBe(201);
    expect(mocks.resolveConversationByWaLid).toHaveBeenCalledWith(
      mocks.supabase,
      'account-1',
      '123@lid',
      null,
      'Rina'
    );
    expect(mocks.resolveConversationByPhone).not.toHaveBeenCalled();
  });

  it('returns 400 when neither phone nor wa_lid is provided', async () => {
    const res = await POST(
      ingestRequest({
        direction: 'in',
        text: 'hai',
        external_id: 'x1',
      })
    );

    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toEqual({
      code: 'bad_request',
      message: "'phone' or 'wa_lid' is required",
    });
    expect(mocks.resolveConversationByPhone).not.toHaveBeenCalled();
    expect(mocks.resolveConversationByWaLid).not.toHaveBeenCalled();
  });

  it('returns 400 when wa_lid contains spaces or disallowed characters', async () => {
    const res = await POST(
      ingestRequest({
        wa_lid: 'ab cd',
        direction: 'in',
        text: 'hai',
        external_id: 'x1',
      })
    );

    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error?.code).toBe('bad_request');
    expect(mocks.resolveConversationByPhone).not.toHaveBeenCalled();
    expect(mocks.resolveConversationByWaLid).not.toHaveBeenCalled();
  });
});
