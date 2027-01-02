import { WaldeConfigurationError } from '@/sdk/domain/errors';
import {
  EVENT_DATA_MAX_BYTES,
  EVENT_ENVELOPE_VERSION,
  SITE_TARGET_PREFIX,
  SCHEDULE_TICK_OP,
  WALDE_PROBE_ATTRIBUTE,
} from '@/sdk/domain/entities/walde-cloud-event';
import { EVENT_NAME_PATTERN, isSubscribableEventName, reservedOpPrefixOf } from '@/sdk/domain/entities/walde-event';
import type { BaseTriggerSource, EventTriggerSource, ScheduleTriggerSource } from '@/sdk/domain/entities/task-invocation';
import type {
  IInvocationAdapter,
  InvocationCompletionParams,
  InvocationDecodeResult,
} from '@/sdk/domain/ports/in/invocation-adapter';
import {
  DEAD_LETTER_ATTRIBUTES,
  DEAD_LETTER_MESSAGE_MAX_CHARACTERS,
  IDeadLetterForwarder,
} from '@/sdk/domain/ports/out/dead-letter-forwarder';
import type { ITaskLogger } from '@/sdk/domain/entities/task-context';
import { JsonTaskLogger } from './json-task-logger';

/**
 * What the two queued adapters share: reading an SQS record Lambda delivered
 * from one of the Task's execution queues, and completing its outcome for the
 * queue that carried it. A record is delivered one per invocation (the
 * deploy creates the mapping with batch size 1), so one raw event is one
 * record, one outcome, and a rejection is acknowledged per message.
 */

/** The kinds whose work reaches the Task through a queue the platform owns. */
export type QueuedTriggerKind = 'schedule' | 'event';

/** What one queued record needs to be completed, captured by `decode` and carried to `complete`. */
export interface QueuedCompletionMeta {
  /** The ARN of the execution queue the record came from: its region, account and name. */
  readonly queueArn: string;
  readonly region: string;
  readonly queueName: string;
  readonly messageId: string;
  /** The record's body, verbatim. */
  readonly body: string;
  /** How many times SQS delivered the record, 1 on the first delivery. */
  readonly receiveCount: number;
  /** When SQS first delivered the record, ISO 8601; the send instant when it names none. */
  readonly firstReceivedAt: string;
  /** The message group of a record of a FIFO queue; the empty string on a standard queue. */
  readonly messageGroupId: string;
  /** The nonce of a probe record; the empty string on any other record. */
  readonly probe: string;
}

/** The record of an SQS event as Lambda delivers it, with the members the adapters read. */
export interface SqsRecord {
  readonly messageId?: unknown;
  readonly body?: unknown;
  readonly attributes?: unknown;
  readonly messageAttributes?: unknown;
  readonly eventSource?: unknown;
  readonly eventSourceARN?: unknown;
  readonly awsRegion?: unknown;
}

