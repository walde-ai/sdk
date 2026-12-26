import type { ConnectorCallTriggerSource, TaskInvocationEvent } from '@/sdk/domain/entities/task-invocation';
import type { TaskExecutionOutcome } from '@/sdk/domain/entities/task-outcome';
import type { IInvocationAdapter, InvocationCompletionParams, InvocationDecodeResult } from '@/sdk/domain/ports/in/invocation-adapter';

import {
  CONNECTOR_CALL_API_VERSION,
  CONNECTOR_CALL_SOURCE,
  MAX_CONNECTOR_CALL_MESSAGE_LENGTH,
  type ConnectorCallAnswer,
  type ConnectorCallInvocation,
  type ConnectorCallOutcome,
} from './connector-call-contract';

type Members = Readonly<Record<string, unknown>>;

function isRecord(value: unknown): value is Members {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Whether an event of a Lambda is a call of a connector's tool, of any version of the contract. */
export function isConnectorCallEvent(rawEvent: unknown): rawEvent is Members {
  return isRecord(rawEvent) && rawEvent.source === CONNECTOR_CALL_SOURCE;
}

function textOf(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** The first member that breaks the contract; null for a payload that keeps it. */
function brokenMemberOf(payload: Members): string | null {
  if (payload.apiVersion !== CONNECTOR_CALL_API_VERSION) {
    return 'apiVersion';
  }
  const run = isRecord(payload.run) ? payload.run : {};
  const texts: Members = {
    task: payload.task,
    callId: payload.callId,
    callKey: payload.callKey,
    acceptedAt: payload.acceptedAt,
    'run.id': run.id,
    'run.agent': run.agent,
    'run.profile': run.profile,
    arguments: payload.arguments,
  };
  const brokenText = Object.keys(texts).find((name) => textOf(texts[name]) === '');
  if (brokenText !== undefined) {
    return brokenText;
  }
  const limited = payload.limitedParameters;
  return Array.isArray(limited) && limited.every((name) => typeof name === 'string') ? null : 'limitedParameters';
}

/** The event of a payload, also of one that breaks the contract, so that its refusal has an id. */
function eventOf(payload: Members): TaskInvocationEvent<ConnectorCallTriggerSource> {
  const run = isRecord(payload.run) ? payload.run : {};
  const callId = textOf(payload.callId);
  return Object.freeze({
    id: callId,
    occurredAt: textOf(payload.acceptedAt),
    source: Object.freeze({
      kind: 'connector-call' as const,
      callId,
      run: Object.freeze({
        id: textOf(run.id),
        agent: textOf(run.agent),
        profile: textOf(run.profile),
        callKey: textOf(payload.callKey),
      }),
      limitedParameters: Object.freeze(Array.isArray(payload.limitedParameters) ? payload.limitedParameters.map(textOf) : []),
    }),
  });
}

function outcomeOf(outcome: TaskExecutionOutcome<unknown>): ConnectorCallOutcome {
  switch (outcome.kind) {
    case 'succeeded':
      // The task of a connector's tool answers the text its checks approved.
      return { kind: 'succeeded', output: String(outcome.output), durationMs: outcome.durationMs };
    case 'rejected':
      if (outcome.reason === 'not-started') {
        throw new Error(`Only a step of a workflow ends without a start: ${outcome.message}`);
      }
      return {
        kind: 'rejected',
        reason: outcome.reason,
        message: outcome.message,
        issues: outcome.issues.map((issue) => ({
          path: (issue.path ?? []).map((part) => (typeof part === 'number' ? part : String(part))),
          message: issue.message,
        })),
      };
    case 'misconfigured':
      return { kind: 'misconfigured', reason: outcome.reason, message: outcome.message };
    case 'failed':
      return {
        kind: 'failed',
        reason: outcome.reason ?? 'handler-threw',
        message: outcome.message.slice(0, MAX_CONNECTOR_CALL_MESSAGE_LENGTH),
        durationMs: outcome.durationMs,
      };
    case 'unauthenticated':
    case 'forbidden':
      // No caller gate applies to a connector's tool.
      return { kind: 'misconfigured', reason: 'invalid-auth', message: outcome.message };
  }
}

/** The answer to an outcome, whoever produced it: the task, or the Lambda that found no task. */
export function connectorCallAnswerOf(outcome: TaskExecutionOutcome<unknown>): ConnectorCallAnswer {
  return { apiVersion: CONNECTOR_CALL_API_VERSION, outcome: outcomeOf(outcome) };
}

/**
 * The adapter of the `connector-call` trigger: the platform invokes the
 * Lambda synchronously with a `ConnectorCallInvocation`. It answers every
 * outcome as a `ConnectorCallAnswer` and never throws, so an error of the
 * function always means that its process died. A payload of a version it does
 * not know is answered too, as `malformed-payload`.
 */
export class ConnectorCallInvocationAdapter
  implements IInvocationAdapter<ConnectorCallTriggerSource, ConnectorCallAnswer, Record<string, never>>
{
  readonly triggerKind = 'connector-call' as const;

  /**
   * @param taskName the task the Lambda runs; a call for another one is
   * refused, since its arguments were checked against another definition.
   * `createTaskHandler` always gives it; without one no name is compared.
   */
  constructor(private readonly taskName?: string) {}

  canHandle(rawEvent: unknown): boolean {
    return isConnectorCallEvent(rawEvent);
  }

  decode(rawEvent: unknown): InvocationDecodeResult<ConnectorCallTriggerSource, Record<string, never>> {
    const payload = rawEvent as Members;
    const event = eventOf(payload);
    const refused = (message: string): InvocationDecodeResult<ConnectorCallTriggerSource, Record<string, never>> =>
      ({ ok: false, event, rejection: { reason: 'malformed-payload', message }, completionMeta: {} });

    const broken = brokenMemberOf(payload);
    if (broken !== null) {
      return refused(`The connector call has a "${broken}" that this version of the runtime does not accept.`);
    }
    if (this.taskName !== undefined && payload.task !== this.taskName) {
      return refused(`The connector call is for the task "${textOf(payload.task)}", and this Lambda runs "${this.taskName}".`);
    }
    try {
      const input: unknown = JSON.parse((payload as unknown as ConnectorCallInvocation).arguments);
      return { ok: true, invocation: { event, input }, completionMeta: {} };
    } catch {
      return refused('The arguments of the connector call are not JSON.');
    }
  }

  complete(params: InvocationCompletionParams<ConnectorCallTriggerSource, Record<string, never>>): ConnectorCallAnswer {
    return connectorCallAnswerOf(params.outcome);
  }
}
