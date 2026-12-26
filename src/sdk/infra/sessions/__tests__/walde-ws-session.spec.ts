import { describe, expect, test, vi } from 'vitest';

import type { IWebSocketClient } from '@/sdk/domain/ports/in/web-socket-client';

import { WaldeWSSession } from '../walde-ws-session';
import type { WSClientSession } from '../ws-client-session';

describe('WaldeWSSession.chatNew', () => {
  const opening = { agent: 'tenant', siteId: 'site-1', message: 'Where is order 1042?', context: [] };

  async function sentFor(params: Parameters<WaldeWSSession['chatNew']>[0]): Promise<unknown> {
    const send = vi.fn(async (_op: string, _data: unknown) => undefined);
    const session = new WaldeWSSession({ session: { send } as unknown as WSClientSession, client: { onClose: vi.fn() } as unknown as IWebSocketClient });
    await session.chatNew(params);
    expect(send.mock.calls.map(([op]) => op)).toEqual(['chat.new']);
    return send.mock.calls[0][1];
  }

  test('sends the bound values as the code gave them', async () => {
    const boundValues = { paymentId: 'pi_1', total: 40 };
    await expect(sentFor({ ...opening, boundValues })).resolves.toEqual({ ...opening, attachments: [], boundValues });
  });

  test('names the profile of an agent of the business', async () => {
    await expect(sentFor({ ...opening, profile: 'support-chat' })).resolves.toEqual({ ...opening, attachments: [], profile: 'support-chat' });
  });

  test('sends no such member without them', async () => {
    await expect(sentFor(opening)).resolves.toEqual({ ...opening, attachments: [] });
  });
});
