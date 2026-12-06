import { beforeEach, describe, expect, it, vi } from 'vitest';

interface RecordedQuery {
  table: string;
  op?: 'select' | 'delete' | 'update';
  selectArgs?: [string?];
  updatePayload?: Record<string, unknown>;
  eqCalls: Array<[string, unknown]>;
  neqCalls: Array<[string, unknown]>;
}

const mocks = vi.hoisted(() => {
  const state = {
    requireApiKey: vi.fn(),
    queries: [] as RecordedQuery[],
    outboxRow: {
      id: 'ob-1',
      message_id: 'msg-1',
      status: 'sending',
      external_id: null,
    } as {
      id: string;
      message_id: string;
      status: string;
      external_id: string | null;
    } | null,
    messageRow: { conversation_id: 'cv-1' } as { conversation_id: string } | null,
    supabase: {} as { from: (table: string) => unknown },
  };

  state.supabase = {
    from: vi.fn((table: string) => {
      const record: RecordedQuery = {
        table,
        eqCalls: [],
        neqCalls: [],
      };
      state.queries.push(record);

      const builder = {
        select: vi.fn((cols?: string) => {
          record.op = 'select';
          record.selectArgs = [cols];
          return builder;
        }),
        delete: vi.fn(() => {
          record.op = 'delete';
          return builder;
        }),
        update: vi.fn((payload: Record<string, unknown>) => {
          record.op = 'update';
          record.updatePayload = payload;
          return builder;
        }),
        eq: vi.fn((col: string, val: unknown) => {
          record.eqCalls.push([col, val]);
          return builder;
        }),
        neq: vi.fn((col: string, val: unknown) => {
          record.neqCalls.push([col, val]);
          return builder;
        }),
        maybeSingle: vi.fn(async () => {
          if (table === 'waweb_outbox') {
            return { data: state.outboxRow, error: null };
          }
          if (table === 'messages') {
            return { data: state.messageRow, error: null };
          }
          return { data: null, error: null };
        }),
        then: (
          onfulfilled?:
            | ((value: { data: unknown; error: unknown }) => unknown)
            | null,
          onrejected?: ((reason: unknown) => unknown) | null
        ) => Promise.resolve({ data: null, error: null }).then(onfulfilled, onrejected),
      };

      return builder;
    }),
  };

  return state;
});

vi.mock('@/lib/auth/api-context', () => ({
  requireApiKey: mocks.requireApiKey,
}));

import { POST } from './route';

function reportRequest(body: Record<string, unknown>, id = 'ob-1') {
  return POST(
    new Request(`https://x.test/api/v1/messages/outbox/${id}`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) }
  );
}

beforeEach(() => {
  mocks.queries.length = 0;
  mocks.outboxRow = {
    id: 'ob-1',
    message_id: 'msg-1',
    status: 'sending',
    external_id: null,
  };
  mocks.messageRow = { conversation_id: 'cv-1' };

  mocks.requireApiKey.mockReset();
  mocks.requireApiKey.mockResolvedValue({
    supabase: mocks.supabase,
    accountId: 'account-1',
  });
});

describe('POST /api/v1/messages/outbox/[id]', () => {
  it('deletes ingested duplicate with waweb:x1 before marking message and outbox as sent', async () => {
    const res = await reportRequest({ status: 'sent', external_id: ' x1 ' });

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      data: { id: 'ob-1', status: 'sent', duplicate: false },
    });

    const deleteIdx = mocks.queries.findIndex(
      (q) => q.table === 'messages' && q.op === 'delete'
    );
    const updateMsgIdx = mocks.queries.findIndex(
      (q) => q.table === 'messages' && q.op === 'update'
    );
    expect(deleteIdx).toBeGreaterThan(-1);
    expect(updateMsgIdx).toBeGreaterThan(deleteIdx);

    expect(mocks.queries[deleteIdx].eqCalls).toEqual([
      ['conversation_id', 'cv-1'],
      ['message_id', 'waweb:x1'],
    ]);
    expect(mocks.queries[deleteIdx].neqCalls).toEqual([['id', 'msg-1']]);

    expect(mocks.queries[updateMsgIdx].updatePayload).toEqual({
      status: 'sent',
      message_id: 'waweb:x1',
    });
    expect(mocks.queries[updateMsgIdx].eqCalls).toEqual([['id', 'msg-1']]);

    const updateOutbox = mocks.queries.find(
      (q) => q.table === 'waweb_outbox' && q.op === 'update'
    );
    expect(updateOutbox?.updatePayload).toMatchObject({
      status: 'sent',
      external_id: 'x1',
      lease_until: null,
    });
    expect(updateOutbox?.eqCalls).toEqual([['id', 'ob-1']]);
  });

  it('returns 400 when failed status carries an unknown error code', async () => {
    const res = await reportRequest({
      status: 'failed',
      error: 'kode_ngawur',
    });

    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error?.code).toBe('bad_request');
    expect(mocks.queries).toHaveLength(0);
  });

  it('returns 404 when outbox item is not found in caller account', async () => {
    mocks.outboxRow = null;

    const res = await reportRequest({ status: 'sent', external_id: 'x1' });

    expect(res.status).toBe(404);
    await expect(res.json()).resolves.toEqual({
      error: { code: 'not_found', message: 'Outbox item not found' },
    });
  });

  it('returns 409 when outbox item status is queued', async () => {
    mocks.outboxRow = {
      id: 'ob-1',
      message_id: 'msg-1',
      status: 'queued',
      external_id: null,
    };

    const res = await reportRequest({ status: 'sent', external_id: 'x1' });

    expect(res.status).toBe(409);
    await expect(res.json()).resolves.toEqual({
      error: {
        code: 'conflict',
        message: 'Outbox item is not in sending state',
      },
    });
  });

  it('returns 200 duplicate: true when already sent with the same external_id', async () => {
    mocks.outboxRow = {
      id: 'ob-1',
      message_id: 'msg-1',
      status: 'sent',
      external_id: 'x1',
    };

    const res = await reportRequest({ status: 'sent', external_id: 'x1' });

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      data: { id: 'ob-1', status: 'sent', duplicate: true },
    });
    expect(mocks.queries).toHaveLength(1);
  });

  it('marks message and outbox as failed with valid error_code', async () => {
    const res = await reportRequest({
      status: 'failed',
      error: 'chat_tidak_ketemu',
    });

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      data: { id: 'ob-1', status: 'failed', duplicate: false },
    });

    const msgUpdate = mocks.queries.find(
      (q) => q.table === 'messages' && q.op === 'update'
    );
    expect(msgUpdate?.updatePayload).toEqual({
      status: 'failed',
      error_title: 'chat_tidak_ketemu',
    });

    const outboxUpdate = mocks.queries.find(
      (q) => q.table === 'waweb_outbox' && q.op === 'update'
    );
    expect(outboxUpdate?.updatePayload).toMatchObject({
      status: 'failed',
      error_code: 'chat_tidak_ketemu',
      lease_until: null,
    });
  });
});
