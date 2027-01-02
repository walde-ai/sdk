import { WaldeConfigurationError, WaldeStaffAccessError, WaldeStaffNotificationError, WaldeSystemError, isWaldeStaffNotificationErrorReason } from '@/sdk/domain/errors';
import type { WaldeError } from '@/sdk/domain/errors';
import type { IStaffNotificationGateway, SentStaffNotification, StaffNotification, StaffNotificationInvocation } from '@/sdk/domain/ports/out/staff-notification-gateway';

import { CallTime } from './call-time';
import { TASK_CALL_LIMITS, type WaldeReply } from './post-to-walde';
import { TaskCalls, type TaskCallsDependencies } from './task-calls';

/** The version of the request. The platform keeps reading every version that a published SDK writes. */
export const STAFF_NOTIFICATION_API_VERSION = '2026-12-30';

const PATH = '/v1/task/staff/notifications';

const UNAUTHORIZED = 401;
const FORBIDDEN = 403;
const TOO_MANY_REQUESTS = 429;
const PAUSE_OF_THE_GATEWAY_SECONDS = 60;

/** The way to Walde's staff over HTTP, for one notification of a handler. */
export class HttpStaffNotificationGateway implements IStaffNotificationGateway {
  constructor(private readonly dependencies: TaskCallsDependencies, private readonly invocation: StaffNotificationInvocation) {}

  async notify({ key, title, body, caseId }: StaffNotification): Promise<SentStaffNotification> {
    const { now } = this.dependencies;
    const { task, executionId } = this.invocation;
    const calls = new TaskCalls(this.dependencies, new CallTime({ totalMs: TASK_CALL_LIMITS.operationMs, now }));
    const { notificationId } = membersOf(await calls.payloadOf({
      path: PATH,
      headers: { 'Walde-Task': task },
      body: { apiVersion: STAFF_NOTIFICATION_API_VERSION, key, title, body, caseId, executionId },
      // The key makes the second time the first.
      isRepeated: true,
      isBusy: () => false,
      failureOf,
    }));
    if (typeof notificationId !== 'string') {
      throw new WaldeSystemError("Walde accepted the notification to its staff, but did not say under which id.", undefined);
    }
    return { notificationId };
  }
}

function failureOf(reply: WaldeReply): WaldeError {
  if (reply.kind === 'unanswered') {
    return new WaldeSystemError(`Walde did not confirm the notification to its staff: ${reply.why}. Whether they get it is unknown.`, undefined);
  }
  const { status, body } = reply;
  const details = { status };
  const { reason, message, retryAfterSeconds } = membersOf(body.error);
  if (typeof reason === 'string' && typeof message === 'string') {
    return isWaldeStaffNotificationErrorReason(reason)
      ? new WaldeStaffNotificationError(reason, message, { ...details, retryAfterSeconds })
      : new WaldeSystemError(message, undefined, { ...details, reason });
  }
  if (status === UNAUTHORIZED) {
    return new WaldeConfigurationError('This task could not be identified. Push the site again.', details);
  }
  if (status === FORBIDDEN && typeof body.message === 'string') {
    return new WaldeStaffAccessError(body.message.replace(/^staff\/[a-z-]+: /, ''), details);
  }
  if (status === TOO_MANY_REQUESTS) {
    // The gateway before the platform, which counts the calls of all sites together.
    return new WaldeStaffNotificationError('rate-limited', 'Walde has too many notifications to its staff at the moment.', { ...details, retryAfterSeconds: PAUSE_OF_THE_GATEWAY_SECONDS });
  }
  return new WaldeSystemError(`Walde answered ${status} to the notification to its staff.`, undefined, details);
}

function membersOf(value: unknown): Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}
