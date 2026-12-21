import { randomUUID } from 'crypto';

import { SCHEDULE_TICK_OP, EVENT_ENVELOPE_VERSION, SITE_TARGET_PREFIX, WaldeCloudEvent } from '@/sdk/domain/entities/walde-cloud-event';
import type { ApplicationEventData, WaldeCloudEventEnvelope } from '@/sdk/domain/entities/walde-cloud-event';
import { LOCAL_SITE_ID } from '@/sdk/infra/dev/local-notification-relay';
import { taskLambdaName } from '@/sdk/infra/adapters/task-lambda-name';

/**
 * The account and region every local ARN names, as the local notification relay does.
 * The site a record names is the local run's own (`LOCAL_SITE_ID`): the
 * dev server has no site of AWS its own, and a record it builds names the
 * queue a deployed trigger would deliver from, derived from that id exactly
 * as the platform derives it.
 */
export const LOCAL_ACCOUNT_ID = '000000000000';
export const LOCAL_REGION = 'local';

/** The site of a local run, re-exported beside the record builders that name its queues. */
export { LOCAL_SITE_ID };

/** The SQS event one record of a Task's schedule queue, as Lambda delivers it to the function. */
export interface LocalScheduleTickEvent {
  Records: readonly LocalScheduleTickRecord[];
}

/** The record of a schedule queue, with the members the runtime's adapters read. */
export interface LocalScheduleTickRecord {
  readonly messageId: string;
  readonly receiptHandle: string;
  readonly body: string;
  readonly attributes: Readonly<Record<string, string>>;
  readonly messageAttributes: Readonly<Record<string, never>>;
  readonly eventSource: 'aws:sqs';
  readonly eventSourceARN: string;
  readonly awsRegion: string;
}

export interface LocalScheduleTickRecordInput {
  readonly taskName: string;
  readonly triggerId: string;
  /** The tick's input: the schedule's static input, or a body given in its place; absent when the schedule carries none. */
  readonly data?: unknown;
  /** The instant of the delivery, which is also the tick's scheduled time. */
  readonly now: Date;
}

/** The ARN of the schedule queue of a task's local site: what the runtime derives the trigger's identity from. */
export function localScheduleQueueArn(taskName: string): string {
  return `arn:aws:sqs:${LOCAL_REGION}:${LOCAL_ACCOUNT_ID}:${taskLambdaName(LOCAL_SITE_ID, taskName)}-schedules.fifo`;
}

/**
 * The envelope of the tick, as Scheduler is given it by the deploy with its
 * context attributes substituted: the `2026-06-22` envelope with the op of a
 * schedule tick, the site target, the execution id, the scheduled time, the
 * trigger id as `source`, and the static input as `data` when there is one.
 */
export function buildLocalScheduleTickEnvelope(input: Omit<LocalScheduleTickRecordInput, 'now'> & { readonly now: Date; readonly executionId: string }): string {
  const envelope: Record<string, unknown> = {
    version: EVENT_ENVELOPE_VERSION,
    op: SCHEDULE_TICK_OP,
    target: `${SITE_TARGET_PREFIX}${LOCAL_SITE_ID}`,
    id: input.executionId,
    time: input.now.toISOString(),
    source: input.triggerId,
  };
  if (input.data !== undefined) {
    envelope.data = input.data;
  }
  return JSON.stringify(envelope);
}

/**
 * Builds the record a deployed schedule queue would deliver for one tick of
 * a trigger: the tick envelope as the body, the schedule queue of the task
 * as the source, the trigger id as the message group, and the counts of a
 * first delivery.
 */
export function buildLocalScheduleTickRecord(input: LocalScheduleTickRecordInput): LocalScheduleTickEvent {
  const executionId = randomUUID();
  const sentAt = String(input.now.getTime());
  const record: LocalScheduleTickRecord = {
    messageId: randomUUID(),
    receiptHandle: `local-${randomUUID()}`,
    body: buildLocalScheduleTickEnvelope({ ...input, executionId }),
    attributes: {
      ApproximateReceiveCount: '1',
      SentTimestamp: sentAt,
      ApproximateFirstReceiveTimestamp: sentAt,
      SenderId: 'walde-dev',
      MessageGroupId: input.triggerId,
      SequenceNumber: '10000000000000000000',
    },
    messageAttributes: {},
    eventSource: 'aws:sqs',
    eventSourceARN: localScheduleQueueArn(input.taskName),
    awsRegion: LOCAL_REGION,
  };
  return { Records: [record] };
}

/** The SQS event one record of a Task's event queue, as Lambda delivers it to the function. */
export interface LocalEventDeliveryEvent {
  Records: readonly LocalEventDeliveryRecord[];
}

/** The record of an event queue, with the members the runtime's event adapter reads. */
export interface LocalEventDeliveryRecord {
  readonly messageId: string;
  readonly receiptHandle: string;
  /** The envelope as published, verbatim. */
  readonly body: string;
  readonly attributes: Readonly<Record<string, string>>;
  readonly messageAttributes: Readonly<Record<string, never>>;
  readonly eventSource: 'aws:sqs';
  readonly eventSourceARN: string;
  readonly awsRegion: string;
}

export interface LocalEventDeliveryRecordInput {
  readonly taskName: string;
  /** The envelope as published, which the record carries verbatim as its body. */
  readonly envelope: WaldeCloudEventEnvelope;
  /** The instant of the delivery. */
  readonly now: Date;
}

/** The ARN of the event queue of a task's local site: `<local site id>-<hash8>-events`, the name the platform derives from the task's name. */
export function localEventQueueArn(taskName: string): string {
  return `arn:aws:sqs:${LOCAL_REGION}:${LOCAL_ACCOUNT_ID}:${taskLambdaName(LOCAL_SITE_ID, taskName)}-events`;
}

/**
 * Builds the record a deployed event queue would deliver for one
 * publication of an event: the envelope as the body, the event queue of the
 * task as the source, and the counts of a first delivery. The publisher is
 * not a member of a record: the envelope's `source` names it, as the
 * runtime's adapter reads it.
 */
export function buildLocalEventDeliveryRecord(input: LocalEventDeliveryRecordInput): LocalEventDeliveryEvent {
  const sentAt = String(input.now.getTime());
  const record: LocalEventDeliveryRecord = {
    messageId: randomUUID(),
    receiptHandle: `local-${randomUUID()}`,
    body: JSON.stringify(input.envelope),
    attributes: {
      ApproximateReceiveCount: '1',
      SentTimestamp: sentAt,
      ApproximateFirstReceiveTimestamp: sentAt,
      SenderId: 'walde-dev',
    },
    messageAttributes: {},
    eventSource: 'aws:sqs',
    eventSourceARN: localEventQueueArn(input.taskName),
    awsRegion: LOCAL_REGION,
  };
  return { Records: [record] };
}

/**
 * The envelope of one publication of an application event under `walde dev`,
 * built by the factory a deployed publisher uses: the `2026-06-22` envelope
 * with the event's name as `op`, the local site as its target, a fresh id,
 * the instant of the call, and `source` naming what published it.
 */
export function buildLocalApplicationEventEnvelope(input: {
  readonly name: string;
  readonly data: ApplicationEventData;
  readonly source: string;
  readonly now: Date;
}): WaldeCloudEventEnvelope {
  return WaldeCloudEvent.forApplication({
    siteId: LOCAL_SITE_ID,
    name: input.name,
    data: input.data,
    id: randomUUID(),
    time: input.now.toISOString(),
    source: input.source,
  }).envelope;
}
