import { WaldeSystemError } from '@/sdk/domain/errors';
import type { WaldeError } from '@/sdk/domain/errors';
import type { ITaskTokenProvider } from '@/sdk/domain/ports/out/task-token-provider';

import type { CallTime } from './call-time';
import { ATTEMPT_PAUSES_MS, postToWalde, type TaskCallDependencies, waited, type WaldeReply } from './post-to-walde';

const UNAUTHORIZED = 401;

export interface TaskCallsDependencies extends TaskCallDependencies {
  /** The API of this Walde environment, as the platform wrote it. */
  readonly endpoint: string;
  readonly tokens: ITaskTokenProvider;
}

export interface TaskCall {
  readonly path: string;
  /** Beside the token. */
  readonly headers: Readonly<Record<string, string>>;
  readonly body: object;
  /** Whether the call runs again when nobody knows if it ran. */
  readonly isRepeated: boolean;
  /** What a reply without a `payload` comes to. */
  readonly failureOf: (reply: WaldeReply) => WaldeError;
  /** Whether the platform refused only for now, and did nothing. */
  readonly isBusy: (failure: WaldeError) => boolean;
}

/**
 * The calls of a task to the platform, with its token. The site comes from
 * the token, so no request names it. No error holds the token.
 */
export class TaskCalls {
  constructor(private readonly dependencies: TaskCallsDependencies, private readonly time: CallTime) {}

  /** The `payload` that the platform answers. */
  async payloadOf(call: TaskCall): Promise<unknown> {
    const { tokens, pause } = this.dependencies;
    const { isRepeated, isBusy, failureOf } = call;
    const body = JSON.stringify(call.body);
    return await this.time.spend(async (signal) => {
      const pauses = ATTEMPT_PAUSES_MS.values();
      let hasRenewed = false;
      for (;;) {
        const token = await this.tokenBefore(signal);
        const reply = await this.send({ call, token, body, signal });
        if (reply.kind === 'answered' && reply.status === 200) {
          return reply.body.payload;
        }
        if (reply.kind === 'answered' && reply.status === UNAUTHORIZED && !hasRenewed) {
          hasRenewed = true;
          tokens.forget(token);
          continue;
        }
        const failure = failureOf(reply);
        const isWorthRepeating = reply.kind === 'unanswered' ? isRepeated : isBusy(failure);
        const next = pauses.next();
        if (!isWorthRepeating || next.done === true || !(await waited(pause(next.value, signal)))) {
          throw failure;
        }
      }
    });
  }

  private async send({ call, token, body, signal }: { readonly call: TaskCall; readonly token: string; readonly body: string; readonly signal: AbortSignal }): Promise<WaldeReply> {
    const { endpoint, fetchImpl, limits } = this.dependencies;
    const headers = { Authorization: `Bearer ${token}`, ...call.headers };
    const reply = await postToWalde({ fetchImpl, limits, url: `${endpoint}${call.path}`, headers, body, signal });
    return reply.kind === 'answered' && reply.status === 200 && reply.body.payload === undefined
      ? { kind: 'unanswered', why: 'its answer could not be read' }
      : reply;
  }

  /** An exchange can belong to another call too, so it goes on when the time of this one is over. */
  private async tokenBefore(signal: AbortSignal): Promise<string> {
    const over = new Promise<never>((_, reject) => {
      const refuse = (): void => reject(new WaldeSystemError('This task could not identify itself to Walde in time, so nothing was read or changed.', undefined));
      if (signal.aborted) {
        refuse();
      } else {
        signal.addEventListener('abort', refuse, { once: true });
      }
    });
    return await Promise.race([this.dependencies.tokens.token(), over]);
  }
}
