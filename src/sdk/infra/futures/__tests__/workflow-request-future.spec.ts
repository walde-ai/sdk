import { describe, expect, it, vi } from 'vitest';

import { WaldeNetworkError, WaldeValidationError, WaldeWorkflowRequestError } from '@/sdk/domain/errors';
import type { AdminHttpClient } from '@/sdk/infra/adapters/admin-http-client';
import { ApiClient } from '@/sdk/infra/adapters/api-client';
import { HttpChatSessionRepository } from '@/sdk/infra/adapters/repositories/http-chat-session-repo';
import { ChatFuture } from '../chat-future';

const PATH = '/v1/chats/chat-1/workflow-requests/r1/answer';

function chatOver(post: ReturnType<typeof vi.fn>): ChatFuture {
  const chatSessionRepo = new HttpChatSessionRepository(new ApiClient({ post } as unknown as AdminHttpClient));
  return new ChatFuture({ parent: undefined as never, chatSessionRepo, chatId: 'chat-1', mediator: { mediate: vi.fn().mockRejectedValue(new Error('asked the worker')) } });
}

const refusing = (statusCode: number, metadata: object): ReturnType<typeof vi.fn> =>
  vi.fn().mockRejectedValue(new WaldeValidationError('Request failed', { statusCode, response: { payload: {}, metadata } }));

describe('chat().workflowRequest().answer()', () => {
  it.each(['yes', 'no'] as const)('sends a %s, and resolves to what became of it', async (answer) => {
    const outcome = { status: 'started', case: { caseId: 'c1', reference: 12, siteId: 's1' } };
    const post = vi.fn().mockResolvedValue({ payload: outcome, metadata: {} });

    const result = await chatOver(post).workflowRequest({ requestId: 'r1' }).answer(answer).resolve();

    expect(result.unwrap()).toEqual(outcome);
    expect(post.mock.calls.map(([path, body]) => [path, body])).toEqual([[PATH, { answer }]]);
  });

  it('sends nothing before it is resolved', () => {
    const post = vi.fn();
    chatOver(post).workflowRequest({ requestId: 'r1' }).answer('yes');
    expect(post).not.toHaveBeenCalled();
  });

  it('resolves a refusal to its code, with the sentence for the person as its message', async () => {
    const post = refusing(409, { error: 'workflow-request/closed: Die Frage ist geschlossen.', sentence: 'Die Frage ist geschlossen.' });

    const error = (await chatOver(post).workflowRequest({ requestId: 'r1' }).answer('yes').resolve()).unwrapErr();

    expect(error).toBeInstanceOf(WaldeWorkflowRequestError);
    expect(error).toMatchObject({ code: 'workflow-request/closed', message: 'Die Frage ist geschlossen.', details: { statusCode: 409 } });
  });

  it.each([
    ['a refusal without a sentence', new WaldeValidationError('Forbidden', { statusCode: 403, response: { metadata: { error: 'Only a person can answer.' } } })],
    ['a lost connection', new WaldeNetworkError('Failed to fetch')],
  ])('leaves %s as it is', async (_case, thrown) => {
    const result = await chatOver(vi.fn().mockRejectedValue(thrown)).workflowRequest({ requestId: 'r1' }).answer('no').resolve();
    expect(result.unwrapErr()).toBe(thrown);
  });
});