const TRIGGER_QUEUE_ARN_PATTERN = /^arn:aws:sqs:([a-z0-9-]+):(\d{12}):(.+)-([0-9a-f]{8})-(events|schedules\.fifo)$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringOf(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** A count SQS answers as a decimal string; 0 when it names none. */
function countOf(value: unknown): number {
  const parsed = Number(stringOf(value));
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : 0;
}

/** An epoch in milliseconds as SQS answers it, as an ISO 8601 instant; the fallback when it names none. */
function instantOf(epochMs: unknown, fallback: string): string {
  const parsed = Number(stringOf(epochMs));
  return Number.isInteger(parsed) && parsed > 0 ? new Date(parsed).toISOString() : fallback;
}

/**
 * Whether `rawEvent` is an SQS event: a `Records` array. Lambda delivers a
 * batch of records; the mapping the deploy creates asks for one.
 */
export function isSqsEvent(rawEvent: unknown): rawEvent is { Records: unknown[] } {
  return isRecord(rawEvent) && Array.isArray(rawEvent.Records);
}

/**
 * The one record of an SQS event. An event with any other count is a
 * configuration error of the deployment: the mapping was created with
 * another batch size, and acknowledging it would acknowledge a message the
 * runtime did not process.
 */
export function unwrapSqsEvent(rawEvent: unknown): SqsRecord {
  if (!isSqsEvent(rawEvent)) {
    throw new WaldeConfigurationError('An SQS event must carry a Records array.', { eventSource: 'aws:sqs' });
  }
  if (rawEvent.Records.length !== 1) {
    throw new WaldeConfigurationError(
      `An SQS event reached a task with ${rawEvent.Records.length} records; the platform creates a task's event source mappings with a batch size of 1, so a record can never be acknowledged without being processed. Redeploy the site.`,
      { recordCount: rawEvent.Records.length },
    );
  }
  return rawEvent.Records[0] as SqsRecord;
}

/**
 * Whether `arn` names one of a task's execution queues: `<siteId>-<hash8>-schedules.fifo`
 * or `<siteId>-<hash8>-events`, where `hash8` is the task's Lambda name suffix.
 */
export function isTriggerQueueArn(arn: unknown): { kind: QueuedTriggerKind; stem: string } | null {
  if (typeof arn !== 'string') {
    return null;
  }
  const match = TRIGGER_QUEUE_ARN_PATTERN.exec(arn);
  if (match === null) {
    return null;
  }
  return { kind: match[5] === 'events' ? 'event' : 'schedule', stem: `${match[3]}-${match[4]}` };
}

/** Whether `record` is an SQS record delivered from one of a task's execution queues of `kind`. */
export function isTriggerQueueRecord(record: unknown, kind: QueuedTriggerKind): record is SqsRecord {
  if (!isRecord(record) || record.eventSource !== 'aws:sqs') {
    return false;
  }
  return isTriggerQueueArn(record.eventSourceARN)?.kind === kind;
}

/** The nonce of a probe record: the value of its `WaldeProbe` message attribute; the empty string on any other record. */
export function probeOf(record: SqsRecord): string {
  const attributes = record.messageAttributes;
  if (!isRecord(attributes)) {
    return '';
  }
  const probe = attributes[WALDE_PROBE_ATTRIBUTE];
  if (!isRecord(probe)) {
    return '';
  }
  // Lambda writes a string attribute as `{ stringValue, dataType }`.
  return stringOf(probe.stringValue);
}

/** Whether `record` carries the probe attribute: the readiness probe of the event triggers, which the runtime forwards and never runs. */
export function isProbeRecord(record: SqsRecord): boolean {
  return probeOf(record) !== '';
}

/** The stem of the queue a record came from: `<siteId>-<hash8>`, which names the task's Lambda. */
export function stemOf(record: SqsRecord): string {
  const queue = isTriggerQueueArn(record.eventSourceARN);
  if (queue === null) {
    throw new Error('The record did not come from one of a task\'s execution queues.');
  }
  return queue.stem;
}

/** The name of a task's dead-letter queue, derived from its execution queue: `<stem>-<kind>-dlq`, with `.fifo` kept last. */
export function deadLetterQueueNameOf(executionQueueName: string): string {
  if (executionQueueName.endsWith('-schedules.fifo')) {
    return `${executionQueueName.slice(0, -'.fifo'.length)}-dlq.fifo`;
  }
  if (executionQueueName.endsWith('-events')) {
    return `${executionQueueName}-dlq`;
  }
  throw new Error(`"${executionQueueName}" is not the name of a task's execution queue.`);
}

/** The completion metadata of a record: everything `complete` needs to forward or log it. */
export function queuedMetaOf(record: SqsRecord): QueuedCompletionMeta {
  const queue = isTriggerQueueArn(record.eventSourceARN);
  if (queue === null) {
    throw new Error('The record did not come from one of a task\'s execution queues.');
  }
  const queueName = queueNameOfArn(record.eventSourceARN as string);
  const attributes = isRecord(record.attributes) ? record.attributes : {};
  const receivedAt = new Date().toISOString();
  return Object.freeze({
    queueArn: record.eventSourceARN as string,
    region: stringOf(record.awsRegion) !== '' ? stringOf(record.awsRegion) : arnRegionOf(record.eventSourceARN as string),
    queueName,
    messageId: stringOf(record.messageId),
    body: stringOf(record.body),
    receiveCount: Math.max(1, countOf(attributes.ApproximateReceiveCount)),
    firstReceivedAt: instantOf(attributes.ApproximateFirstReceiveTimestamp, instantOf(attributes.SentTimestamp, receivedAt)),
    messageGroupId: stringOf(attributes.MessageGroupId),
    probe: probeOf(record),
  });
}

function arnRegionOf(queueArn: string): string {
  const match = /^arn:aws:sqs:([a-z0-9-]+):/.exec(queueArn);
  return match === null ? '' : match[1];
}

function queueNameOfArn(queueArn: string): string {
  const segments = queueArn.split(':');
  return segments.length === 6 ? segments[5] : '';
}

/** The dead-letter queue's URL, built the way SQS forms it from a region, an account and a name. */
export function deadLetterQueueUrlOf(letter: { queueArn: string; queueName: string }): string {
  const segments = letter.queueArn.split(':');
  const accountId = segments[4] ?? '';
  const region = segments[3] ?? '';
  return `https://sqs.${region}.amazonaws.com/${accountId}/${deadLetterQueueNameOf(letter.queueName)}`;
}

/** The type the two queued adapters share at the port, whatever source each decodes. */
export type QueuedAdapterSource = ScheduleTriggerSource<unknown> | EventTriggerSource<unknown>;

/** An invocation adapter of either queued kind, as the testing helpers and the registry hold them together. */
export type QueuedInvocationAdapter = IInvocationAdapter<QueuedAdapterSource, Promise<void>, QueuedCompletionMeta>;

/** The envelope of the `2026-06-22` version as a tick or an event carries it, read loosely: every member is checked where it is used. */
export interface QueuedEnvelope {
  readonly version: unknown;
  readonly op: unknown;
  readonly target: unknown;
  readonly id: unknown;
  readonly time: unknown;
  readonly source: unknown;
  readonly data: unknown;
}

export type QueuedEnvelopeDecode =
  | { readonly ok: true; readonly envelope: QueuedEnvelope }
  | { readonly ok: false; readonly message: string };

/**
 * Parses a record's body as the envelope of the adapter's class. A body that
 * is not the `2026-06-22` envelope, or whose `op` is not of the class —
 * `walde.schedule.tick` for a schedule, an application event name or one of
 * `PLATFORM_EVENT_NAMES` for an event — answers `malformed-payload`. `data` is a JSON object when present.
 */
export function decodeQueuedEnvelope(kind: QueuedTriggerKind, body: string): QueuedEnvelopeDecode {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return { ok: false, message: 'The record body is not JSON.' };
  }
  if (!isRecord(parsed)) {
    return { ok: false, message: 'The record body is not a JSON object.' };
  }
  if (parsed.version !== EVENT_ENVELOPE_VERSION) {
    return { ok: false, message: `The record is not an event envelope of version ${EVENT_ENVELOPE_VERSION}.` };
  }
  if (typeof parsed.op !== 'string' || parsed.op.length === 0) {
    return { ok: false, message: 'The envelope names no op.' };
  }
  if (kind === 'schedule') {
    if (parsed.op !== SCHEDULE_TICK_OP) {
      return { ok: false, message: `The envelope's op "${parsed.op}" is not a schedule tick.` };
    }
    if (typeof parsed.target !== 'string' || !parsed.target.startsWith(SITE_TARGET_PREFIX)) {
      return { ok: false, message: 'The schedule tick names no site target.' };
    }
  } else {
    if (!isSubscribableEventName(parsed.op)) {
      const reserved = reservedOpPrefixOf(parsed.op);
      return {
        ok: false,
        message: reserved !== undefined
          ? `The envelope's op "${parsed.op}" belongs to the platform's reserved "${reserved}" namespace and is not an application event.`
          : `The envelope's op "${String(parsed.op)}" is not an application event name (${EVENT_NAME_PATTERN.source}).`,
      };
    }
  }
  if (parsed.data !== undefined && !isRecord(parsed.data)) {
    return { ok: false, message: 'The envelope\'s data is not a JSON object.' };
  }
  if (isRecord(parsed.data) && Buffer.byteLength(JSON.stringify(parsed.data), 'utf8') > EVENT_DATA_MAX_BYTES) {
    return { ok: false, message: `The envelope's data exceeds ${EVENT_DATA_MAX_BYTES} bytes.` };
  }
  return { ok: true, envelope: parsed as unknown as QueuedEnvelope };
}

