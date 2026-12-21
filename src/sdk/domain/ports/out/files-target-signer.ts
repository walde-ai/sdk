import type { Result } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';
import type { ITaskLogger } from '@/sdk/domain/entities/task-context';

/** How long a download target works: five minutes. */
export const FILES_DOWNLOAD_TARGET_SECONDS = 300;
/** How long an upload target works: ten minutes. */
export const FILES_UPLOAD_TARGET_SECONDS = 600;
/** The longest target either kind signs, which a reused signer session must outlive. */
export const FILES_LONGEST_TARGET_SECONDS = Math.max(FILES_DOWNLOAD_TARGET_SECONDS, FILES_UPLOAD_TARGET_SECONDS);

/** One target to sign: the file's location (the signer composes the key) and the invocation's logger. */
export interface FilesSignRequest {
  readonly store: string;
  readonly prefix: string;
  readonly path: string;
  readonly logger: ITaskLogger;
}

/**
 * One upload target to sign: the file's location, the exact content type
 * the storage will require, and the largest size it will take.
 */
export interface FilesUploadSignRequest extends FilesSignRequest {
  readonly contentType: string;
  readonly maxSizeBytes: number;
}

/** A signed upload form: where to post it, its fields in order, and the instant it stops working. */
export interface FilesSignedUploadTarget {
  readonly url: string;
  readonly fields: Readonly<Record<string, string>>;
  readonly expiresAt: string;
}

/** A signed address and the instant it stops working, ISO 8601 in UTC. */
export interface FilesSignedTarget {
  readonly url: string;
  readonly expiresAt: string;
}

/**
 * Signs the targets of a file store. `sign` signs a download target: the
 * AWS signer presigns a `GetObject` of the one key on a session of the
 * task's signer role, the local signer answers a tokened address on the dev
 * server. `uploadTarget` signs an upload form: the AWS signer signs a POST
 * policy pinning the key, the content type and the size range; the local
 * signer answers a tokened form on the dev server. A failure resolves to
 * `WaldeFilesEngineError`.
 */
export interface IFilesTargetSigner {
  sign(request: FilesSignRequest): Promise<Result<FilesSignedTarget, WaldeError>>;
  uploadTarget(request: FilesUploadSignRequest): Promise<Result<FilesSignedUploadTarget, WaldeError>>;
}

/** Temporary credentials of the signer role, with the instant they expire. */
export interface FilesSignerSession {
  readonly roleName: string;
  readonly accessKeyId: string;
  readonly secretAccessKey: string;
  readonly sessionToken: string;
  readonly expiration: Date;
}

/** The two kinds of target a signer session signs. */
export type FilesTargetOperation = 'downloadTarget' | 'uploadTarget';

/** What a session is asked for: the target it will sign, named in the logs and errors, and the invocation's logger. */
export interface FilesSignerSessionRequest {
  readonly store: string;
  readonly path: string;
  readonly operation: FilesTargetOperation;
  readonly logger: ITaskLogger;
}

/**
 * Hands out a session of the task's signer role that outlives the target
 * it signs, reusing a session while it does and assuming the role again
 * when it does not.
 */
export interface IFilesSignerSessionProvider {
  session(request: FilesSignerSessionRequest): Promise<Result<FilesSignerSession, WaldeError>>;
}
