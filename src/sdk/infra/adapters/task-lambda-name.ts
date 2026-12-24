import { createHash } from 'crypto';

import type { CloudLambdaNames, SharedLambdaIdentity } from '@/sdk/domain/entities/shared-lambda';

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

/**
 * The name of a shared Lambda: `<siteId>-<hash8>`, the shape of a dedicated
 * one, where `hash8` is the first eight characters of the SHA-256 of the
 * kind, the runtime's name and the access set hash joined by line feeds.
 * Another access set is another Lambda, with a role of its own.
 */
export function sharedLambdaName(siteId: string, identity: SharedLambdaIdentity): string {
  const text = `${identity.kind}\n${identity.name}\n${identity.accessSetHash}`;
  return `${siteId}-${createHash('sha256').update(text).digest('hex').slice(0, 8)}`;
}

/** The names of a site's Lambdas, as the grouping of its tasks asks for them. */
export function cloudLambdaNamesOf(siteId: string): CloudLambdaNames {
  return {
    dedicated: (taskName) => taskLambdaName(siteId, taskName),
    shared: (identity) => sharedLambdaName(siteId, identity),
  };
}
