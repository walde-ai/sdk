import { describe, expect, it, vi } from 'vitest';

import { WaldeConfigurationError, WaldeSystemError, WaldeUsageError, WaldeWhatsAppAccessError, WaldeWhatsAppError } from '@/sdk/domain/errors';
import type { WaldeError } from '@/sdk/domain/errors';
import { DeployedTaskAccess } from '../deployed-task-access';
import { DeployedTaskCaseRepositoryFactory } from '../deployed-task-case-repository-factory';
import { DeployedWhatsAppGatewayFactory } from '../deployed-whatsapp-gateway-factory';
import { HttpWhatsAppGateway } from '../http-whatsapp-gateway';
import { ENDPOINT, json, network, type Reply, text, unreachable } from './task-call-fixtures';

const SEND = { number: 'default', to: 'IT.1', content: { kind: 'text', body: 'Yes' }, sendKey: 'key.1' } as const;
const sent200 = json(200, { payload: { messageId: 'wamid.1' } });
const refused = (status: number, reason: string, retryAfterSeconds = 0): Reply => json(status, {
  message: `whatsapp/${reason}: No.`, error: { reason, message: 'No.', retryAfterSeconds },
});

function gateway(replies: readonly Reply[], signal: AbortSignal = new AbortController().signal) {
  const net = network(replies);
  const tokens = { token: vi.fn(async () => 'secret-token'), forget: vi.fn() };
  return { ...net, tokens, whatsapp: new HttpWhatsAppGateway({ ...net.dependencies, endpoint: ENDPOINT, tokens }, { task: 'answer', signal }) };
}

async function failureOf(work: Promise<unknown>): Promise<WaldeError> {
  try {
    await work;
  } catch (error) {
    return error as WaldeError;
  }
  throw new Error('it did not fail');
}

