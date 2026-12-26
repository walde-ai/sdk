import { createHash } from 'node:crypto';

import { STEP_CONTRACT_VERSION } from '@/sdk/contracts/workflow-step/v1/step-contract-version';
import { STEP_INVOCATION_MARKER, type StepCallbackV1, type StepCaseFilesV1, type StepInputV1, type StepInvocationV1, type StepOutputUploadV1 } from '@/sdk/contracts/workflow-step/v1/step-invocation-v1';
import type { StepErrorV1, StepOutputV1, StepResultV1 } from '@/sdk/contracts/workflow-step/v1/step-result-v1';
import type { CollectedCasePosts } from '@/sdk/domain/entities/case/step-post';
import { formatIssueList } from '@/sdk/domain/entities/input-issues';
import { MAX_INLINE_STEP_PAYLOAD_BYTES, MAX_STEP_ERROR_MESSAGE_CHARS, MAX_STEP_OUTPUT_BYTES } from '@/sdk/domain/entities/step-limits';
import { stepOutputJson } from '@/sdk/domain/entities/step-output-json';
import { stepTimeoutFrom, stepTimeoutMessage, type StepTimeout } from '@/sdk/domain/entities/step-timeout';
import type { TaskInvocationEvent, WorkflowStepTriggerSource } from '@/sdk/domain/entities/task-invocation';
import type { UnsuccessfulTaskOutcome } from '@/sdk/domain/entities/task-outcome';
import { refusedOutputMessage } from '@/sdk/domain/entities/task-output';
import { thrownText } from '@/sdk/domain/entities/thrown-error';
import type { HandlerRun, IInvocationAdapter, InvocationCompletionParams, InvocationDecodeResult } from '@/sdk/domain/ports/in/invocation-adapter';
import type { TaskHostContext } from '@/sdk/domain/ports/in/task-host-context';
import type { IStepPayloadTransport } from '@/sdk/domain/ports/out/step-payload-transport';

import { hostStopsAt } from './run-signal';

/** The engine refuses a result without the names of its log, so a host that does not know one gets this. */
const UNKNOWN_PLACE = 'unknown';

/** What a transfer leaves of the time before Lambda stops the function, so that the result still gets out. */
const ANSWER_RESERVE_MS = 250;

/** What the result of an attempt needs of its message. */
export interface StepCompletionMeta {
  readonly attemptId: string;
  readonly outputUpload: StepOutputUploadV1;
  /** Absent when the step has no timeout. */
  readonly timeout?: StepTimeout;
}

type StepCompletionParams = InvocationCompletionParams<WorkflowStepTriggerSource, StepCompletionMeta>;

/** An attempt, and where and when it ran. */
export interface StepAttemptRun {
  readonly attemptId: string;
  readonly host?: TaskHostContext;
  /** Absent when the handler did not run. */
  readonly handlerRun?: HandlerRun;
}

/** Whether an event is the message of a step. API Gateway and SQS never set the member, and a caller controls only the body. */
export function isStepInvocation(rawEvent: unknown): rawEvent is StepInvocationV1 {
  return typeof rawEvent === 'object' && rawEvent !== null
    && (rawEvent as Partial<StepInvocationV1>).waldeInvocation === STEP_INVOCATION_MARKER;
}

/** An outcome that is not a success, and what says whether the time was the cause of it. */
export interface UnsuccessfulStep {
  readonly outcome: UnsuccessfulTaskOutcome;
  /** Absent when the handler did not run. */
  readonly handlerRun?: HandlerRun;
  /** Absent when the step has no timeout. */
  readonly timeout?: StepTimeout;
}

/** What the engine reads of an outcome that is not a success. */
export function stepErrorOf({ outcome, handlerRun, timeout }: UnsuccessfulStep): StepErrorV1 {
  switch (outcome.kind) {
    case 'failed':
      // A handler that fails once its time is over does so because it was told to stop.
      if (handlerRun !== undefined && timeout !== undefined && Date.parse(handlerRun.endedAt) >= timeout.endsAt) {
        return { code: 'step-timeout', message: stepTimeoutMessage(timeout) };
      }
      if (handlerRun?.timedOut === true) {
        return { code: 'task-timeout', message: outcome.message };
      }
      return { code: outcome.reason === 'invalid-output' ? 'invalid-output' : 'handler-error', message: outcome.message };
    case 'forbidden':
      return { code: 'handler-error', message: outcome.message };
    case 'rejected':
      return outcome.reason === 'not-started'
        ? { code: 'task-not-started', message: outcome.message }
        : { code: 'invalid-input', message: `The task refused the step's input: ${formatIssueList(outcome.issues)}.` };
    case 'misconfigured':
    case 'unauthenticated':
      return { code: 'misconfigured', message: outcome.message };
  }
}

