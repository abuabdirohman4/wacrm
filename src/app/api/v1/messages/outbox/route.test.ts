import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const rpc = vi.fn();
  return {
    requireApiKey: vi.fn(),
    rpc,
    supabase: { rpc },
  };
});

vi.mock('@/lib/auth/api-context', () => ({
  requireApiKey: mocks.requireApiKey,
}));

import { GET } from './route';

beforeEach(() => {
  mocks.requireApiKey.mockReset();
  mocks.requireApiKey.mockResolvedValue({
    supabase: mocks.supabase,
    accountId: 'account-1',
  });
  mocks.rpc.mockReset();
  mocks.rpc.mockResolvedValue({ data: [], error: null });
});

describe('GET /api/v1/messages/outbox', () => {
  it('claims outbox with default limit 1 and returns claimed items', async () => {
    const items = [
      {
        id: 'ob-1',
        message_id: 'msg-1',
        conversation_id: 'cv-1',
        wa_lid: '123@lid',
        phone: '',
        name: 'Budi',
        text: 'Halo kak',
      },
    ];
    mocks.rpc.mockResolvedValue({ data: items, error: null });

    const res = await GET(new Request('https://x.test/api/v1/messages/outbox'));

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ data: { items } });

    expect(mocks.requireApiKey).toHaveBeenCalledWith(
      expect.any(Request),
      'messages:ingest'
    );
    expect(mocks.rpc).toHaveBeenCalledWith('claim_waweb_outbox', {
      p_account_id: 'account-1',
      p_limit: 1,
    });
  });

  it('returns 400 when limit is outside 1..5', async () => {
    const res = await GET(
      new Request('https://x.test/api/v1/messages/outbox?limit=9')
    );

    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error?.code).toBe('bad_request');
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});
