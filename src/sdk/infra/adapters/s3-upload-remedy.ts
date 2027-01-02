import { RemoteFileUploadError } from '@/sdk/domain/errors/remote-file-upload-error';
import type { RemoteFileUploadRemedy } from '@/sdk/domain/errors/remote-file-upload-error';

const REPEATABLE_STATUSES: readonly number[] = [408, 409, 429];

/**
 * What to do about a write that S3 did not take. The S3 client has already
 * repeated a lost connection and a 5xx a few times within a moment; they are
 * worth another try after a pause. A 403 other than `AccessDenied` is, for
 * some seconds, the answer to a new session (docs/testing/contract-s3.md).
 */
function s3UploadRemedy(error: unknown): RemoteFileUploadRemedy {
  const { name, $metadata } = error as { name?: string; $metadata?: { httpStatusCode?: number } };
  const status = $metadata?.httpStatusCode;
  if (name === 'ExpiredToken') {
    return 'renew-credentials';
  }
  if (status === undefined || status >= 500 || REPEATABLE_STATUSES.includes(status) || name === 'RequestTimeout') {
    return 'send-again';
  }
  return status === 403 && name !== 'AccessDenied' ? 'send-again' : 'none';
}

/**
 * The error of a write that S3 did not take, with what the uploader needs to
 * know about it. The S3 client repeats a request whose answer was lost, so a
 * refusal of a repeated one does not tell what became of the first.
 */
export function s3UploadError(message: string, error: unknown, filePath: string): RemoteFileUploadError {
  const cause = error instanceof Error ? error : new Error(String(error));
  const { httpStatusCode: status, attempts = 1 } = (error as { $metadata?: { httpStatusCode?: number; attempts?: number } }).$metadata ?? {};
  return new RemoteFileUploadError({ message, cause, filePath, remedy: s3UploadRemedy(error), isUnanswered: status === undefined || attempts > 1 });
}