export function failedStepResult(input: { readonly run: StepAttemptRun; readonly error: StepErrorV1 }): StepResultV1 {
  const { code, message } = input.error;
  return { ...membersOf(input.run), outcome: 'failed', output: null, error: { code, message: cutMessage(message) } };
}

/**
 * The adapter of a step of a workflow. It answers every outcome of the task
 * as a `StepResultV1` and does not throw for one, so an error of the function
 * always means that the runtime could not finish.
 */
export class WorkflowStepInvocationAdapter implements IInvocationAdapter<WorkflowStepTriggerSource, Promise<StepResultV1>, StepCompletionMeta> {
  readonly triggerKind = 'workflow-step' as const;

  constructor(private readonly payloads: IStepPayloadTransport) {}

  canHandle(rawEvent: unknown): boolean {
    return isStepInvocation(rawEvent);
  }

  async decode(rawEvent: unknown, host?: TaskHostContext): Promise<InvocationDecodeResult<WorkflowStepTriggerSource, StepCompletionMeta>> {
    const invocation = rawEvent as StepInvocationV1;
    const timeout = timeoutOf(invocation);
    const event = eventOf({ invocation, endsAt: Math.min(timeout?.endsAt ?? Infinity, hostStopsAt(host)) });
    const members = {
      taskName: invocation.task.name,
      completionMeta: { attemptId: invocation.attemptId, outputUpload: invocation.outputUpload, timeout },
    };
    let text: string | null;
    try {
      text = await this.storedTextOf(invocation.input, host);
    } catch (error) {
      const message = `The task could not be started: the step's input could not be read, because ${thrownText(error)}.`;
      return { ok: false, event, rejection: { reason: 'not-started', message }, ...members };
    }
    const input: unknown = invocation.input.kind === 'inline' ? invocation.input.value : JSON.parse(text as string);
    return {
      ok: true, invocation: { event, input }, stepTimeout: timeout, completionToken: callbackOf(invocation), caseFiles: caseFilesOf(invocation), ...members,
    };
  }

  async complete(params: StepCompletionParams): Promise<StepResultV1> {
    const { outcome, completionMeta, host, handlerRun } = params;
    const run: StepAttemptRun = { attemptId: completionMeta.attemptId, host, handlerRun };
    if (outcome.kind !== 'succeeded') {
      return failedStepResult({ run, error: stepErrorOf({ outcome, handlerRun, timeout: completionMeta.timeout }) });
    }
    const written = await this.write(outcome.output, params);
    return written.ok
      ? { ...membersOf(run), outcome: 'succeeded', output: written.output, error: null }
      : failedStepResult({ run, error: written.error });
  }

  private async storedTextOf(input: StepInputV1, host: TaskHostContext | undefined): Promise<string | null> {
    if (input.kind === 'inline') {
      return null;
    }
    const { url, sha256, bytes } = input;
    return await this.payloads.download({ url, sha256, bytes, until: transferLimitOf(host) });
  }

  /**
   * The output as the result carries it: itself, or by its hash once it is
   * uploaded. It is uploaded when it and the posts together are larger than an
   * output in a message may be, so that posts do not make the message larger.
   */
  private async write(
    output: unknown,
    params: StepCompletionParams,
  ): Promise<{ readonly ok: true; readonly output: StepOutputV1 } | { readonly ok: false; readonly error: StepErrorV1 }> {
    const json = stepOutputJson(output);
    if (!json.ok) {
      return { ok: false, error: { code: 'invalid-output', message: refusedOutputMessage([json.issue]) } };
    }
    const { body } = json;
    const bytes = Buffer.byteLength(body, 'utf8');
    if (bytes > MAX_STEP_OUTPUT_BYTES) {
      const message = `The step returned ${bytes} bytes, exceeding the limit of ${MAX_STEP_OUTPUT_BYTES}.`;
      return { ok: false, error: { code: 'output-too-large', message } };
    }
    const { posts, droppedPosts } = postsOf(params.handlerRun);
    if (bytes + bytesOfList(posts) + bytesOfList(droppedPosts) <= MAX_INLINE_STEP_PAYLOAD_BYTES) {
      return { ok: true, output: { kind: 'inline', value: output } };
    }
    const sha256 = createHash('sha256').update(body).digest('hex');
    try {
      const form = params.host?.fetchOutputForm === undefined ? params.completionMeta.outputUpload : await params.host.fetchOutputForm();
      await this.payloads.upload({ form, sha256, body, until: transferLimitOf(params.host) });
    } catch (error) {
      params.logger?.error('Task output lost', { errorId: params.event.id, errorMessage: thrownText(error), outputBytes: bytes });
      return { ok: false, error: { code: 'output-lost', message: 'The step finished, but its output could not be stored.' } };
    }
    return { ok: true, output: { kind: 'stored', sha256, bytes } };
  }
}

