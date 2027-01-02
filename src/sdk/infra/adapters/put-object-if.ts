import { PutObjectCommand } from '@aws-sdk/client-s3';
import type { PutObjectCommandInput, PutObjectCommandOutput, S3Client } from '@aws-sdk/client-s3';

import type { RemoteFileCondition } from '@/sdk/domain/ports/out/conditional-remote-files-repo';

/** The pauses before a write that S3 did not decide is sent again; after the last one the write fails. */
export const CONDITIONAL_PUT_RETRY_DELAYS_MS: readonly number[] = [500, 1_000, 2_000, 4_000];

export type ConditionalPutAnswer =
  | { readonly kind: 'written'; readonly output: PutObjectCommandOutput }
  /** The condition does not hold: the object is somebody else's. */
  | { readonly kind: 'refused' }
  /** The role may not read the object, so S3 could not compare its ETag. */
  | { readonly kind: 'unchecked' }
  /** The condition did not hold for a repeated request: the first one may have stored the object. */
  | { readonly kind: 'unclear' };

interface S3Failure {
  readonly name?: string;
  readonly $metadata?: { readonly httpStatusCode?: number; readonly attempts?: number };
}

/**
 * Puts an object only when the bucket meets the condition.
 *
 * S3 compares the ETag of an `If-Match` by reading the object, so a role
 * without `s3:GetObject` gets `AccessDenied` (docs/testing/contract-s3.md).
 * `If-None-Match: *` needs `s3:PutObject` alone. Every other 403, such as the
 * `InvalidAccessKeyId` that S3 can answer to a new session for some seconds,
 * and a 409 decide nothing: the write is sent again, and fails in the end.
 *
 * The S3 client repeats a request whose answer was lost. When the first one
 * had stored the object, the second finds it there and gets a 412.
 */
export async function putObjectIf(
  client: Pick<S3Client, 'send'>,
  input: PutObjectCommandInput,
  condition: RemoteFileCondition,
): Promise<ConditionalPutAnswer> {
  const headers = condition.kind === 'absent' ? { IfNoneMatch: '*' } : { IfMatch: `"${condition.etag}"` };
  let wasRepeated = false;
  for (let attempt = 0; ; attempt += 1) {
    try {
      return { kind: 'written', output: await client.send(new PutObjectCommand({ ...input, ...headers })) };
    } catch (error) {
      const { name, $metadata } = error as S3Failure;
      const status = $metadata?.httpStatusCode;
      wasRepeated ||= ($metadata?.attempts ?? 1) > 1;
      if (status === 412) {
        return { kind: wasRepeated ? 'unclear' : 'refused' };
      }
      if (condition.kind === 'etag' && status === 404) {
        return { kind: 'refused' };
      }
      if (condition.kind === 'etag' && name === 'AccessDenied') {
        return { kind: 'unchecked' };
      }
      const delayMs = CONDITIONAL_PUT_RETRY_DELAYS_MS[attempt];
      if ((status !== 403 && status !== 409) || delayMs === undefined) {
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
}