/** The schedule source of a tick: the trigger id is the record's message group, the scheduled instant the envelope's time. */
export function scheduleSourceOf(tick: { envelope: QueuedEnvelope; meta: QueuedCompletionMeta }): ScheduleTriggerSource<unknown> {
  const triggerId = tick.meta.messageGroupId !== '' ? tick.meta.messageGroupId : stringOf(tick.envelope.source);
  return Object.freeze({
    kind: 'schedule' as const,
    triggerId,
    scheduleName: `${stemOf({ eventSourceARN: tick.meta.queueArn })}-${triggerId}`,
    scheduledTime: stringOf(tick.envelope.time),
    delivery: tick.meta.receiveCount,
    input: isRecord(tick.envelope.data) ? tick.envelope.data : undefined,
  });
}

/** The event source of an application event: the trigger id is the runtime's to resolve by the event's name. */
export function eventSourceOf(event: { envelope: QueuedEnvelope; meta: QueuedCompletionMeta }): EventTriggerSource<unknown> {
  const publisher = stringOf(event.envelope.source);
  return Object.freeze({
    kind: 'event' as const,
    triggerId: '',
    name: stringOf(event.envelope.op),
    eventId: stringOf(event.envelope.id) !== '' ? stringOf(event.envelope.id) : event.meta.messageId,
    publishedAt: stringOf(event.envelope.time) !== '' ? stringOf(event.envelope.time) : event.meta.firstReceivedAt,
    publisher: publisher !== '' ? publisher : 'external',
    delivery: event.meta.receiveCount,
    input: isRecord(event.envelope.data) ? event.envelope.data : undefined,
  });
}

