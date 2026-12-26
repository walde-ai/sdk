import type { TaskOneCaseOperations, TaskSiteCaseOperations } from '@/sdk/domain/entities/case/task-case-operations';
import { WaldeCaseError, WaldeConfigurationError, WaldeSystemError } from '@/sdk/domain/errors';
import type { WaldeError } from '@/sdk/domain/errors';
import type { CaseUploadTarget, ITaskCaseRepository, TaskCaseInvocation } from '@/sdk/domain/ports/out/task-case-repository';
import type { ITaskTokenProvider } from '@/sdk/domain/ports/out/task-token-provider';
import { caseApiErrorIn, unknownRefusalIn } from '@/sdk/infra/adapters/cases/case-refusal';

import { CallTime } from './call-time';
import { ATTEMPT_PAUSES_MS, postToWalde, type TaskCallDependencies, waited, type WaldeReply } from './post-to-walde';
import { uploadCaseFile } from './upload-case-file';

type OperationName = keyof TaskSiteCaseOperations | keyof TaskOneCaseOperations;

interface OperationRule {
  /** Whether the operation runs again when nobody knows if it ran. */
  readonly isRepeated: boolean;
  readonly isChange: boolean;
}

const READ: OperationRule = { isRepeated: true, isChange: false };
const REPEATED_CHANGE: OperationRule = { isRepeated: true, isChange: true };
const SINGLE_CHANGE: OperationRule = { isRepeated: false, isChange: true };

/** What an operation without an answer comes to. */
const RULES: Readonly<Record<OperationName, OperationRule>> = {
  'list': READ,
  'categories': READ,
  'get': READ,
  'events': READ,
  'files': READ,
  'open-file': READ,
  // It only asks for a place to upload to.
  'start-upload': READ,
  // The platform finds a repeated start by its request id, and the others change nothing the second time.
  'start-execution': REPEATED_CHANGE,
  'edit': REPEATED_CHANGE,
  'set-status': REPEATED_CHANGE,
  'attach-file': REPEATED_CHANGE,
  // Done twice, these leave two entries in the log, or the second is refused because of the first.
  'assign': SINGLE_CHANGE,
  'comment': SINGLE_CHANGE,
  'resolve': SINGLE_CHANGE,
  'reopen': SINGLE_CHANGE,
  'pause': SINGLE_CHANGE,
  'resume': SINGLE_CHANGE,
  'cancel': SINGLE_CHANGE,
  'delete': SINGLE_CHANGE,
};

const UNAUTHORIZED = 401;
const TOO_MANY_REQUESTS = 429;

export interface HttpTaskCaseRepositoryDependencies extends TaskCallDependencies {
  /** The API of this Walde environment, as the platform wrote it. */
  readonly endpoint: string;
  readonly tokens: ITaskTokenProvider;
}

interface Request {
  readonly path: string;
  readonly op: OperationName;
  readonly members: object;
}

/**
 * The cases of the site over HTTP, for one operation of a handler. The site
 * comes from the token, so no request names it. No error holds the token.
 */
export class HttpTaskCaseRepository implements ITaskCaseRepository {
  private readonly time: CallTime;

  constructor(
    private readonly dependencies: HttpTaskCaseRepositoryDependencies,
    private readonly invocation: TaskCaseInvocation,
  ) {
    this.time = new CallTime({ totalMs: dependencies.limits.operationMs, now: dependencies.now });
  }

  async onSite<Op extends keyof TaskSiteCaseOperations>(
    op: Op,
    members: TaskSiteCaseOperations[Op]['members'],
  ): Promise<TaskSiteCaseOperations[Op]['answer']> {
    return (await this.call({ path: '/v1/task/cases/operations', op, members })) as TaskSiteCaseOperations[Op]['answer'];
  }

  async onCase<Op extends keyof TaskOneCaseOperations>(
    address: string,
    op: Op,
    members: TaskOneCaseOperations[Op]['members'],
  ): Promise<TaskOneCaseOperations[Op]['answer']> {
    return (await this.call({ path: `/v1/task/cases/${encodeURIComponent(address)}/operations`, op, members })) as TaskOneCaseOperations[Op]['answer'];
  }

  async upload(target: CaseUploadTarget, file: Blob): Promise<'uploaded' | 'ended'> {
    const { fetchImpl, pause } = this.dependencies;
    return await uploadCaseFile({ fetchImpl, pause, signal: this.invocation.signal }, { target, file });
  }

  /** The `payload` that the platform answers. */
  private async call({ path, op, members }: Request): Promise<unknown> {
    const { tokens, pause } = this.dependencies;
    const body = JSON.stringify({ ...members, op });
    return await this.time.spend(async (signal) => {
      const pauses = ATTEMPT_PAUSES_MS.values();
      let hasRenewed = false;
      for (;;) {
        const token = await this.tokenBefore(signal);
        const reply = await this.send({ path, token, body, signal });
        if (reply.kind === 'answered' && reply.status === 200) {
          return reply.body.payload;
        }
        if (reply.kind === 'answered' && reply.status === UNAUTHORIZED && !hasRenewed) {
          hasRenewed = true;
          tokens.forget(token);
          continue;
        }
        const failure = failureOf(op, reply);
        const isWorthRepeating = reply.kind === 'unanswered' ? RULES[op].isRepeated : isBusy(failure);
        const next = pauses.next();
        if (!isWorthRepeating || next.done === true || !(await waited(pause(next.value, signal)))) {
          throw failure;
        }
      }
    });
  }

  private async send({ path, token, body, signal }: { readonly path: string; readonly token: string; readonly body: string; readonly signal: AbortSignal }): Promise<WaldeReply> {
    const { endpoint, fetchImpl, limits } = this.dependencies;
    const { task, ownCase } = this.invocation;
    const headers = { 'Authorization': `Bearer ${token}`, 'Walde-Task': task, ...(ownCase !== null && { 'Walde-Own-Case': ownCase }) };
    const reply = await postToWalde({ fetchImpl, limits, url: `${endpoint}${path}`, headers, body, signal });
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

function isBusy(failure: WaldeError): boolean {
  return failure instanceof WaldeCaseError && failure.reason === 'busy';
}

function failureOf(op: OperationName, reply: WaldeReply): WaldeError {
  if (reply.kind === 'unanswered') {
    const outcome = RULES[op].isChange ? ' Whether it was done is unknown, so look at the case before you run it again.' : '';
    return new WaldeSystemError(`Walde did not confirm the operation "${op}" on cases: ${reply.why}.${outcome}`, undefined, { operation: op });
  }
  const { status, body } = reply;
  const details = { operation: op, status };
  const message = typeof body.message === 'string' ? body.message : '';
  const refusal = caseApiErrorIn({ message, issues: body.issues, details });
  if (refusal !== null) {
    return refusal;
  }
  if (status === UNAUTHORIZED) {
    return new WaldeConfigurationError('This task could not be identified. Push the site again.', details);
  }
  if (status === TOO_MANY_REQUESTS) {
    // The gateway before the platform, which counts the calls of all sites together.
    return new WaldeCaseError('too-many-requests', 'Walde has too many case calls at the moment. Try again in a minute.', details);
  }
  return unknownRefusalIn(message, details)
    ?? new WaldeSystemError(`Walde answered ${status} to the operation "${op}" on cases.`, undefined, details);
}