describe('HttpWhatsAppGateway', () => {
  it('names the task, the token and the number, and never the site', async () => {
    const { whatsapp, sent } = gateway([sent200, json(200, { payload: {} })]);
    expect(await whatsapp.send(SEND)).toEqual({ messageId: 'wamid.1' });
    expect(await whatsapp.markRead({ number: 'shop', messageId: 'wamid.9', typing: true })).toBeUndefined();
    const headers = { 'Content-Type': 'application/json', 'Authorization': 'Bearer secret-token', 'Walde-Task': 'answer' };
    const url = `${ENDPOINT}/v1/task/whatsapp/operations`;
    expect(sent.map(({ url: address, body, headers: given }) => ({ url: address, body, headers: given }))).toEqual([
      { url, headers, body: { apiVersion: '2026-12-23', number: 'default', operation: 'send', sendKey: 'key.1', payload: { to: 'IT.1', kind: 'text', body: 'Yes' } } },
      { url, headers, body: { apiVersion: '2026-12-23', number: 'shop', operation: 'mark-read', payload: { messageId: 'wamid.9', typing: true } } },
    ]);
  });

  it('sends again under the same key when nobody answers, and while another attempt is going on', async () => {
    const { whatsapp, sent, pauses } = gateway([unreachable, refused(409, 'in-progress'), sent200]);
    expect(await whatsapp.send(SEND)).toEqual({ messageId: 'wamid.1' });
    expect(new Set(sent.map(({ init }) => init.body)).size).toBe(1);
    expect(pauses).toEqual([500, 1_500]);
  });

  it('says that the outcome is unknown when nobody ever answers', async () => {
    const error = await failureOf(gateway([unreachable, text(502, ''), unreachable]).whatsapp.send(SEND));
    expect(error).toBeInstanceOf(WaldeSystemError);
    expect(error.message).toBe('Walde did not confirm the operation "send" on WhatsApp: it could not be reached (ECONNRESET). Whether the message was sent is unknown.');
    expect(JSON.stringify([error.message, error.details])).not.toContain('secret-token');
  });

  it('gives up on an attempt that stays without a result, so that the task runs again', async () => {
    const error = await failureOf(gateway([1, 2, 3].map(() => refused(409, 'in-progress'))).whatsapp.send(SEND));
    expect(error).toBeInstanceOf(WaldeSystemError);
    expect(error.message).toBe('No.');
  });

  it('answers a refusal at once, with its reason and when to try again', async () => {
    const { whatsapp, sent } = gateway([refused(429, 'rate-limited', 6)]);
    const error = await failureOf(whatsapp.send(SEND)) as WaldeWhatsAppError;
    expect(error).toBeInstanceOf(WaldeWhatsAppError);
    expect({ reason: error.reason, message: error.message, retryAfterSeconds: error.retryAfterSeconds }).toEqual({ reason: 'rate-limited', message: 'No.', retryAfterSeconds: 6 });
    expect(sent).toHaveLength(1);
    expect((await failureOf(gateway([refused(409, 'window-closed')]).whatsapp.send(SEND)) as WaldeWhatsAppError).retryAfterSeconds).toBe(0);
  });

  it.each([
    ['a limit of the gateway of AWS', json(429, { message: 'Too Many Requests' }), WaldeWhatsAppError, 'Walde has too many WhatsApp calls at the moment.'],
    ['a task without the grant', json(403, { message: 'whatsapp/grant-missing: The task "answer" needs it.' }), WaldeWhatsAppAccessError, 'The task "answer" needs it.'],
    ['a reason that this SDK does not know', refused(409, 'new-reason'), WaldeSystemError, 'No.'],
    ['a platform without the route', json(404, { message: 'Not Found' }), WaldeSystemError, 'Walde answered 404 to the operation "send" on WhatsApp.'],
    ['an answer without an id', json(200, { payload: {} }), WaldeSystemError, 'WhatsApp accepted the message, but Walde did not say under which id.'],
  ] as const)('explains %s', async (_, reply, type, message) => {
    const error = await failureOf(gateway([reply]).whatsapp.send(SEND));
    expect(error).toBeInstanceOf(type);
    expect(error.message).toBe(message);
  });

  it('renews a token once, and asks for a push when the platform refuses the second too', async () => {
    const old = json(401, { message: 'task/token-invalid: No.' });
    const { whatsapp, tokens } = gateway([old, old]);
    const error = await failureOf(whatsapp.send(SEND));
    expect(error).toBeInstanceOf(WaldeConfigurationError);
    expect(tokens.forget.mock.calls).toEqual([['secret-token']]);
  });

  describe('a file', () => {
    const where = json(200, { payload: { url: 'https://files.example/a?signature=secret', mimeType: 'image/jpeg' } });
    const media = { number: 'default', mediaId: '99' };

    it('comes from the storage, without the token of the task', async () => {
      const { whatsapp, sent } = gateway([where, () => new Response(new Uint8Array([1, 2]))]);
      expect(await whatsapp.fetchMedia(media)).toEqual({ bytes: new Uint8Array([1, 2]), mimeType: 'image/jpeg' });
      expect(sent[0].body).toMatchObject({ operation: 'fetch-media', payload: { mediaId: '99' } });
      expect(sent[1].url).toBe('https://files.example/a?signature=secret');
      expect(sent[1].init.headers).toBeUndefined();
    });

    it('that cannot be downloaded says why, and never where it is', async () => {
      const over = new AbortController();
      over.abort();
      const failures = [
        await failureOf(gateway([where, text(403, '')]).whatsapp.fetchMedia(media)),
        await failureOf(gateway([where, unreachable]).whatsapp.fetchMedia(media)),
        await failureOf(gateway([where, unreachable], over.signal).whatsapp.fetchMedia(media)),
      ];
      expect(failures.map(({ message }) => message)).toEqual([
        'The file could not be downloaded: the storage answered 403.',
        'The file could not be downloaded: the storage did not answer.',
        'The file could not be downloaded: the time of the task was over.',
      ]);
      expect(JSON.stringify(failures.map(({ details, cause }) => [details, cause]))).not.toContain('secret');
    });
  });
});

describe('DeployedWhatsAppGatewayFactory', () => {
  const invocation = { task: 'answer', signal: new AbortController().signal };
  const access = (environment: Readonly<Record<string, string>>, replies: readonly Reply[] = []) => {
    const net = network(replies);
    const sign = vi.fn(async () => ({ authorization: 'signed', date: '20261224T100000Z', securityToken: 'session' }));
    return { ...net, sign, access: new DeployedTaskAccess({ ...net.dependencies, readEnvironment: (name) => environment[name], signer: { sign } }) };
  };

  it('uses the token that the cases use', async () => {
    const token = json(200, { payload: { token: 'secret-token', expiresAt: '2026-12-24T10:10:00.000Z' } });
    const deployed = access({ AWS_LAMBDA_FUNCTION_NAME: 'f', WALDE_API_ENDPOINT: ENDPOINT }, [token, json(200, { payload: {} }), sent200]);
    await new DeployedTaskCaseRepositoryFactory(deployed.access).create({ ...invocation, ownCase: null }).onSite('list', {});
    await new DeployedWhatsAppGatewayFactory(deployed.access).create(invocation).send(SEND);
    expect(deployed.sign).toHaveBeenCalledTimes(1);
  });

  it('refuses on the machine of a developer, and asks for a push without an address', () => {
    const local = access({ AWS_PROFILE: 'work' });
    expect(() => new DeployedWhatsAppGatewayFactory(local.access).create(invocation)).toThrow(WaldeUsageError);
    expect(local.sign).not.toHaveBeenCalled();
    expect(() => new DeployedWhatsAppGatewayFactory(access({ WALDE_ACCESS_ID: 'a' }).access).create(invocation)).toThrow('so this task cannot reach WhatsApp. Push the site again.');
  });
});