/** The `WaldeTrigger` attribute of a dead letter: the trigger id, or `event:<name>` for an event no trigger of the task declares. */
export function deadLetterTriggerOf(kind: QueuedTriggerKind, meta: QueuedCompletionMeta, source: { readonly kind: string; readonly triggerId?: string; readonly name?: string }): string {
  if (source.triggerId !== undefined && source.triggerId !== '') {
    return source.triggerId;
  }
  if (kind === 'event' || source.kind === 'event') {
    return `event:${stringOf(source.name)}`;
  }
  return meta.messageGroupId;
}

/** Cuts a dead letter's message to the length the attribute allows. */
export function deadLetterMessageOf(message: string): string {
  return message.length > DEAD_LETTER_MESSAGE_MAX_CHARACTERS ? `${message.slice(0, DEAD_LETTER_MESSAGE_MAX_CHARACTERS - 1)}…` : message;
}

type QueuedCompletionParams = InvocationCompletionParams<BaseTriggerSource<string, unknown>, QueuedCompletionMeta>;

/**
 * The logger the completion writes its lines to: the invocation's own when
 * the runtime handed it, so a forward sits beside `Task invoked` under the
 * same execution id; otherwise a JSON logger built from what the params name.
 */
function loggerOf(params: QueuedCompletionParams): ITaskLogger {
  if (params.logger !== undefined) {
    return params.logger;
  }
  const execution = params.execution;
  return new JsonTaskLogger({
    execution: {
      id: params.event.id,
      taskName: execution?.taskName ?? '',
      taskKind: execution?.taskKind ?? 'task',
    },
    triggerKind: String(params.event.source.kind),
  });
}

