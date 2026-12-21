import { promises as fs } from 'fs';
import * as path from 'path';

import { DEAD_LETTER_ATTRIBUTES, type DeadLetterForward, type IDeadLetterForwarder } from '@/sdk/domain/ports/out/dead-letter-forwarder';

/**
 * The local stand-in for the dead-letter queue: a record the Task will not
 * run is appended, as one JSON object per line, to
 * `<root>/<task>/<triggerId>.jsonl` under `dev/cloud/.walde/dead-letters/`,
 * with what the deployed forwarder writes as message attributes.
 *
 * The directory of a file is the trigger's `id` with every character a file
 * name cannot hold replaced, so an event trigger of part 3 (`event:<name>`)
 * names a file too.
 */
export class LocalFileDeadLetterForwarder implements IDeadLetterForwarder {
  /** The absolute path of the last file a forward appended to; null before the first. */
  private lastWrittenPath: string | null = null;

  constructor(private readonly rootDirectory: string) {}

  /** The absolute path of the dead-letter file of one trigger of one task, whether or not it exists yet. */
  fileOf(taskName: string, trigger: string): string {
    return path.join(this.rootDirectory, fileStemOf(taskName), `${fileStemOf(trigger)}.jsonl`);
  }

  /** The absolute path of the file the last forward appended to, or null when nothing was forwarded. */
  lastWritten(): string | null {
    return this.lastWrittenPath;
  }

  async forward(letter: DeadLetterForward): Promise<void> {
    const file = this.fileOf(letter.taskName, letter.trigger);
    await fs.mkdir(path.dirname(file), { recursive: true });
    const attributes: Record<string, string> = {
      [DEAD_LETTER_ATTRIBUTES.rejection]: letter.rejection,
      [DEAD_LETTER_ATTRIBUTES.rejectionMessage]: letter.message,
      [DEAD_LETTER_ATTRIBUTES.task]: letter.taskName,
      [DEAD_LETTER_ATTRIBUTES.trigger]: letter.trigger,
      [DEAD_LETTER_ATTRIBUTES.executionId]: letter.executionId,
      [DEAD_LETTER_ATTRIBUTES.firstReceivedAt]: letter.firstReceivedAt,
    };
    if (letter.probe !== undefined) {
      attributes[DEAD_LETTER_ATTRIBUTES.probe] = letter.probe;
    }
    const line = {
      at: new Date().toISOString(),
      task: letter.taskName,
      triggerId: letter.trigger,
      rejection: letter.rejection,
      message: letter.message,
      body: letter.body,
      attributes,
    };
    await fs.appendFile(file, `${JSON.stringify(line)}\n`, 'utf8');
    this.lastWrittenPath = file;
  }
}

function fileStemOf(value: string): string {
  const stem = value.replace(/[^A-Za-z0-9_-]/g, '_');
  return stem.length > 0 ? stem : '_';
}
