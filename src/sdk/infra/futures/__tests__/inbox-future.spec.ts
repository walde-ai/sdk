import { describe, expect, it, vi } from 'vitest';

import { WaldeUnexpectedError, WaldeUsageError } from '@/sdk/domain/errors';
import type { BackendCommunication } from '@/sdk/domain/ports/out/backend-communication';
import { HttpChatSessionRepository } from '@/sdk/infra/adapters/repositories/http-chat-session-repo';
import { HttpInboxNotesRepository } from '@/sdk/infra/adapters/repositories/http-inbox-notes-repo';
import { WaldeAdminBrowser, type WaldeAdminBrowserConfig } from '@/sdk/infra/futures/walde-admin-browser';
import { WaldeAdmin } from '@/sdk/infra/futures/walde-admin-future';

/** `admin.inbox()` and the pages of `admin.chats()` on both admin roots, over the HTTP repositories. */

function rootsOver(answer: () => Promise<unknown>) {
  const calls: string[] = [];
  const send = (method: string) => async (path: string) => {
    calls.push(`${method} ${path}`);
    return answer();
  };
  const backend = { get: send('GET'), post: send('POST'), delete: send('DELETE') } as unknown as BackendCommunication;
  const mediate = vi.fn();
  const config = {
    inboxNotesRepo: new HttpInboxNotesRepository(backend),
    chatSessionRepo: new HttpChatSessionRepository(backend as never),
    mediator: { mediate },
  };
  const roots = [
    new WaldeAdmin(config as unknown as ConstructorParameters<typeof WaldeAdmin>[0]),
    new WaldeAdminBrowser(config as unknown as WaldeAdminBrowserConfig),
  ];
  return { calls, mediate, roots };
}

const NOTE = { noteId: 'n/1', title: 'Late', agentName: 'Watch', siteId: 's-1', createdAt: '2026-12-24T07:00:00.000Z', readAt: '', text: 'Three' };

describe('admin.inbox()', () => {
  it('reads a page of notes', async () => {
    const page = { notes: [NOTE], cursor: 'next' };
    const { calls, roots } = rootsOver(async () => page);

    for (const admin of roots) {
      const result = await admin.inbox().notes({ limit: 20, cursor: 'a b', query: 'late & lost' }).resolve();
      expect(result.isOk() && result.value).toEqual(page);
      await admin.inbox().notes().resolve();
    }

    const both = ['GET /v1/inbox/notes?limit=20&cursor=a+b&query=late+%26+lost', 'GET /v1/inbox/notes?limit=50&cursor=&query='];
    expect(calls).toEqual([...both, ...both]);
  });

  it('opens, reads, deletes and restores one note, each only when it is resolved', async () => {
    for (const index of [0, 1]) {
      const { calls, roots } = rootsOver(async () => NOTE);
      const note = roots[index]!.inbox().note({ id: 'n/1' });
      const changes = [note.markRead(), note.delete(), note.restore()];
      expect(calls).toEqual([]);

      const opened = await note.resolve();
      expect(opened.isOk() && opened.value).toEqual(NOTE);
      for (const change of changes) {
        expect((await change.resolve()).isOk()).toBe(true);
      }
      expect(calls).toEqual([
        'GET /v1/inbox/notes/n%2F1', 'POST /v1/inbox/notes/n%2F1/read', 'DELETE /v1/inbox/notes/n%2F1', 'POST /v1/inbox/notes/n%2F1/restore',
      ]);
    }
  });

  it('answers a failure as an error', async () => {
    const { roots } = rootsOver(async () => { throw new Error('503'); });

    for (const admin of roots) {
      for (const future of [admin.inbox().notes(), admin.inbox().note({ id: 'n' }), admin.inbox().note({ id: 'n' }).delete(), admin.chats({})]) {
        const result = await future.resolve();
        expect(result.isErr() && result.error).toBeInstanceOf(WaldeUnexpectedError);
      }
    }
  });

  it('refuses to resolve the navigation itself', async () => {
    for (const admin of rootsOver(async () => ({})).roots) {
      await expect(admin.inbox().resolve()).rejects.toBeInstanceOf(WaldeUsageError);
    }
  });
});

describe('admin.chats() with an argument', () => {
  it('reads one page, also for an empty argument, and never through the mediator', async () => {
    const page = { chats: [], cursor: 'next' };
    const { calls, mediate, roots } = rootsOver(async () => page);

    for (const admin of roots) {
      const result = await admin.chats({ limit: 50, cursor: '', query: 'order 1042' }).resolve();
      expect(result.isOk() && result.value).toEqual(page);
      await admin.chats({}).resolve();
    }

    const both = ['GET /v1/chats?limit=50&cursor=&query=order+1042', 'GET /v1/chats?limit=50&cursor=&query='];
    expect(calls).toEqual([...both, ...both]);
    expect(mediate).not.toHaveBeenCalled();
  });
});