async function forwardDeadLetter(
  params: QueuedCompletionParams,
  letter: { rejection: 'invalid-input' | 'malformed-payload' | 'trigger-not-declared' | 'probe'; message: string; kind: QueuedTriggerKind },
  forwarder: IDeadLetterForwarder,
): Promise<void> {
  const { event, completionMeta, execution } = params;
  const source = event.source as { readonly kind: string; readonly triggerId?: string; readonly name?: string };
  const message = deadLetterMessageOf(letter.message);
  const fields = {
    rejection: letter.rejection,
    rejectionMessage: message,
    task: execution?.taskName ?? '',
    trigger: deadLetterTriggerOf(letter.kind, completionMeta, source),
    executionId: event.id,
    firstReceivedAt: completionMeta.firstReceivedAt,
    queueName: completionMeta.queueName,
    messageId: completionMeta.messageId,
    delivery: completionMeta.receiveCount,
  };
  // A probe record is forwarded before anything is decoded, whatever the
  // delivery count: one branch, one line to look for in the logs.
  await forwarder.forward({
    body: completionMeta.body,
    queueArn: completionMeta.queueArn,
    region: completionMeta.region,
    queueName: completionMeta.queueName,
    rejection: letter.rejection,
    message,
    taskName: fields.task,
    trigger: fields.trigger,
    executionId: fields.executionId,
    firstReceivedAt: fields.firstReceivedAt,
    ...(completionMeta.probe !== '' ? { probe: completionMeta.probe } : {}),
    ...(completionMeta.messageGroupId !== '' ? { messageGroupId: completionMeta.messageGroupId } : {}),
  });
  const logger = loggerOf(params);
  if (completionMeta.probe !== '') {
    logger.info('Task invocation probe forwarded', { ...fields, probe: completionMeta.probe });
  } else {
    logger.info('Task invocation forwarded', fields);
  }
}

/**
 * Applies the completion table of a queued invocation to the queue that
 * carried the record: a success acknowledges; a rejection and a record of a
 * trigger the task does not declare are forwarded to the dead-letter queue
 * and acknowledged once the forward resolved; a failed forward throws, so
 * the record returns and the forward is tried again; every other outcome
 * throws, so Lambda redelivers the record after the visibility timeout and
 * backs the function off. The outcome itself is produced by the core
 * runtime, which knows no queue and no retry.
 */
export async function completeQueuedOutcome<TSource extends BaseTriggerSource<string, unknown>>(
  params: InvocationCompletionParams<TSource, QueuedCompletionMeta>,
  kind: QueuedTriggerKind,
  forwarder: IDeadLetterForwarder,
): Promise<void> {
  const { outcome, completionMeta } = params;

  if (completionMeta.probe !== '') {
    await forwardDeadLetter(params, { rejection: 'probe', message: 'The record is the readiness probe of the event triggers and is never an invocation.', kind }, forwarder);
    return;
  }

  if (outcome.kind === 'succeeded') {
    return;
  }
  if (outcome.kind === 'rejected') {
    if (outcome.reason === 'changed-value' || outcome.reason === 'not-started') {
      throw new Error(`A queue delivered a call that only a connector's tool or a step answers: ${outcome.message}`);
    }
    await forwardDeadLetter(params, { rejection: outcome.reason, message: outcome.message, kind }, forwarder);
    return;
  }
  if (outcome.kind === 'misconfigured') {
    if (outcome.reason === 'unauthorized-trigger') {
      await forwardDeadLetter(params, { rejection: 'trigger-not-declared', message: outcome.message, kind }, forwarder);
      return;
    }
    throw outcome.error;
  }
  if (outcome.kind === 'failed') {
    throw outcome.error;
  }
  if (outcome.kind === 'unauthenticated' || outcome.kind === 'forbidden') {
    // The caller gate never produces these for a queue; a record that
    // somehow earns one returns like a failure.
    throw new Error(outcome.message);
  }
  throw new Error(`Unknown task execution outcome kind: ${String((outcome as { kind?: unknown }).kind)}`);
}
