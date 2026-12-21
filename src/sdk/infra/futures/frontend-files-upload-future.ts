import { Future, err } from '@/std';
import type { Result } from '@/std';
import { WaldeFilesError, WaldeValidationError, toWaldeError } from '@/sdk/domain/errors';
import type { WaldeError } from '@/sdk/domain/errors';
import type { WaldeUploadTarget } from '@/sdk/domain/entities/file';
import type { IFilesUploadTransport } from '@/sdk/domain/ports/out/files-upload-transport';

/** What the upload future needs: the transport that posts the form, and the clock that tells an expired target. */
export interface FrontendFilesUploadDependencies {
  readonly transport: IFilesUploadTransport;
  readonly now: () => Date;
}

function isRecordOfStrings(value: unknown): value is Readonly<Record<string, string>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    && Object.values(value as Record<string, unknown>).every((field): boolean => typeof field === 'string');
}

/** Throw `WaldeValidationError` unless `target` has the shape `uploadTarget` returns. */
export function validateUploadTarget(target: unknown): WaldeUploadTarget {
  const candidate = target as Partial<WaldeUploadTarget> | null;
  const valid = typeof candidate === 'object' && candidate !== null
    && typeof candidate.path === 'string'
    && candidate.method === 'POST'
    && typeof candidate.url === 'string'
    && isRecordOfStrings(candidate.fields)
    && typeof candidate.expiresAt === 'string'
    && !Number.isNaN(Date.parse(candidate.expiresAt));
  if (!valid) {
    throw new WaldeValidationError(
      'walde.files().upload(target, file) takes the upload target a handler returned from this.cloud().files(Store).uploadTarget(path, { contentType }): { path, method: \'POST\', url, fields, expiresAt }.',
    );
  }
  return candidate as WaldeUploadTarget;
}

/**
 * `walde.files().upload(target, file)`: posts the file straight to the
 * storage with the target a handler minted. The target and a non-empty
 * `Blob` are checked when the future is created; a target whose
 * `expiresAt` has passed resolves `target-expired` without a request; the
 * storage's refusals resolve `WaldeFilesError` (`target-expired`,
 * `upload-refused`) and a network failure `WaldeNetworkError`.
 */
export class FrontendFilesUploadFuture extends Future<void, undefined> {
  private readonly target: WaldeUploadTarget;

  constructor(private readonly dependencies: FrontendFilesUploadDependencies, target: unknown, private readonly file: Blob) {
    super({ parent: undefined });
    this.target = validateUploadTarget(target);
    if (typeof Blob === 'undefined' || !(file instanceof Blob) || file.size === 0) {
      throw new WaldeValidationError(
        `walde.files().upload(target, file) takes a non-empty file (a Blob or a File) for "${this.target.path}".`,
        { path: this.target.path },
      );
    }
  }

  async resolve(): Promise<Result<void, WaldeError>> {
    try {
      if (Date.parse(this.target.expiresAt) <= this.dependencies.now().getTime()) {
        return err(new WaldeFilesError(
          'target-expired',
          `The upload target of "${this.target.path}" expired at ${this.target.expiresAt}; ask the handler for a new target.`,
          { path: this.target.path, expiresAt: this.target.expiresAt },
        ));
      }
      return await this.dependencies.transport.upload(this.target, this.file);
    } catch (error) {
      return err(toWaldeError(error));
    }
  }
}

/** `walde.files()`: the upload of a file with a target a handler minted. */
export class FrontendFilesUploader {
  constructor(private readonly dependencies: FrontendFilesUploadDependencies) {}

  upload(target: WaldeUploadTarget, file: Blob): FrontendFilesUploadFuture {
    return new FrontendFilesUploadFuture(this.dependencies, target, file);
  }
}
