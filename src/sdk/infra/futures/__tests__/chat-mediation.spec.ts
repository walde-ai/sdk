import { describe, it, expect, vi } from 'vitest';
import { ChatsFuture } from '../chats-future';
import { ChatFuture } from '../chat-future';
import { hydrateCommand, UnknownCommandOperationError } from '../hydrate-command';
import type { MediationGraph } from '../hydrate-command';
import { serializeResult, deserializeResult } from '@/sdk/domain/entities/serialized-result';
import { ok, err } from '@/std';
import type { FutureMediator } from '@/sdk/domain/ports/out/future-mediator';
import type { SerializedResult } from '@/sdk/domain/entities/serialized-result';
import type { ChatSessionRepository } from '@/sdk/domain/ports/out/chat-session-repository';
import type { ChatSessionSummary } from '@/sdk/domain/entities/chat-session-summary';
import type { ChatSessionDetail } from '@/sdk/domain/entities/chat-session-detail';

const summaries: ChatSessionSummary[] = [
  {
    chatId: 'chat-1',
    agent: 'product-manager-opus',
    projectId: 'proj-1',
    briefId: 'brief-1',
    updatedAt: '2026-10-01T00:00:00.000Z',
    title: 'A thread',
    lastMessagePreview: 'hello',
    terminated: false,
    waitingSince: '',
  },
];

const detail: ChatSessionDetail = {
  chatId: 'chat-1',
  agent: 'product-manager-opus',
  projectId: 'proj-1',
  updatedAt: '2026-10-01T00:00:00.000Z',
  messages: [{ role: 'user', text: 'hello' }],
};

function makeRepo(): ChatSessionRepository & { listCalls: number; getCalls: string[] } {
  return {
    listCalls: 0,
    getCalls: [],
    async list() {
      this.listCalls += 1;
      return summaries;
    },
    async get(chatId: string) {
      this.getCalls.push(chatId);
      return detail;
    },
  } as never;
}

/** The graph stub the chats tests need: the workspace repos are unused. */
function makeGraph(chatSessionRepo: ChatSessionRepository): MediationGraph {
  return {
    chatSessionRepo,
    projectsRepo: undefined as never,
    briefRepo: undefined as never,
    formatsRepo: undefined as never,
    contentRepo: undefined as never,
    sitesRepo: undefined as never,
    openItemsRepo: undefined as never,
  };
}

describe('mediable chat futures round trip', () => {
  it('chats.list: dehydrate, hydrate, resolve equals direct resolve', async () => {
    const repo = makeRepo();
    const direct = await new ChatsFuture({ parent: undefined as never, chatSessionRepo: repo }).resolve();

    const descriptor = new ChatsFuture({ parent: undefined as never, chatSessionRepo: repo }).dehydrate();
    expect(descriptor).toEqual({ op: 'chats.list', params: {} });
    const hydrated = await hydrateCommand(descriptor, makeGraph(repo)).resolve();

    expect(hydrated).toEqual(direct);
    expect(repo.listCalls).toBe(2);
  });

  it('chats.get: dehydrate, hydrate, resolve equals direct resolve', async () => {
    const repo = makeRepo();
    const direct = await new ChatFuture({ parent: undefined as never, chatSessionRepo: repo, chatId: 'chat-1' }).resolve();

    const descriptor = new ChatFuture({ parent: undefined as never, chatSessionRepo: repo, chatId: 'chat-1' }).dehydrate();
    expect(descriptor).toEqual({ op: 'chats.get', params: { chatId: 'chat-1' } });
    const hydrated = await hydrateCommand(descriptor, makeGraph(repo)).resolve();

    expect(hydrated).toEqual(direct);
  });

  it('hydrateCommand throws UnknownCommandOperationError for an unknown op', () => {
    expect(() => hydrateCommand({ op: 'does.not_exist', params: {} }, makeGraph(makeRepo()))).toThrow(
      UnknownCommandOperationError,
    );
  });
});

describe('mediator consultation on resolve', () => {
  it('consults the mediator and honors a returned serialized result without touching the repo', async () => {
    const repo = makeRepo();
    const served: SerializedResult = { ok: true, value: summaries };
    const mediate = vi.fn(async () => served);
    const future = new ChatsFuture({ parent: undefined as never, chatSessionRepo: repo, mediator: { mediate } as FutureMediator });

    const result = await future.resolve();

    expect(mediate).toHaveBeenCalledWith({ op: 'chats.list', params: {} });
    expect(result.isOk()).toBe(true);
    expect(result.isOk() && result.value).toEqual(summaries);
    expect(repo.listCalls).toBe(0);
  });

  it('honors a mediated error result as a legitimate API error', async () => {
    const repo = makeRepo();
    const mediate = vi.fn(async () => ({ ok: false, error: 'API exploded' }) as SerializedResult);
    const future = new ChatsFuture({ parent: undefined as never, chatSessionRepo: repo, mediator: { mediate } as FutureMediator });

    const result = await future.resolve();

    expect(result.isErr()).toBe(true);
    expect(result.isErr() && result.error).toBe('API exploded');
    expect(repo.listCalls).toBe(0);
  });

  it('falls back to local execution when the mediator declines with null', async () => {
    const repo = makeRepo();
    const mediate = vi.fn(async () => null);
    const future = new ChatsFuture({ parent: undefined as never, chatSessionRepo: repo, mediator: { mediate } as FutureMediator });

    const result = await future.resolve();

    expect(result.isOk()).toBe(true);
    expect(repo.listCalls).toBe(1);
  });

  it('falls back to local execution when the mediator throws', async () => {
    const repo = makeRepo();
    const mediate = vi.fn(async () => {
      throw new Error('worker gone');
    });
    const future = new ChatsFuture({ parent: undefined as never, chatSessionRepo: repo, mediator: { mediate } as FutureMediator });

    const result = await future.resolve();

    expect(result.isOk()).toBe(true);
    expect(repo.listCalls).toBe(1);
  });

  it('falls back to local execution when no mediator is configured', async () => {
    const repo = makeRepo();
    const future = new ChatsFuture({ parent: undefined as never, chatSessionRepo: repo });

    const result = await future.resolve();

    expect(result.isOk()).toBe(true);
    expect(repo.listCalls).toBe(1);
  });
});

describe('serialized result reconstruction', () => {
  it('round trips an Ok into a real Result', () => {
    const reconstructed = deserializeResult<ChatSessionSummary[]>(serializeResult(ok(summaries)));
    expect(reconstructed.isOk()).toBe(true);
    expect(reconstructed.isOk() && reconstructed.value).toEqual(summaries);
    expect(reconstructed.isOk() && reconstructed.unwrap()).toEqual(summaries);
  });

  it('round trips an Err into a real Result', () => {
    const reconstructed = deserializeResult(serializeResult(err('nope')));
    expect(reconstructed.isErr()).toBe(true);
    expect(reconstructed.isErr() && reconstructed.unwrapErr()).toBe('nope');
  });
});
