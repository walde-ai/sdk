import { createHash } from 'crypto';

/**
 * The eight hex characters that identify a Task in the name of every
 * resource the platform derives from it: its Lambda (`<siteId>-<hash8>`),
 * its trigger queues and its Scheduler schedules. The first eight of the
 * SHA-256 of the task's name, which the bundle builder stamps into the
 * manifest; the local dev server derives the same value, so a record it
 * builds names the queue a deployed schedule would deliver from.
 */
export function taskLambdaHash8(taskName: string): string {
  return createHash('sha256').update(taskName).digest('hex').slice(0, 8);
}

/** The name of a Task's Lambda, which is the stem of its trigger resources: `<siteId>-<hash8>`. */
export function taskLambdaName(siteId: string, taskName: string): string {
  return `${siteId}-${taskLambdaHash8(taskName)}`;
}
