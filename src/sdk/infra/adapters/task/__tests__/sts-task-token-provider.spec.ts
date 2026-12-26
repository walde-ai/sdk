import { describe, expect, it, vi } from 'vitest';

import { WaldeConfigurationError, WaldeSystemError } from '@/sdk/domain/errors';
import type { TaskIdentityRequest } from '../sts-task-identity-signer';
import { StsTaskTokenProvider } from '../sts-task-token-provider';
import { ENDPOINT, json, network, type Reply, silent, text, unreachable } from './task-call-fixtures';

const IDENTITY = { authorization: 'AWS4-HMAC-SHA256 the-signature', date: '20261224T100000Z', securityToken: 'the-session-token' };
/** Ten minutes after the clock of the fixtures starts. */
const token = (name: string, expiresAt = '2026-12-24T10:10:00.000Z'): Reply => json(200, { payload: { token: name, expiresAt } });

function provider(replies: readonly Reply[], limits = {}) {
  const net = network(replies, limits);
  const sign = vi.fn(async (_: TaskIdentityRequest) => IDENTITY);
  return { ...net, sign, tokens: new StsTaskTokenProvider({ ...net.dependencies, endpoint: ENDPOINT, signer: { sign } }) };
}

describe('StsTaskTokenProvider', () => {
  it('exchanges a request that it signed for this environment and did not send', async () => {
    const { tokens, sign, sent } = provider([token('one')]);
    expect(await tokens.token()).toBe('one');
    expect(sign.mock.calls).toEqual([[{ audience: ENDPOINT, signedAt: new Date('2026-12-24T10:00:00.000Z') }]]);
    expect(sent).toMatchObject([{ url: `${ENDPOINT}/v1/task/token`, body: IDENTITY }]);
  });

  it('keeps the token until less than a minute of it is left', async () => {
    const { tokens, sent, clock } = provider([token('one'), token('two', '2026-12-24T10:20:00.000Z')]);
    await tokens.token();
    clock.ms = Date.parse('2026-12-24T10:09:00.000Z');
    expect(await tokens.token()).toBe('one');
    clock.ms += 1;
    expect(await tokens.token()).toBe('two');
    expect(sent).toHaveLength(2);
  });

  it('exchanges once for calls at the same time, and hands all of them the failure of one', async () => {
    const together = provider([token('one')]);
    expect(await Promise.all([together.tokens.token(), together.tokens.token(), together.tokens.token()])).toEqual(['one', 'one', 'one']);
    expect(together.sent).toHaveLength(1);

    const refused = provider([json(401, { message: 'task/not-recognized: No.' }), token('later')]);
    const answers = await Promise.allSettled([refused.tokens.token(), refused.tokens.token()]);
    expect(answers.map(({ status }) => status)).toEqual(['rejected', 'rejected']);
    // The failure is not kept: the next call asks again.
    expect(await refused.tokens.token()).toBe('later');
  });

  it('forgets a token that the platform no longer takes, and no newer one', async () => {
    const { tokens } = provider([token('one'), token('two')]);
    await tokens.token();
    tokens.forget('one');
    expect(await tokens.token()).toBe('two');
    tokens.forget('one');
    expect(await tokens.token()).toBe('two');
  });

  it.each<[string, Reply]>([
    ['a broken connection', unreachable],
    ['STS being away', json(503, { message: 'task/identity-unavailable: Try again.' })],
    ['too many requests', json(429, { message: 'Too Many Requests' })],
  ])('tries three times after %s, with a new signature each time', async (_, failure) => {
    const { tokens, sign, pauses } = provider([failure, failure, token('one')]);
    expect(await tokens.token()).toBe('one');
    expect(pauses).toEqual([500, 1_500]);
    expect(sign).toHaveBeenCalledTimes(3);
  });

  const newRole = json(401, { message: 'task/not-yet-known: AWS does not know the role of this task yet. Try again.' });

  it('waits longer for AWS to learn of a new role, with a new signature each time', async () => {
    const { tokens, sign, pauses } = provider([newRole, newRole, newRole, newRole, newRole, token('one')]);
    expect(await tokens.token()).toBe('one');
    expect(pauses).toEqual([500, 1_500, 3_000, 5_000, 5_000]);
    expect(sign).toHaveBeenCalledTimes(6);
  });

  it('says to run it again when AWS does not learn of the role in that time', async () => {
    const { tokens, left } = provider([newRole, newRole, newRole, newRole, newRole, newRole]);
    const failure = tokens.token();
    await expect(failure).rejects.toBeInstanceOf(WaldeSystemError);
    await expect(failure).rejects.toThrow('AWS does not know the role of this task yet, so nothing was read or changed. Run it again in a minute, and push the site again if that does not help.');
    expect(left()).toBe(0);
  });

  it.each<[string, readonly Reply[], object, string]>([
    ['it is away for long', [unreachable, unreachable, unreachable], {}, 'it could not be reached (ECONNRESET)'],
    ['it has too many requests for long', [text(429, ''), text(429, ''), text(429, '')], {}, 'it has too many requests at the moment'],
    ['the time of the exchange is over', [silent], { operationMs: 5 }, 'it did not answer in time'],
    ['its answer holds no token', [json(200, { payload: { expiresAt: '2026-12-24T10:10:00.000Z' } })], {}, 'it answered 200'],
    ['its answer holds no time', [json(200, { payload: { token: 'one' } })], {}, 'it answered 200'],
    ['it does not know the route', [json(404, { message: 'Not Found' })], {}, 'it answered 404'],
  ])('says that nothing was changed when %s', async (_, replies, limits, why) => {
    const { tokens, left } = provider(replies, limits);
    const failure = tokens.token();
    await expect(failure).rejects.toBeInstanceOf(WaldeSystemError);
    await expect(failure).rejects.toThrow(`This task could not identify itself to Walde, so nothing was read or changed: ${why}.`);
    expect(left()).toBe(0);
  });

  it('asks for a push when the platform does not recognize the task, and does not try again', async () => {
    const { tokens, sent } = provider([json(401, { message: 'task/not-recognized: No.' })]);
    const failure = tokens.token();
    await expect(failure).rejects.toBeInstanceOf(WaldeConfigurationError);
    await expect(failure).rejects.toThrow('This task could not be identified. Push the site again.');
    expect(sent).toHaveLength(1);
  });
});
