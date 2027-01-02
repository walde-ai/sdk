import { describe, expect, it, vi } from 'vitest';

import { WaldeConfigurationError, WaldeStaffAccessError, WaldeStaffNotificationError, WaldeSystemError, WaldeUsageError } from '@/sdk/domain/errors';
import type { WaldeError } from '@/sdk/domain/errors';

import { DeployedStaffNotificationGatewayFactory } from '../deployed-staff-notification-gateway-factory';
import { DeployedTaskAccess } from '../deployed-task-access';
import { HttpStaffNotificationGateway } from '../http-staff-notification-gateway';
import { ENDPOINT, json, network, type Reply, text, unreachable } from './task-call-fixtures';

const INVOCATION = { task: 'check-import', executionId: 'run-1' };
const NOTIFICATION = { title: 'Import stopped', body: 'One column is new.', caseId: null, key: 'key.0' };
const accepted = json(200, { payload: { notificationId: '01JZ8F2M4N6P8Q0R2S4T6V8W0X' } });
const refused = (status: number, reason: string, retryAfterSeconds = 0): Reply => json(status, {
  message: `staff/${reason}: No.`, error: { reason, message: 'No.', retryAfterSeconds },
});

function gateway(replies: readonly Reply[]) {
  const net = network(replies);
  const tokens = { token: vi.fn(async () => 'secret-token'), forget: vi.fn() };
  return { ...net, tokens, staff: new HttpStaffNotificationGateway({ ...net.dependencies, endpoint: ENDPOINT, tokens }, INVOCATION) };
}

async function failureOf(work: Promise<unknown>): Promise<WaldeError> {
  try {
    await work;
  } catch (error) {
    return error as WaldeError;
  }
  throw new Error('it did not fail');
}

describe('HttpStaffNotificationGateway', () => {
  it('names the task, the execution and the token, and neither a site nor a recipient', async () => {
    const { staff, sent } = gateway([accepted]);
    expect(await staff.notify(NOTIFICATION)).toEqual({ notificationId: '01JZ8F2M4N6P8Q0R2S4T6V8W0X' });
    expect(sent.map(({ url, body, headers }) => ({ url, body, headers }))).toEqual([{
      url: `${ENDPOINT}/v1/task/staff/notifications`,
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer secret-token', 'Walde-Task': 'check-import' },
      body: { apiVersion: '2026-12-30', key: 'key.0', title: 'Import stopped', body: 'One column is new.', caseId: null, executionId: 'run-1' },
    }]);
  });

  it('asks again under the same key when nobody answers', async () => {
    const { staff, sent } = gateway([unreachable, text(502, ''), accepted]);
    await staff.notify(NOTIFICATION);
    expect(sent).toHaveLength(3);
    expect(new Set(sent.map(({ init }) => init.body)).size).toBe(1);
  });

  it('says that the outcome is unknown when nobody ever answers', async () => {
    const error = await failureOf(gateway([unreachable, unreachable, unreachable]).staff.notify(NOTIFICATION));
    expect(error).toBeInstanceOf(WaldeSystemError);
    expect(error.message).toBe('Walde did not confirm the notification to its staff: it could not be reached (ECONNRESET). Whether they get it is unknown.');
    expect(JSON.stringify([error.message, error.details])).not.toContain('secret-token');
  });

  it.each([
    [400, 'invalid-notification', 0],
    [404, 'case-not-found', 0],
    [409, 'limit-reached', 3_600],
    [429, 'rate-limited', 42],
  ] as const)('answers the refusal %i %s at once', async (status, reason, retryAfterSeconds) => {
    const { staff, sent } = gateway([refused(status, reason, retryAfterSeconds)]);
    const error = await failureOf(staff.notify(NOTIFICATION));
    expect(error).toBeInstanceOf(WaldeStaffNotificationError);
    expect(error).toMatchObject({ reason, message: 'No.', retryAfterSeconds });
    expect(sent).toHaveLength(1);
  });

  it.each([
    ['a limit of the gateway of AWS', json(429, { message: 'Too Many Requests' }), WaldeStaffNotificationError, 'Walde has too many notifications to its staff at the moment.'],
    ['a task without the grant', json(403, { message: 'staff/grant-missing: The task "check-import" needs it.' }), WaldeStaffAccessError, 'The task "check-import" needs it.'],
    ['a reason that this SDK does not know', refused(409, 'new-reason'), WaldeSystemError, 'No.'],
    ['a platform without the route', json(404, { message: 'Not Found' }), WaldeSystemError, 'Walde answered 404 to the notification to its staff.'],
    ['an answer without an id', json(200, { payload: {} }), WaldeSystemError, 'Walde accepted the notification to its staff, but did not say under which id.'],
  ] as const)('explains %s', async (_, reply, type, message) => {
    const error = await failureOf(gateway([reply]).staff.notify(NOTIFICATION));
    expect(error).toBeInstanceOf(type);
    expect(error.message).toBe(message);
  });

  it('renews a token once, and asks for a push when the platform refuses the second too', async () => {
    const old = json(401, { message: 'task/token-invalid: No.' });
    const { staff, tokens } = gateway([old, old]);
    expect(await failureOf(staff.notify(NOTIFICATION))).toBeInstanceOf(WaldeConfigurationError);
    expect(tokens.forget.mock.calls).toEqual([['secret-token']]);
  });
});

describe('DeployedStaffNotificationGatewayFactory', () => {
  const factory = (environment: Readonly<Record<string, string>>, replies: readonly Reply[] = []) => {
    const net = network(replies);
    const signer = { sign: vi.fn(async () => ({ authorization: 'signed', date: '20261230T100000Z', securityToken: 'session' })) };
    return { ...net, factory: new DeployedStaffNotificationGatewayFactory(new DeployedTaskAccess({ ...net.dependencies, readEnvironment: (name) => environment[name], signer })) };
  };

  it('proves the role of the task, and then notifies', async () => {
    const token = json(200, { payload: { token: 'secret-token', expiresAt: '2026-12-30T10:10:00.000Z' } });
    const { factory: deployed, sent } = factory({ AWS_LAMBDA_FUNCTION_NAME: 'f', WALDE_API_ENDPOINT: ENDPOINT }, [token, accepted]);
    await deployed.create(INVOCATION).notify(NOTIFICATION);
    expect(sent.map(({ url }) => url)).toEqual([`${ENDPOINT}/v1/task/token`, `${ENDPOINT}/v1/task/staff/notifications`]);
  });

  it('refuses on the machine of a developer, and asks for a push without an address', () => {
    expect(() => factory({ AWS_PROFILE: 'work' }).factory.create(INVOCATION)).toThrow(WaldeUsageError);
    expect(() => factory({ WALDE_ACCESS_ID: 'a' }).factory.create(INVOCATION)).toThrow("so this task cannot reach Walde's staff. Push the site again.");
  });
});
