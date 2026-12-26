/**
 * The pauses while S3 does not know the key of a link, 20 seconds in all. The
 * platform signs with a session it has just opened. S3 can learn of one some
 * seconds later, and has refused one so after it had accepted it, so every
 * transfer waits.
 */
export const UNKNOWN_KEY_PAUSES_MS: readonly number[] = [500, 1_000, 2_000, 3_000, 4_000, 4_500, 5_000];

/** The code tells this refusal from the one of a link that has expired, which is `AccessDenied`. */
const UNKNOWN_KEY_CODE = '<Code>InvalidAccessKeyId</Code>';

export class UnknownKeyError extends Error {
  constructor() {
    super('the storage does not know the key of the link yet');
  }
}

/** Whether S3 refused a request because it does not know the key that signed it. */
export function isUnknownKeyAnswer({ status, content }: { readonly status: number; readonly content: Buffer }): boolean {
  return status === 403 && content.includes(UNKNOWN_KEY_CODE);
}
