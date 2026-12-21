import { SendMessageCommand } from '@aws-sdk/client-sqs';
import { describe, expect, it } from 'vitest';

import { DEAD_LETTER_ATTRIBUTES } from '@/sdk/domain/ports/out/dead-letter-forwarder';
import { SqsDeadLetterForwarder } from '../sqs-dead-letter-forwarder';
import { EVENT_QUEUE_ARN, SCHEDULE_QUEUE_ARN, STEM } from '../../runtime/__tests__/queued-fixtures';

/** The SQS forwarder of dead letters (spec issues/2026-12-15-scheduled-event-triggers, part 1). */
describe('SqsDeadLetterForwarder', () => {
  function harness(): { forwarder: SqsDeadLetterForwarder; sends: Array<Record<string, unknown>>; clientsBuilt: () => number } {
    const sends: Array<Record<string, unknown>> = [];
    let clientsBuilt = 0;
    const forwarder = new SqsDeadLetterForwarder(() => {
      clientsBuilt += 1;
      return { send: async (command: SendMessageCommand) => { sends.push(command.input as Record<string, unknown>); return { MessageId: 'dlq-1' }; } } as never;
    });
    return { forwarder, sends, clientsBuilt: () => clientsBuilt };
  }

  const letter = (overrides: Partial<Parameters<SqsDeadLetterForwarder['forward']>[0]> = {}): Parameters<SqsDeadLetterForwarder['forward']>[0] => ({
    body: '{"version":"2026-06-22","op":"lead.created"}',
    queueArn: EVENT_QUEUE_ARN,
    region: 'eu-central-1',
    queueName: `${STEM}-events`,
    rejection: 'invalid-input',
    message: 'Invalid input: leadId',
    taskName: 'sync-crm',
    trigger: 'event:lead.created',
    executionId: '94d1b0f2',
    firstReceivedAt: '2026-12-16T09:14:03.511Z',
    ...overrides,
  });

  it('builds no client until the first forward, then one, and sends the body verbatim with the six dead-letter attributes', async () => {
    const h = harness();

    await h.forwarder.forward(letter());
    await h.forwarder.forward(letter());

    expect(h.clientsBuilt()).toBe(1);
    expect(h.sends).toHaveLength(2);
    expect(h.sends[0]).toEqual({
      QueueUrl: `https://sqs.eu-central-1.amazonaws.com/123456789012/${STEM}-events-dlq`,
      MessageBody: '{"version":"2026-06-22","op":"lead.created"}',
      MessageAttributes: {
        [DEAD_LETTER_ATTRIBUTES.rejection]: { DataType: 'String', StringValue: 'invalid-input' },
        [DEAD_LETTER_ATTRIBUTES.rejectionMessage]: { DataType: 'String', StringValue: 'Invalid input: leadId' },
        [DEAD_LETTER_ATTRIBUTES.task]: { DataType: 'String', StringValue: 'sync-crm' },
        [DEAD_LETTER_ATTRIBUTES.trigger]: { DataType: 'String', StringValue: 'event:lead.created' },
        [DEAD_LETTER_ATTRIBUTES.executionId]: { DataType: 'String', StringValue: '94d1b0f2' },
        [DEAD_LETTER_ATTRIBUTES.firstReceivedAt]: { DataType: 'String', StringValue: '2026-12-16T09:14:03.511Z' },
      },
    });
  });

  it('derives the dead-letter queue of a FIFO schedule queue with .fifo kept last, and sends in the record\'s message group', async () => {
    const h = harness();

    await h.forwarder.forward(letter({ queueArn: SCHEDULE_QUEUE_ARN, queueName: `${STEM}-schedules.fifo`, rejection: 'trigger-not-declared', trigger: 'poll', messageGroupId: 'poll' }));

    expect(h.sends[0]).toMatchObject({
      QueueUrl: `https://sqs.eu-central-1.amazonaws.com/123456789012/${STEM}-schedules-dlq.fifo`,
      MessageGroupId: 'poll',
    });
    expect(h.sends[0].MessageAttributes).toMatchObject({ [DEAD_LETTER_ATTRIBUTES.rejection]: { StringValue: 'trigger-not-declared' } });
  });

  it('carries the probe nonce as WaldeProbe on a probe record alone, and no message group on a standard queue', async () => {
    const h = harness();

    await h.forwarder.forward(letter({ rejection: 'probe', probe: 'nonce-D' }));

    expect(h.sends[0].MessageAttributes).toMatchObject({ [DEAD_LETTER_ATTRIBUTES.probe]: { DataType: 'String', StringValue: 'nonce-D' }, [DEAD_LETTER_ATTRIBUTES.rejection]: { StringValue: 'probe' } });
    expect('MessageGroupId' in h.sends[0]).toBe(false);
  });

  it('propagates a failed send, so the record returns and the forward is tried again', async () => {
    const failure = new Error('AccessDenied');
    const forwarder = new SqsDeadLetterForwarder(() => ({ send: async () => { throw failure; } } as never));

    await expect(forwarder.forward(letter())).rejects.toBe(failure);
  });
});
