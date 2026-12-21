import { createHmac, randomBytes, timingSafeEqual } from 'crypto';

import { ok } from '@/std';
import type { Result } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';
import { FILES_DOWNLOAD_TARGET_SECONDS, FILES_UPLOAD_TARGET_SECONDS } from '@/sdk/domain/ports/out/files-target-signer';
import type {
  FilesSignedTarget,
  FilesSignedUploadTarget,
  FilesSignRequest,
  FilesUploadSignRequest,
  IFilesTargetSigner,
} from '@/sdk/domain/ports/out/files-target-signer';

/** The route the dev server serves a local download target under: `/_walde/files/<store>/<path>`. */
export const LOCAL_FILES_ROUTE_PREFIX = '/_walde/files/';

export interface LocalFilesTargetSignerParams {
  /** The dev server's own origin, `http://localhost:<port>`. */
  readonly origin: string;
  /** The key the tokens are signed under; the dev server generates one per process. */
  readonly key: Buffer;
  readonly now: () => Date;
}

/** What a request to the download route carries, as the dev server parsed it. */
export interface LocalFilesTargetRequest {
  readonly store: string;
  readonly path: string;
  readonly expires: string;
  readonly token: string;
}

/** The form fields of a local upload target, in the order the form carries them. */
export const LOCAL_UPLOAD_FIELDS = Object.freeze({
  expires: 'waldeExpires',
  token: 'waldeToken',
  contentType: 'waldeContentType',
});

/** What an upload to the local route carries, as the dev server parsed its form. */
export interface LocalFilesUploadRequest {
  readonly store: string;
  readonly path: string;
  readonly expires: string;
  readonly token: string;
  readonly contentType: string;
}

/** A fresh key for one dev server process. */
export function generateLocalFilesSigningKey(): Buffer {
  return randomBytes(32);
}

/**
 * The signer of `walde dev`: a download target is an address on the dev
 * server's own origin, `/_walde/files/<store>/<path>?waldeExpires=<unix
 * seconds>&waldeToken=<hex>`, where the token is the HMAC-SHA256 of
 * `download`, the store, the path and the expiry under the process's
 * random key. The dev server serves it while the token verifies and the
 * expiry is in the future.
 *
 * An upload target is a form posted to the same address, with the fields
 * `waldeExpires`, `waldeToken` and `waldeContentType`, where the token is
 * the HMAC-SHA256 of `upload`, the store, the path, the expiry and the
 * content type. The dev server stores the file while the token verifies,
 * the expiry is ahead, and the uploaded part's content type is the one
 * signed, as the storage enforces a POST policy.
 */
export class LocalFilesTargetSigner implements IFilesTargetSigner {
  constructor(private readonly params: LocalFilesTargetSignerParams) {}

  async sign(request: FilesSignRequest): Promise<Result<FilesSignedTarget, WaldeError>> {
    const expiresSeconds = Math.floor(this.params.now().getTime() / 1000) + FILES_DOWNLOAD_TARGET_SECONDS;
    const token = this.token(request.store, request.path, String(expiresSeconds));
    const url = `${this.address(request.store, request.path)}?waldeExpires=${expiresSeconds}&waldeToken=${token}`;
    return ok({ url, expiresAt: new Date(expiresSeconds * 1000).toISOString() });
  }

  async uploadTarget(request: FilesUploadSignRequest): Promise<Result<FilesSignedUploadTarget, WaldeError>> {
    const expiresSeconds = Math.floor(this.params.now().getTime() / 1000) + FILES_UPLOAD_TARGET_SECONDS;
    const token = this.uploadToken(request.store, request.path, String(expiresSeconds), request.contentType);
    return ok({
      url: this.address(request.store, request.path),
      fields: Object.freeze({
        [LOCAL_UPLOAD_FIELDS.expires]: String(expiresSeconds),
        [LOCAL_UPLOAD_FIELDS.token]: token,
        [LOCAL_UPLOAD_FIELDS.contentType]: request.contentType,
      }),
      expiresAt: new Date(expiresSeconds * 1000).toISOString(),
    });
  }

  /** Whether a request carries a token this process signed for its store, path and expiry, and the expiry is still ahead. */
  verify(request: LocalFilesTargetRequest): boolean {
    if (!this.live(request.expires, request.token)) {
      return false;
    }
    const expected = Buffer.from(this.token(request.store, request.path, request.expires), 'hex');
    return timingSafeEqual(expected, Buffer.from(request.token, 'hex'));
  }

  /** Whether an upload carries a token this process signed for its store, path, expiry and content type, and the expiry is still ahead. */
  verifyUpload(request: LocalFilesUploadRequest): boolean {
    if (!this.live(request.expires, request.token)) {
      return false;
    }
    const expected = Buffer.from(this.uploadToken(request.store, request.path, request.expires, request.contentType), 'hex');
    return timingSafeEqual(expected, Buffer.from(request.token, 'hex'));
  }

  private live(expires: string, token: string): boolean {
    if (!/^\d{1,12}$/.test(expires) || !/^[0-9a-f]{64}$/.test(token)) {
      return false;
    }
    return Number(expires) * 1000 > this.params.now().getTime();
  }

  private address(store: string, path: string): string {
    const encodedPath = path.split('/').map((segment): string => encodeURIComponent(segment)).join('/');
    return `${this.params.origin}${LOCAL_FILES_ROUTE_PREFIX}${encodeURIComponent(store)}/${encodedPath}`;
  }

  private token(store: string, path: string, expires: string): string {
    return createHmac('sha256', this.params.key).update(['download', store, path, expires].join('\n')).digest('hex');
  }

  private uploadToken(store: string, path: string, expires: string, contentType: string): string {
    return createHmac('sha256', this.params.key).update(['upload', store, path, expires, contentType].join('\n')).digest('hex');
  }
}
