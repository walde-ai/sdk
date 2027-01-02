import { describe, expect, it, vi } from 'vitest';

import { WaldeConfigurationError, WaldeRunUsageAccessError, WaldeRunUsageError, WaldeSystemError, WaldeUsageError } from '@/sdk/domain/errors';
import type { WaldeError } from '@/sdk/domain/errors';

import { DeployedRunUsageGatewayFactory } from '../deployed-run-usage-gateway-factory';
import { DeployedTaskAccess } from '../deployed-task-access';
import { HttpRunUsageGateway } from '../http-run-usage-gateway';
import { ENDPOINT, json, network, type Reply, text, unreachable } from './task-call-fixtures';

const INVOCATION = { task: 'read-usage' };
const QUERY = { fromDt: '2026-12-28', toDt: '2026-12-28', projectId: '', agentSlug: '', limit: 1_000, cursor: '' };
const RUN = { runId: 'r-1', agentSlug: 'tenant/support', projectId: 'p-1', models: [], computeMinutes: 0, computeMicroCredits: 0, microCredits: 3, isFinal: true };
const PAGE = { fromDt: '2026-12-28', toDt: '2026-12-28', runs: [{ day: '2026-12-28', ...RUN }], nextCursor: 'next' };
const answered = (payload: object): Reply => json(200, { payload: { apiVersion: '2026-12-31', ...payload } });
const refused = (status: number, reason: string, retryAfterSeconds = 0): Reply => json(status, { message: `usage/${reason}: No.`, error: { reason, message: 'No.', retryAfterSeconds } });

function gateway(replies: readonly Reply[]) {
  const net = network(replies);
  const tokens = { token: vi.fn(async () => 'secret-token'), forget: vi.fn() };
  return { ...net, tokens, usage: new HttpRunUsageGateway({ ...net.dependencies, endpoint: ENDPOINT, tokens }, INVOCATION) };
}

async function failureOf(work: Promise<unknown>): Promise<WaldeError> {
  try {
    await work;
  } catch (error) {
    return error as WaldeError;
  }
  throw new Error('it did not fail');
}

describe('HttpRunUsageGateway', () => {
  it('names the task and the token, and no account, and answers without the version', async () => {
    const { usage, sent } = gateway([answered(PAGE), answered(RUN)]);
    expect(await usage.runs(QUERY)).toEqual(PAGE);
    expect(await usage.run('r-1')).toEqual(RUN);
    const common = { url: `${ENDPOINT}/v1/task/usage/operations`, headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer secret-token', 'Walde-Task': 'read-usage' } };
    expect(sent.map(({ url, body, headers }) => ({ url, body, headers }))).toEqual([
      { ...common, body: { apiVersion: '2026-12-31', op: 'list-runs', ...QUERY } },
      { ...common, body: { apiVersion: '2026-12-31', op: 'get-run', runId: 'r-1' } },
    ]);
  });

  it('asks again when nobody answers, and says so when nobody ever does', async () => {
    const { usage, sent } = gateway([unreachable, text(502, ''), answered(PAGE)]);
    await usage.runs(QUERY);
    expect(sent).toHaveLength(3);

    const error = await failureOf(gateway([unreachable, unreachable, unreachable]).usage.runs(QUERY));
    expect(error).toBeInstanceOf(WaldeSystemError);
    expect(error.message).toBe('The usage of runs could not be read: it could not be reached (ECONNRESET).');
    expect(JSON.stringify([error.message, error.details])).not.toContain('secret-token');
  });

  it.each([
    [400, 'invalid-request', 0],
    [400, 'beyond-horizon', 0],
    [400, 'too-many-meters', 0],
    [404, 'run-not-found', 0],
    [429, 'rate-limited', 60],
  ] as const)('answers the refusal %i %s at once', async (status, reason, retryAfterSeconds) => {
    const { usage, sent } = gateway([refused(status, reason, retryAfterSeconds)]);
    const error = await failureOf(usage.run('r-1'));
    expect(error).toBeInstanceOf(WaldeRunUsageError);
    expect(error).toMatchObject({ reason, message: 'No.', retryAfterSeconds });
    expect(sent).toHaveLength(1);
  });

  it.each([
    ['a limit of the gateway of AWS', json(429, { message: 'Too Many Requests' }), WaldeRunUsageError, 'Walde has too many reads of usage at the moment.'],
    ['a task without the grant', json(403, { message: 'usage/grant-missing: The task "read-usage" needs it.' }), WaldeRunUsageAccessError, 'The task "read-usage" needs it.'],
    ['a reason that this SDK does not know', refused(409, 'new-reason'), WaldeSystemError, 'No.'],
    ['a platform without the route', json(404, { message: 'Not Found' }), WaldeSystemError, 'Walde answered 404 to the read of the usage of runs.'],
    ['an answer that is no page', answered({ runs: null }), WaldeSystemError, 'The usage of runs could not be read: this SDK does not understand the answer.'],
  ] as const)('explains %s', async (_, reply, type, message) => {
    const error = await failureOf(gateway([reply]).usage.runs(QUERY));
    expect(error).toBeInstanceOf(type);
    expect(error.message).toBe(message);
  });

  it('renews a token once, and asks for a push when the platform refuses the second too', async () => {
    const old = json(401, { message: 'task/token-invalid: No.' });
    const { usage, tokens } = gateway([old, old]);
    expect(await failureOf(usage.runs(QUERY))).toBeInstanceOf(WaldeConfigurationError);
    expect(tokens.forget.mock.calls).toEqual([['secret-token']]);
  });
});

describe('DeployedRunUsageGatewayFactory', () => {
  const factory = (environment: Readonly<Record<string, string>>, replies: readonly Reply[] = []) => {
    const net = network(replies);
    const signer = { sign: vi.fn(async () => ({ authorization: 'signed', date: '20261230T100000Z', securityToken: 'session' })) };
    return { ...net, factory: new DeployedRunUsageGatewayFactory(new DeployedTaskAccess({ ...net.dependencies, readEnvironment: (name) => environment[name], signer })) };
  };

  it('proves the role of the task, and then reads', async () => {
    const token = json(200, { payload: { token: 'secret-token', expiresAt: '2026-12-30T10:10:00.000Z' } });
    const { factory: deployed, sent } = factory({ AWS_LAMBDA_FUNCTION_NAME: 'f', WALDE_API_ENDPOINT: ENDPOINT }, [token, answered(PAGE)]);
    await deployed.create(INVOCATION).runs(QUERY);
    expect(sent.map(({ url }) => url)).toEqual([`${ENDPOINT}/v1/task/token`, `${ENDPOINT}/v1/task/usage/operations`]);
  });

  it('refuses on the machine of a developer, and asks for a push without an address', () => {
    expect(() => factory({ AWS_PROFILE: 'work' }).factory.create(INVOCATION)).toThrow(WaldeUsageError);
    expect(() => factory({ WALDE_ACCESS_ID: 'a' }).factory.create(INVOCATION)).toThrow('so this task cannot reach the usage of runs. Push the site again.');
  });
});
