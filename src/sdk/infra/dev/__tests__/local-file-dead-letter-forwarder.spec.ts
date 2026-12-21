import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { DEAD_LETTER_ATTRIBUTES } from '@/sdk/domain/ports/out/dead-letter-forwarder';
import { LocalFileDeadLetterForwarder } from '../local-file-dead-letter-forwarder';

/** The local stand-in for the dead-letter queue (spec issues/2026-12-15-scheduled-event-triggers, part 2). */
describe('LocalFileDeadLetterForwarder', () => {
  let root: string;

  beforeEach(() => {
    root = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'walde-dead-letters-')), 'dead-letters');
  });

  afterEach(() => {
    fs.rmSync(path.dirname(root), { recursive: true, force: true });
  });

  it('appends one JSON object per line to the trigger\'s file, with the letter and the attributes the deployed forwarder writes', async () => {
    const forwarder = new LocalFileDeadLetterForwarder(root);

    await forwarder.forward({
      body: '{"op":"walde.schedule.tick"}',
      queueArn: 'arn:aws:sqs:local:000000000000:walde-local-dev-1a2b3c4d-schedules.fifo',
      region: 'local',
      queueName: 'walde-local-dev-1a2b3c4d-schedules.fifo',
      rejection: 'invalid-input',
      message: 'Invalid input: olderThanDays (Expected number, received string)',
      taskName: 'data-retention',
      trigger: 'purge',
      executionId: 'e1',
      firstReceivedAt: '2026-12-16T07:00:00.000Z',
      messageGroupId: 'purge',
    });
    await forwarder.forward({
      body: '{}',
      queueArn: 'arn:aws:sqs:local:000000000000:walde-local-dev-1a2b3c4d-schedules.fifo',
      region: 'local',
      queueName: 'walde-local-dev-1a2b3c4d-schedules.fifo',
      rejection: 'trigger-not-declared',
      message: 'gone',
      taskName: 'data-retention',
      trigger: 'purge',
      executionId: 'e2',
      firstReceivedAt: '2026-12-16T07:05:00.000Z',
    });

    const file = forwarder.fileOf('data-retention', 'purge');
    expect(file).toBe(path.join(root, 'data-retention', 'purge.jsonl'));
    expect(forwarder.lastWritten()).toBe(file);
    const lines = fs.readFileSync(file, 'utf8').split('\n').filter((line) => line.length > 0).map((line) => JSON.parse(line));
    expect(lines).toHaveLength(2);
    expect(lines[0]).toEqual({
      at: expect.any(String),
      task: 'data-retention',
      triggerId: 'purge',
      rejection: 'invalid-input',
      message: 'Invalid input: olderThanDays (Expected number, received string)',
      body: '{"op":"walde.schedule.tick"}',
      attributes: {
        [DEAD_LETTER_ATTRIBUTES.rejection]: 'invalid-input',
        [DEAD_LETTER_ATTRIBUTES.rejectionMessage]: 'Invalid input: olderThanDays (Expected number, received string)',
        [DEAD_LETTER_ATTRIBUTES.task]: 'data-retention',
        [DEAD_LETTER_ATTRIBUTES.trigger]: 'purge',
        [DEAD_LETTER_ATTRIBUTES.executionId]: 'e1',
        [DEAD_LETTER_ATTRIBUTES.firstReceivedAt]: '2026-12-16T07:00:00.000Z',
      },
    });
    expect(Date.parse(lines[0].at).toString()).not.toBe('NaN');
    expect(lines[1].rejection).toBe('trigger-not-declared');
  });

  it('answers null from lastWritten before the first forward', () => {
    expect(new LocalFileDeadLetterForwarder(root).lastWritten()).toBe(null);
  });

  it('names the file of a trigger whose id a file name cannot hold with the characters replaced', () => {
    expect(new LocalFileDeadLetterForwarder(root).fileOf('a', 'event:lead.created')).toBe(path.join(root, 'a', 'event_lead_created.jsonl'));
  });
});
