import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

interface RecordedQuery {
  table: string;
  op?: 'insert' | 'update' | 'delete' | 'select';
  payload?: Record<string, unknown>;
  eqCalls: Array<[string, unknown]>;
}

const mocks = vi.hoisted(() => {
  const state = {
    dbQueries: [] as RecordedQuery[],
    adminQueries: [] as RecordedQuery[],
    msgInsertRow: { id: 'msg-1' } as { id: string } | null,
    msgInsertError: null as { message: string } | null,
    outboxInsertError: null as { message: string } | null,
    db: {} as SupabaseClient,
    adminDb: {} as SupabaseClient,
  };

  const makeClient = (
    target: RecordedQuery[],
    isAdmin: boolean
  ): SupabaseClient =>
    ({
      from: vi.fn((table: string) => {
        const record: RecordedQuery = { table, eqCalls: [] };
        target.push(record);

        const builder = {
          insert: vi.fn((payload: Record<string, unknown>) => {
            record.op = 'insert';
            record.payload = payload;
            return builder;
          }),
          update: vi.fn((payload: Record<string, unknown>) => {
            record.op = 'update';
            record.payload = payload;
            return builder;
          }),
          delete: vi.fn(() => {
            record.op = 'delete';
            return builder;
          }),
          select: vi.fn(() => {
            if (!record.op) record.op = 'select';
            return builder;
          }),
          eq: vi.fn((col: string, val: unknown) => {
            record.eqCalls.push([col, val]);
            return builder;
          }),
          single: vi.fn(async () => ({
            data: state.msgInsertRow,
            error: state.msgInsertError,
          })),
          then: (
            onfulfilled?:
              | ((value: { data: unknown; error: unknown }) => unknown)
              | null,
            onrejected?: ((reason: unknown) => unknown) | null
          ) => {
            const error =
              isAdmin && table === 'waweb_outbox' && record.op === 'insert'
                ? state.outboxInsertError
                : null;
            return Promise.resolve({ data: null, error }).then(
              onfulfilled,
              onrejected
            );
          },
        };

        return builder;
      }),
    }) as unknown as SupabaseClient;

  state.db = makeClient(state.dbQueries, false);
  state.adminDb = makeClient(state.adminQueries, true);

  return state;
});

vi.mock('@/lib/flows/admin-client', () => ({
  supabaseAdmin: () => mocks.adminDb,
}));

import { queueWebMessage } from './waweb-outbox';
import { SendMessageError } from './send-message';

beforeEach(() => {
  mocks.dbQueries.length = 0;
  mocks.adminQueries.length = 0;
  mocks.msgInsertRow = { id: 'msg-1' };
  mocks.msgInsertError = null;
  mocks.outboxInsertError = null;
});

describe('queueWebMessage', () => {
  it('inserts message with sending status and null message_id, queues outbox, and updates conversation', async () => {
    const res = await queueWebMessage(mocks.db, 'acct-1', {
      conversationId: 'cv-1',
      contact: { id: 'ct-1', phone: '', wa_lid: '12345@lid' },
      messageType: 'text',
      contentText: 'Halo kak',
      senderId: 'user-1',
    });

    expect(res).toEqual({ messageId: 'msg-1' });

    const msgInsert = mocks.dbQueries.find(
      (q) => q.table === 'messages' && q.op === 'insert'
    );
    expect(msgInsert?.payload).toEqual({
      conversation_id: 'cv-1',
      sender_type: 'agent',
      sender_id: 'user-1',
      content_type: 'text',
      content_text: 'Halo kak',
      message_id: null,
      status: 'sending',
    });

    expect(mocks.adminQueries).toHaveLength(1);
    expect(mocks.adminQueries[0]).toMatchObject({
      table: 'waweb_outbox',
      op: 'insert',
      payload: {
        account_id: 'acct-1',
        message_id: 'msg-1',
      },
    });

    const convUpdate = mocks.dbQueries.find(
      (q) => q.table === 'conversations' && q.op === 'update'
    );
    expect(convUpdate?.payload).toMatchObject({
      last_message_text: 'Halo kak',
    });
    expect(convUpdate?.eqCalls).toEqual([['id', 'cv-1']]);
  });

  it('rejects non-text messages with waweb_text_only (400)', async () => {
    await expect(
      queueWebMessage(mocks.db, 'acct-1', {
        conversationId: 'cv-1',
        contact: { id: 'ct-1', phone: '+6281234567890' },
        messageType: 'image',
        contentText: 'caption',
      })
    ).rejects.toMatchObject({
      code: 'waweb_text_only',
      status: 400,
    });
    expect(mocks.dbQueries).toHaveLength(0);
    expect(mocks.adminQueries).toHaveLength(0);
  });

  it('rejects contact without wa_lid or phone with 400 bad_request', async () => {
    let caught: unknown;
    try {
      await queueWebMessage(mocks.db, 'acct-1', {
        conversationId: 'cv-1',
        contact: { id: 'ct-1', phone: '  ', wa_lid: null },
        messageType: 'text',
        contentText: 'Halo',
      });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(SendMessageError);
    expect(caught).toMatchObject({
      code: 'bad_request',
      status: 400,
      message: 'Contact has no phone number or WhatsApp Web id',
    });
    expect(mocks.dbQueries).toHaveLength(0);
  });

  it('deletes the inserted message and throws db_error when outbox insert fails', async () => {
    mocks.outboxInsertError = { message: 'outbox down' };

    await expect(
      queueWebMessage(mocks.db, 'acct-1', {
        conversationId: 'cv-1',
        contact: { id: 'ct-1', phone: '+6281234567890' },
        messageType: 'text',
        contentText: 'Halo',
      })
    ).rejects.toMatchObject({
      code: 'db_error',
      status: 500,
      message: 'Failed to queue message',
    });

    const msgDelete = mocks.adminQueries.find(
      (q) => q.table === 'messages' && q.op === 'delete'
    );
    expect(msgDelete).toBeDefined();
    expect(msgDelete?.eqCalls).toEqual([['id', 'msg-1']]);

    const convUpdate = mocks.dbQueries.find(
      (q) => q.table === 'conversations' && q.op === 'update'
    );
    expect(convUpdate).toBeUndefined();
  });
});
