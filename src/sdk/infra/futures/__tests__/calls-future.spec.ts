import { describe, expect, it, vi } from 'vitest';

import { Credentials } from '@/sdk/domain/entities';
import type { ChatSessionDetail } from '@/sdk/domain/entities/chat-session-detail';
import type { VoiceCall } from '@/sdk/domain/entities/voice-call';
import { WaldeAuthenticationError, WaldeConfigurationError, WaldeUsageError } from '@/sdk/domain/errors';
import { isWaldeCallErrorReason, WALDE_CALL_ERROR_REASONS, WaldeCallError } from '@/sdk/domain/errors/walde-call-error';
import { HttpVoiceCallsRepository } from '@/sdk/infra/adapters/repositories/http-voice-calls-repo';
import type { BackendCommunication } from '@/sdk/domain/ports/out/backend-communication';
import { WaldeAdmin } from '@/sdk/infra/futures/walde-admin-future';
import { MakeWaldeAdmin } from '@/sdk/make-walde-admin-browser';

const CALL: VoiceCall = {
  callId: '01KDQ7', chatId: 'chat-1', provider: 'hub', direction: 'inbound', state: 'connecting', startedAt: '2026-12-30T10:00:00.000Z', answeredAt: '', endedAt: '', endReason: '',
};
const TARGET = { kind: 'site-agent', siteId: 'site-1', profile: 'support-chat' } as const;

/** The admin of a browser over an API that gives one answer, and the requests that reached the API. */
function adminOver({ body, headers = {}, status = 200 }: { readonly status?: number; readonly body?: object; readonly headers?: Record<string, string> }) {
  const requests: { method: string; path: string; body: unknown }[] = [];
  const mediate = vi.fn(async () => null);
  const admin = MakeWaldeAdmin({
    credentialsProvider: { retrieve: async () => new Credentials('access', 'refresh', 'id'), save: async () => undefined },
    tokenRefreshProvider: { refreshTokens: async () => new Credentials('access', 'refresh', 'id') },
    endpoint: 'https://api.test',
    wsEndpoint: 'wss://ws.test',
    clientId: 'client',
    region: 'eu-central-1',
    userPoolId: 'eu-central-1_pool',
    mediator: { mediate },
    fetchImpl: (async (input: unknown, init?: RequestInit) => {
      const url = new URL(String(input));
      requests.push({ method: init?.method ?? 'GET', path: url.pathname, body: init?.body === undefined ? undefined : JSON.parse(String(init.body)) });
      return new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
    }) as typeof fetch,
  });
  return { admin, mediate, requests };
}

const refusal = (error: string, more: object = {}): object => ({ payload: null, metadata: { error, ...more } });

