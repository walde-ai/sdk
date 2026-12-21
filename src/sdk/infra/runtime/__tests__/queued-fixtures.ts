import { EVENT_ENVELOPE_VERSION, SCHEDULE_TICK_OP, WALDE_PROBE_ATTRIBUTE } from '@/sdk/domain/entities/walde-cloud-event';

/**
 * Fixtures of the queued triggers (spec
 * `issues/2026-12-15-scheduled-event-triggers`, part 1): the record Lambda
 * delivers from one of a task's execution queues, and the envelopes the
 * platform and a publisher write onto them.
 */

export const SITE_ID = 'k3v9q2m7xw1p0zr8t4yb';
export const STEM = `${SITE_ID}-9a0b1c2d`;
export const ACCOUNT = '123456789012';
export const REGION = 'eu-central-1';
export const SCHEDULE_QUEUE_ARN = `arn:aws:sqs:${REGION}:${ACCOUNT}:${STEM}-schedules.fifo`;
export const EVENT_QUEUE_ARN = `arn:aws:sqs:${REGION}:${ACCOUNT}:${STEM}-events`;

export const SCHEDULE_TRIGGER_ID = 'nightly';

export function tickEnvelope(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    version: EVENT_ENVELOPE_VERSION,
    op: SCHEDULE_TICK_OP,
    target: `site:${SITE_ID}`,
    id: 'd32c5kddcf5bb8c3',
    time: '2026-12-16T07:00:00Z',
    source: SCHEDULE_TRIGGER_ID,
    data: { region: 'eu' },
    ...overrides,
  });
}

export function eventEnvelope(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    version: EVENT_ENVELOPE_VERSION,
    op: 'lead.created',
    target: `site:${SITE_ID}`,
    id: '94d1b0f2-1c1e-4a3a-9d0b-2f3f6c7c8e9a',
    time: '2026-12-16T09:14:02.511Z',
    source: 'submit-lead',
    data: { leadId: 'l-1' },
    ...overrides,
  });
}

export interface RecordOptions {
  readonly body?: string;
  readonly messageGroupId?: string;
  readonly receiveCount?: number;
  readonly probe?: string;
  readonly messageId?: string;
}

/** The record of a schedule queue, as Lambda writes an SQS event's record. */
export function scheduleRecord(options: RecordOptions = {}): Record<string, unknown> {
  return recordOf(SCHEDULE_QUEUE_ARN, options, true);
}

/** The record of an event queue. */
export function eventRecord(options: RecordOptions = {}): Record<string, unknown> {
  return recordOf(EVENT_QUEUE_ARN, options, false);
}

/** An SQS event wrapping records, as Lambda delivers it. */
export function sqsEvent(...records: readonly unknown[]): { Records: unknown[] } {
  return { Records: [...records] };
}

function recordOf(queueArn: string, options: RecordOptions, fifo: boolean): Record<string, unknown> {
  const receiveCount = options.receiveCount ?? 1;
  return {
    messageId: options.messageId ?? 'msg-1',
    receiptHandle: 'receipt-1',
    body: options.body ?? '{}',
    attributes: {
      ApproximateReceiveCount: String(receiveCount),
      SentTimestamp: '1765874402511',
      ApproximateFirstReceiveTimestamp: '1765874403511',
      ...(fifo ? { MessageGroupId: options.messageGroupId ?? SCHEDULE_TRIGGER_ID, MessageDeduplicationId: 'dedup-1', SequenceNumber: '123' } : {}),
    },
    messageAttributes: options.probe !== undefined
      ? { [WALDE_PROBE_ATTRIBUTE]: { stringValue: options.probe, dataType: 'String' } }
      : {},
    md5OfBody: 'md5',
    eventSource: 'aws:sqs',
    eventSourceARN: queueArn,
    awsRegion: REGION,
  };
}
