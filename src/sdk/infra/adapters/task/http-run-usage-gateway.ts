import type { RunUsage, RunUsagePage, RunUsageQuery } from '@/sdk/domain/entities/run-usage';
import { WaldeConfigurationError, WaldeRunUsageAccessError, WaldeRunUsageError, WaldeSystemError, isWaldeRunUsageErrorReason } from '@/sdk/domain/errors';
import type { WaldeError } from '@/sdk/domain/errors';
import type { IRunUsageGateway, RunUsageInvocation } from '@/sdk/domain/ports/out/run-usage-gateway';

import { CallTime } from './call-time';
import type { TaskCallLimits, WaldeReply } from './post-to-walde';
import { TaskCalls, type TaskCallsDependencies } from './task-calls';

/** The version of the request. The platform keeps reading every version that a published SDK writes. */
export const RUN_USAGE_API_VERSION = '2026-12-31';

/** A day with many runs takes the platform some seconds. It answers within 29, so a second attempt has its time too. */
export const RUN_USAGE_CALL_LIMITS: TaskCallLimits = Object.freeze({ requestMs: 30_000, operationMs: 65_000 });

const PATH = '/v1/task/usage/operations';

const UNAUTHORIZED = 401;
const FORBIDDEN = 403;
const TOO_MANY_REQUESTS = 429;
const PAUSE_OF_THE_GATEWAY_SECONDS = 60;

type Members = Readonly<Record<string, unknown>>;

/** The usage of runs over HTTP, for one read of a handler. */
export class HttpRunUsageGateway implements IRunUsageGateway {
  constructor(private readonly dependencies: TaskCallsDependencies, private readonly invocation: RunUsageInvocation) {}

  async runs({ fromDt, toDt, projectId, agentSlug, limit, cursor }: Required<RunUsageQuery>): Promise<RunUsagePage> {
    const page = await this.read({ op: 'list-runs', fromDt, toDt, projectId, agentSlug, limit, cursor });
    if (!Array.isArray(page.runs) || typeof page.nextCursor !== 'string') {
      throw unreadable();
    }
    return page as unknown as RunUsagePage;
  }

  async run(runId: string): Promise<RunUsage> {
    const run = await this.read({ op: 'get-run', runId });
    if (typeof run.runId !== 'string') {
      throw unreadable();
    }
    return run as unknown as RunUsage;
  }

  /** The answer without the version that it was written in. */
  private async read(operation: object): Promise<Members> {
    const time = new CallTime({ totalMs: RUN_USAGE_CALL_LIMITS.operationMs, now: this.dependencies.now });
    const calls = new TaskCalls({ ...this.dependencies, limits: RUN_USAGE_CALL_LIMITS }, time);
    const { apiVersion: _apiVersion, ...answer } = membersOf(await calls.payloadOf({
      path: PATH,
      headers: { 'Walde-Task': this.invocation.task },
      body: { apiVersion: RUN_USAGE_API_VERSION, ...operation },
      // A read changes nothing.
      isRepeated: true,
      isBusy: () => false,
      failureOf,
    }));
    return answer;
  }
}

function failureOf(reply: WaldeReply): WaldeError {
  if (reply.kind === 'unanswered') {
    return new WaldeSystemError(`The usage of runs could not be read: ${reply.why}.`, undefined);
  }
  const { status, body } = reply;
  const details = { status };
  const { reason, message, retryAfterSeconds } = membersOf(body.error);
  if (typeof reason === 'string' && typeof message === 'string') {
    return isWaldeRunUsageErrorReason(reason)
      ? new WaldeRunUsageError(reason, message, { ...details, retryAfterSeconds })
      : new WaldeSystemError(message, undefined, { ...details, reason });
  }
  if (status === UNAUTHORIZED) {
    return new WaldeConfigurationError('This task could not be identified. Push the site again.', details);
  }
  if (status === FORBIDDEN && typeof body.message === 'string') {
    return new WaldeRunUsageAccessError(body.message.replace(/^usage\/[a-z-]+: /, ''), details);
  }
  if (status === TOO_MANY_REQUESTS) {
    // The gateway before the platform, which counts the calls of all sites together.
    return new WaldeRunUsageError('rate-limited', 'Walde has too many reads of usage at the moment.', { ...details, retryAfterSeconds: PAUSE_OF_THE_GATEWAY_SECONDS });
  }
  return new WaldeSystemError(`Walde answered ${status} to the read of the usage of runs.`, undefined, details);
}

function unreadable(): WaldeSystemError {
  return new WaldeSystemError('The usage of runs could not be read: this SDK does not understand the answer.', undefined);
}

function membersOf(value: unknown): Members {
  return typeof value === 'object' && value !== null ? (value as Members) : {};
}
