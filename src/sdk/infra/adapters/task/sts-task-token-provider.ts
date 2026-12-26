import { WaldeConfigurationError, WaldeSystemError } from '@/sdk/domain/errors';
import type { ITaskTokenProvider } from '@/sdk/domain/ports/out/task-token-provider';

import { CallTime } from './call-time';
import { ATTEMPT_PAUSES_MS, postToWalde, type TaskCallDependencies, waited } from './post-to-walde';
import type { ITaskIdentitySigner } from './sts-task-identity-signer';

/** A token with less time left than this is replaced before it is used. */
const MIN_REMAINING_MS = 60_000;

/**
 * The pauses while AWS does not know the role of this task yet, as after a
 * push that gave the task a new one. They are longer than those of a busy
 * platform, and fit into the time of one operation.
 */
export const NEW_ROLE_PAUSES_MS: readonly number[] = [500, 1_500, 3_000, 5_000, 5_000];

const NOT_RECOGNIZED = 401;
/** What the platform answers for it, beside the same status for a task that it refuses for good. */
const NOT_YET_KNOWN = /^task\/not-yet-known: /;
const TOO_MANY_REQUESTS = 429;

interface TaskToken {
  readonly token: string;
  readonly expiresAtMs: number;
}

type Attempt =
  | { readonly kind: 'issued'; readonly token: TaskToken }
  | { readonly kind: 'unknown-role' }
  /** @property why Walde gave no token this time. */
  | { readonly kind: 'unanswered'; readonly why: string };

export interface StsTaskTokenProviderDependencies extends TaskCallDependencies {
  /** The API of this Walde environment, as the platform wrote it. */
  readonly endpoint: string;
  readonly signer: ITaskIdentitySigner;
}

/**
 * Exchanges the proof of who the running code is for a token of the
 * platform: a request to STS that is signed with the keys of the role and
 * that the platform sends. It keeps the token for the life of the process.
 */
export class StsTaskTokenProvider implements ITaskTokenProvider {
  private current: TaskToken | null = null;
  private pending: Promise<TaskToken> | null = null;

  constructor(private readonly dependencies: StsTaskTokenProviderDependencies) {}

  async token(): Promise<string> {
    if (this.current !== null && this.current.expiresAtMs - this.dependencies.now().getTime() >= MIN_REMAINING_MS) {
      return this.current.token;
    }
    this.pending ??= this.exchange();
    const { pending } = this;
    try {
      this.current = await pending;
      return this.current.token;
    } finally {
      if (this.pending === pending) {
        this.pending = null;
      }
    }
  }

  forget(token: string): void {
    if (this.current?.token === token) {
      this.current = null;
    }
  }

  private async exchange(): Promise<TaskToken> {
    const { limits, now, pause } = this.dependencies;
    return await new CallTime({ totalMs: limits.operationMs, now }).spend(async (signal) => {
      const pauses = { 'unanswered': ATTEMPT_PAUSES_MS.values(), 'unknown-role': NEW_ROLE_PAUSES_MS.values() };
      for (;;) {
        const attempt = await this.attempt(signal);
        if (attempt.kind === 'issued') {
          return attempt.token;
        }
        const next = pauses[attempt.kind].next();
        if (next.done === true || !(await waited(pause(next.value, signal)))) {
          throw failureOf(attempt);
        }
      }
    });
  }

  /** Signs anew each time, because a proof is good for five minutes and the keys can have changed. */
  private async attempt(signal: AbortSignal): Promise<Attempt> {
    const { endpoint, signer, now, fetchImpl, limits } = this.dependencies;
    const identity = await signer.sign({ audience: endpoint, signedAt: now() });
    const reply = await postToWalde({ fetchImpl, limits, url: `${endpoint}/v1/task/token`, headers: {}, body: JSON.stringify(identity), signal });
    if (reply.kind === 'unanswered') {
      return reply;
    }
    if (reply.status === NOT_RECOGNIZED && typeof reply.body.message === 'string' && NOT_YET_KNOWN.test(reply.body.message)) {
      return { kind: 'unknown-role' };
    }
    if (reply.status === NOT_RECOGNIZED) {
      throw new WaldeConfigurationError('This task could not be identified. Push the site again.', { status: reply.status });
    }
    const token = reply.status === 200 ? tokenIn(reply.body.payload) : null;
    if (token !== null) {
      return { kind: 'issued', token };
    }
    if (reply.status !== TOO_MANY_REQUESTS) {
      throw new WaldeSystemError(`This task could not identify itself to Walde, so nothing was read or changed: it answered ${reply.status}.`, undefined, { status: reply.status });
    }
    return { kind: 'unanswered', why: 'it has too many requests at the moment' };
  }
}

function failureOf(attempt: Exclude<Attempt, { readonly kind: 'issued' }>): WaldeSystemError {
  return attempt.kind === 'unknown-role'
    ? new WaldeSystemError('AWS does not know the role of this task yet, so nothing was read or changed. Run it again in a minute, and push the site again if that does not help.', undefined)
    : new WaldeSystemError(`This task could not identify itself to Walde, so nothing was read or changed: ${attempt.why}.`, undefined);
}

function tokenIn(payload: unknown): TaskToken | null {
  const { token, expiresAt } = (payload ?? {}) as { readonly token?: unknown; readonly expiresAt?: unknown };
  const expiresAtMs = typeof expiresAt === 'string' ? Date.parse(expiresAt) : Number.NaN;
  return typeof token === 'string' && token !== '' && !Number.isNaN(expiresAtMs) ? { token, expiresAtMs } : null;
}