/** What a callback step passes on. An engine from before callback steps does not send the member. */
function callbackOf({ callback }: Partial<StepInvocationV1>): StepCallbackV1 | undefined {
  return callback ?? undefined;
}

/** Where the step asks for the files of its case. An engine from before the posts does not send the member. */
function caseFilesOf({ caseFiles }: StepInvocationV1): StepCaseFilesV1 | undefined {
  return caseFiles;
}

/** The timeout of the step, counted from now. An engine from before timeouts does not send the member. */
function timeoutOf({ timeoutSeconds }: Partial<StepInvocationV1>): StepTimeout | undefined {
  return timeoutSeconds === undefined || timeoutSeconds === null ? undefined : stepTimeoutFrom({ seconds: timeoutSeconds, receivedAt: Date.now() });
}

/**
 * The cause a handler reads. The runtime logs it, so it holds no input and no
 * URL. `endsAt` is when the step's timeout or the host ends the attempt,
 * which the source names when it comes before the deadline of the engine.
 */
function eventOf({ invocation, endsAt }: { readonly invocation: StepInvocationV1; readonly endsAt: number }): TaskInvocationEvent<WorkflowStepTriggerSource> {
  return Object.freeze({
    id: invocation.eventId,
    occurredAt: invocation.scheduledAt,
    source: Object.freeze({
      kind: 'workflow-step' as const,
      executionId: invocation.executionId,
      workflow: invocation.workflow,
      version: String(invocation.workflowVersion),
      step: invocation.step,
      iteration: invocation.iteration,
      attempt: invocation.attempt,
      deadline: endsAt < Date.parse(invocation.deadline) ? new Date(endsAt).toISOString() : invocation.deadline,
      caseId: invocation.case.id,
      caseReference: invocation.case.reference,
    }),
  });
}

/** The members that a success and a failure share. */
function membersOf(run: StepAttemptRun): Omit<StepResultV1, 'outcome' | 'output' | 'error'> {
  const { attemptId, host, handlerRun } = run;
  return {
    apiVersion: STEP_CONTRACT_VERSION,
    attemptId,
    ...postsOf(handlerRun),
    startedAt: handlerRun === undefined ? null : handlerRun.startedAt,
    endedAt: handlerRun === undefined ? new Date().toISOString() : handlerRun.endedAt,
    runtime: { kind: host?.stopSignal === undefined ? 'lambda' : 'container', name: placeOf(host?.functionName) },
    logs: { group: placeOf(host?.logGroupName), stream: placeOf(host?.logStreamName), requestId: placeOf(host?.awsRequestId) },
  };
}

const NO_POSTS: CollectedCasePosts = { posts: [], droppedPosts: [] };

function postsOf(handlerRun: HandlerRun | undefined): CollectedCasePosts {
  return handlerRun === undefined ? NO_POSTS : handlerRun.casePosts;
}

/** What a list adds to the message. An empty one is part of every message. */
function bytesOfList(list: readonly unknown[]): number {
  return list.length === 0 ? 0 : Buffer.byteLength(JSON.stringify(list), 'utf8');
}

function placeOf(name: string | null | undefined): string {
  return name === undefined || name === null || name === '' ? UNKNOWN_PLACE : name;
}

/** When a transfer must have ended. A container still takes the answer after its limit, so nothing cuts a transfer there. */
function transferLimitOf(host: TaskHostContext | undefined): number {
  return host?.stopSignal === undefined ? hostStopsAt(host) - ANSWER_RESERVE_MS : Infinity;
}

/** At most 2,000 characters, and no half of a character that takes two. */
function cutMessage(message: string): string {
  const cut = message.slice(0, MAX_STEP_ERROR_MESSAGE_CHARS);
  return cut.length < message.length ? cut.replace(/[\uD800-\uDBFF]$/, '') : cut;
}
