import { SendMessageCommand, SQSClient } from '@aws-sdk/client-sqs';

import { DEAD_LETTER_ATTRIBUTES, DeadLetterForward, IDeadLetterForwarder } from '@/sdk/domain/ports/out/dead-letter-forwarder';
import { deadLetterQueueUrlOf } from '@/sdk/infra/runtime/queued-invocation';

/** Builds the SQS client of the forwarder; a test supplies one over a double. */
export type SqsClientFactory = () => SQSClient;

/**
 * Forwards a record the Task will not run to the dead-letter queue of the
 * queue it came from, under the task's execution role, which the trigger
 * policy lets send to that queue alone. The dead-letter queue's URL is
 * derived from the execution queue's ARN, which names the region, the account
 * and the queue: `<stem>-<kind>-dlq`, with `.fifo` kept last, so no table,
 * environment variable or lookup is needed. The client is built on first
 * use, so a bundle that never forwards never loads it.
 */
export class SqsDeadLetterForwarder implements IDeadLetterForwarder {
  private client: SQSClient | null = null;

  constructor(private readonly clientFactory?: SqsClientFactory) {}

  async forward(letter: DeadLetterForward): Promise<void> {
    if (this.client === null) {
      // Without a factory, the SDK's own client, built from the Lambda's region and role.
      this.client = this.clientFactory !== undefined ? this.clientFactory() : new SQSClient({});
    }
    const attributes: Record<string, { DataType: 'String'; StringValue: string }> = {
      [DEAD_LETTER_ATTRIBUTES.rejection]: { DataType: 'String', StringValue: letter.rejection },
      [DEAD_LETTER_ATTRIBUTES.rejectionMessage]: { DataType: 'String', StringValue: letter.message },
      [DEAD_LETTER_ATTRIBUTES.task]: { DataType: 'String', StringValue: letter.taskName },
      [DEAD_LETTER_ATTRIBUTES.trigger]: { DataType: 'String', StringValue: letter.trigger },
      [DEAD_LETTER_ATTRIBUTES.executionId]: { DataType: 'String', StringValue: letter.executionId },
      [DEAD_LETTER_ATTRIBUTES.firstReceivedAt]: { DataType: 'String', StringValue: letter.firstReceivedAt },
    };
    if (letter.probe !== undefined) {
      attributes[DEAD_LETTER_ATTRIBUTES.probe] = { DataType: 'String', StringValue: letter.probe };
    }

    await this.client.send(new SendMessageCommand({
      QueueUrl: deadLetterQueueUrlOf(letter),
      MessageBody: letter.body,
      MessageAttributes: attributes,
      // A FIFO queue takes a message group; the dead-letter queue of a
      // schedule queue deduplicates by the body.
      ...(letter.messageGroupId !== undefined ? { MessageGroupId: letter.messageGroupId } : {}),
    }));
  }
}