describe('admin.calls() and admin.call()', () => {
  it('prepares a call', async () => {
    const answer = { iceServers: [{ urls: ['turn:relay.test'], username: 'u', credential: 'c' }] };
    const { admin, requests } = adminOver({ body: { payload: answer, metadata: {} } });

    expect((await admin.calls().prepare().resolve()).unwrap()).toEqual(answer);
    expect(requests).toEqual([{ method: 'POST', path: '/v1/calls/preparations', body: {} }]);
  });

  it('starts a call', async () => {
    const answer = { call: CALL, sdpAnswer: 'v=0' };
    const { admin, requests } = adminOver({ status: 201, body: { payload: answer, metadata: {} } });

    expect((await admin.calls().start({ target: TARGET, sdpOffer: 'v=0 offer' }).resolve()).unwrap()).toEqual(answer);
    expect(requests).toEqual([{ method: 'POST', path: '/v1/calls', body: { target: TARGET, sdpOffer: 'v=0 offer' } }]);
  });

  it('reads a call with its lines', async () => {
    const answer = { call: CALL, lines: [{ seq: 1, at: '2026-12-30T10:00:02.000Z', speaker: 'voice', text: 'Hello.' }] };
    const { admin, mediate, requests } = adminOver({ body: { payload: answer, metadata: {} } });

    expect((await admin.call({ id: 'a/b' }).get().resolve()).unwrap()).toEqual(answer);
    expect(requests).toEqual([{ method: 'GET', path: '/v1/calls/a%2Fb', body: undefined }]);
    expect(mediate).not.toHaveBeenCalled();
  });

  it('sends a new offer', async () => {
    const { admin, requests } = adminOver({ body: { payload: { sdpAnswer: 'v=0' }, metadata: {} } });

    expect((await admin.call({ id: CALL.callId }).reconnect({ sdpOffer: 'v=0 offer' }).resolve()).unwrap()).toEqual({ sdpAnswer: 'v=0' });
    expect(requests).toEqual([{ method: 'POST', path: '/v1/calls/01KDQ7/reconnections', body: { sdpOffer: 'v=0 offer' } }]);
  });

  it('hangs up', async () => {
    const { admin, requests } = adminOver({ status: 204 });

    const result = await admin.call({ id: CALL.callId }).hangUp().resolve();
    expect([result.isOk(), result.isOk() && result.value]).toEqual([true, undefined]);
    expect(requests).toEqual([{ method: 'DELETE', path: '/v1/calls/01KDQ7', body: undefined }]);
  });

  it.each([
    ['not-found', 404], ['not-participant', 403], ['conversation-ended', 409], ['values-missing', 409], ['reconnect-refused', 409],
    ['insufficient-credits', 402], ['agents-paused', 409], ['not-available', 503],
  ] as const)('answers the refusal calls/%s with its reason', async (reason, status) => {
    const { admin } = adminOver({ status, body: refusal(`calls/${reason}`) });

    const error = (await admin.calls().start({ target: TARGET, sdpOffer: 'v=0' }).resolve()).unwrapErr();
    expect(error).toBeInstanceOf(WaldeCallError);
    expect(error).toMatchObject({ reason, callId: '', retryAfterSeconds: 0, message: expect.not.stringContaining('calls/'), details: { code: `calls/${reason}`, statusCode: status } });
  });

  it('names the open call, and the time after which the lines may be free', async () => {
    const start = async (answer: Parameters<typeof adminOver>[0]): Promise<unknown> => (await adminOver(answer).admin.calls().start({ target: TARGET, sdpOffer: 'v=0' }).resolve()).unwrapErr();

    expect(await start({ status: 409, body: refusal('calls/already-in-call', { callId: '01OPEN' }) })).toMatchObject({ reason: 'already-in-call', callId: '01OPEN' });
    expect(await start({ status: 503, headers: { 'Retry-After': '30' }, body: refusal('calls/busy') })).toMatchObject({ reason: 'busy', retryAfterSeconds: 30 });
  });

  it('keeps what it does not know: a new reason, a plain refusal, and no answer', async () => {
    const read = async (answer: Parameters<typeof adminOver>[0]): Promise<unknown> => (await adminOver(answer).admin.call({ id: 'c' }).get().resolve()).unwrapErr();

    expect(await read({ status: 409, body: refusal('calls/on-the-moon') })).toMatchObject({ message: 'calls/on-the-moon' });
    expect(await read({ status: 403, body: refusal('Only a person can call') })).toBeInstanceOf(WaldeAuthenticationError);
    expect(await read({ status: 500, body: refusal('') })).not.toBeInstanceOf(WaldeCallError);
  });

  it('says that a platform without the routes has no calls', async () => {
    const { admin } = adminOver({ status: 404, body: { message: 'Not Found' } });

    const error = (await admin.calls().prepare().resolve()).unwrapErr();
    expect(error).toBeInstanceOf(WaldeConfigurationError);
    expect(error.message).toBe('This platform version has no voice calls.');
  });

  it('is on the admin of Node too, and no navigation resolves by itself', async () => {
    const get = vi.fn(async () => ({ call: CALL, lines: [] }));
    const voiceCallsRepo = new HttpVoiceCallsRepository({ get } as unknown as BackendCommunication);
    const node = new WaldeAdmin({ voiceCallsRepo } as unknown as ConstructorParameters<typeof WaldeAdmin>[0]);

    expect((await node.call({ id: 'c' }).get().resolve()).unwrap()).toEqual({ call: CALL, lines: [] });
    for (const admin of [node, adminOver({}).admin]) {
      await expect(admin.calls().resolve()).rejects.toBeInstanceOf(WaldeUsageError);
      await expect(admin.call({ id: 'c' }).resolve()).rejects.toBeInstanceOf(WaldeUsageError);
    }
  });

  it('tells its reasons from other texts', () => {
    expect(WALDE_CALL_ERROR_REASONS.every(isWaldeCallErrorReason)).toBe(true);
    expect(['ended', 'toString', ''].filter(isWaldeCallErrorReason)).toEqual([]);
  });
});

describe('the calls in the read of a conversation', () => {
  const chat: ChatSessionDetail = { chatId: 'chat-1', agent: 'tenant', projectId: '', updatedAt: '2026-12-30T10:00:00.000Z', messages: [] };

  it('come with their lines, and an older platform sends neither', async () => {
    const callLines = [{ callId: CALL.callId, seq: 1, at: '2026-12-30T10:00:02.000Z', speaker: 'voice', text: 'Hello.', messagesBefore: 0 }] as const;
    const read = async (payload: ChatSessionDetail): Promise<unknown> => (await adminOver({ body: { payload, metadata: {} } }).admin.chat({ chatId: 'chat-1' }).resolve()).unwrap();

    expect(await read({ ...chat, calls: [CALL], callLines })).toEqual({ ...chat, calls: [CALL], callLines });
    expect(await read(chat)).toEqual(chat);
  });
});
