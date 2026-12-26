import { err, ok } from '@/std';
import type { Result } from '@/std';
import { WaldeFilesError, WaldeNetworkError, WaldeUnexpectedError } from '@/sdk/domain/errors';
import type { WaldeError } from '@/sdk/domain/errors';
import type { WaldeFilesErrorReason } from '@/sdk/domain/errors/walde-files-error';
import type { WaldeUploadTarget } from '@/sdk/domain/entities/file';
import type { IFilesUploadTransport } from '@/sdk/domain/ports/out/files-upload-transport';

/** The form field that carries the file: the last field of the form, as the storage requires. */
export const UPLOAD_FILE_FIELD = 'file';

/** What a refused upload answered: its HTTP status and, when the body was an S3 error document, its code and message. */
export interface UploadRefusal {
  readonly status: number;
  readonly code: string;
  readonly message: string;
}

/** One row of `POST_TARGET_FAILURES`: the answer it recognizes and the reason it maps to. */
export interface PostTargetFailure {
  readonly matches: (refusal: UploadRefusal) => boolean;
  readonly reason: WaldeFilesErrorReason;
}

/**
 * How the storage's refusals of an upload map to the reasons a page can
 * act on, first match wins. S3 answers a POST policy it refuses with an
 * XML error document: `EntityTooLarge` or `EntityTooSmall` for a size
 * outside the range, `AccessDenied` with "Policy Condition failed" for a
 * field the policy pins (the content type), and `AccessDenied` with
 * "Policy expired" for an expired target. Any other 403 is a signature or
 * a token the storage no longer honours, so the page must ask for a new
 * target. `walde dev` answers 403 for a refused token or expiry and 400
 * for a refused condition.
 */
export const POST_TARGET_FAILURES: readonly PostTargetFailure[] = Object.freeze([
  { matches: (refusal: UploadRefusal): boolean => refusal.code === 'EntityTooLarge' || refusal.code === 'EntityTooSmall', reason: 'upload-refused' },
  { matches: (refusal: UploadRefusal): boolean => refusal.code === 'AccessDenied' && refusal.message.includes('Policy expired'), reason: 'target-expired' },
  { matches: (refusal: UploadRefusal): boolean => refusal.code === 'AccessDenied' && refusal.message.includes('Policy Condition failed'), reason: 'upload-refused' },
  { matches: (refusal: UploadRefusal): boolean => refusal.status === 403, reason: 'target-expired' },
  { matches: (refusal: UploadRefusal): boolean => refusal.status === 400, reason: 'upload-refused' },
]);

function xmlElement(body: string, name: string): string {
  const match = new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(body);
  return match === null ? '' : match[1].trim();
}

/** Read the S3 error document of a refused upload; a body of another shape leaves the code and message empty. */
export function readUploadRefusal(status: number, body: string): UploadRefusal {
  return { status, code: xmlElement(body, 'Code'), message: xmlElement(body, 'Message') };
}

const REASON_SENTENCES: Readonly<Record<string, string>> = Object.freeze({
  'target-expired': 'the upload target expired or was not signed for this upload; ask for a new target',
  'upload-refused': 'the file\'s size or content type differs from what the upload target was minted for',
});

/** Map a refused upload to its `WaldeFilesError`, or `null` when no row of `POST_TARGET_FAILURES` recognizes it. */
export function uploadFailureOf(target: WaldeUploadTarget, refusal: UploadRefusal): WaldeFilesError | null {
  const failure = POST_TARGET_FAILURES.find((row): boolean => row.matches(refusal));
  if (failure === undefined) {
    return null;
  }
  const answered = refusal.code === '' ? `HTTP ${refusal.status}` : `HTTP ${refusal.status} ${refusal.code}${refusal.message === '' ? '' : `: ${refusal.message}`}`;
  return new WaldeFilesError(
    failure.reason,
    `The upload of "${target.path}" was refused: ${REASON_SENTENCES[failure.reason]} (the storage answered ${answered}).`,
    { path: target.path, status: refusal.status, code: refusal.code },
  );
}

/**
 * The browser's upload: one `fetch` `POST` of a `FormData` holding the
 * target's fields in their order and the file as the last field, named
 * `file`. The `Content-Type` header is never set here: the browser writes
 * the multipart boundary itself.
 */
export class FetchFilesUploadTransport implements IFilesUploadTransport {
  constructor(private readonly fetchImpl: typeof fetch) {}

  async upload(target: WaldeUploadTarget, file: Blob, signal?: AbortSignal): Promise<Result<void, WaldeError>> {
    const form = new FormData();
    for (const [name, value] of Object.entries(target.fields)) {
      form.append(name, value);
    }
    form.append(UPLOAD_FILE_FIELD, file);
    let response: Response;
    try {
      response = await this.fetchImpl(target.url, { method: 'POST', body: form, signal });
    } catch (error) {
      const cause = error instanceof Error ? error : new Error(String(error));
      return err(new WaldeNetworkError(`The upload of "${target.path}" did not reach the storage: ${cause.message}.`, cause, { path: target.path }));
    }
    if (response.ok) {
      return ok(undefined);
    }
    const body = await response.text().catch((): string => '');
    const refusal = readUploadRefusal(response.status, body);
    const failure = uploadFailureOf(target, refusal);
    if (failure !== null) {
      return err(failure);
    }
    return err(new WaldeUnexpectedError(
      `The upload of "${target.path}" failed: the storage answered HTTP ${response.status}${refusal.code === '' ? '' : ` ${refusal.code}`}.`,
      new Error(body.slice(0, 500)),
      { path: target.path, status: response.status, code: refusal.code },
    ));
  }
}
