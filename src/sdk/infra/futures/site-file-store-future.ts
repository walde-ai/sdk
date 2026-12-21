import { Future, Option, Result, err, ok } from '@/std';

import type { WaldeDownloadTarget, WaldeFile, WaldeFilesPage } from '@/sdk/domain/entities/file';
import { validateFilePath } from '@/sdk/domain/entities/files-definition';
import { WaldeUsageError, WaldeValidationError } from '@/sdk/domain/errors';
import { DownloadSiteFile } from '@/sdk/domain/interactors/site-files/download-site-file';
import type { SiteFileDownload } from '@/sdk/domain/interactors/site-files/download-site-file';
import { PutSiteFile } from '@/sdk/domain/interactors/site-files/put-site-file';
import type { ISiteFileTransfer } from '@/sdk/domain/ports/out/site-file-transfer';
import type { SiteFilesRepository } from '@/sdk/domain/ports/out/site-files-repository';

/** The most files one page of a listing holds. */
export const SITE_FILES_LIST_MAX_LIMIT = 1000;
const WRITE_CONTENT_TYPE_PATTERN = /^[\x21-\x7e][\x20-\x7e]{0,254}$/;

export interface SiteFileStoreFutureParams {
  readonly repository: SiteFilesRepository;
  /** The node client's transfer; `null` on the browser client. */
  readonly transfer: ISiteFileTransfer | null;
  readonly siteId: string;
  readonly storeName: string;
}

/** A terminal future over one call: a thrown failure resolves to its message, as the store browser's futures do. */
export class SiteFileOperationFuture<T> extends Future<T, never> {
  constructor(private readonly run: () => Promise<Result<T, string>>) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<T, string>> {
    try {
      return await this.run();
    } catch (error) {
      return err(error instanceof Error ? error.message : String(error));
    }
  }
}

async function attempt<T>(call: () => Promise<T>): Promise<Result<T, string>> {
  try {
    return ok(await call());
  } catch (error) {
    return err(error instanceof Error ? error.message : String(error));
  }
}

/** One page of a store's listing: `.limit(n)` from 1 to 1,000 (1,000 by default) and `.cursor(c)`. */
export class SiteFilesListFuture extends Future<WaldeFilesPage, never> {
  constructor(
    private readonly params: SiteFileStoreFutureParams,
    private readonly page: { readonly prefix: string; readonly limit: number; readonly cursor: string },
  ) {
    super({ parent: undefined as never });
  }

  limit(limit: number): SiteFilesListFuture {
    if (!Number.isInteger(limit) || limit < 1 || limit > SITE_FILES_LIST_MAX_LIMIT) {
      throw new WaldeValidationError(
        `A listing of the file store "${this.params.storeName}" holds 1 to ${SITE_FILES_LIST_MAX_LIMIT} files; received ${String(limit)}.`,
        { fileStore: this.params.storeName },
      );
    }
    return new SiteFilesListFuture(this.params, { ...this.page, limit });
  }

  cursor(cursor: string): SiteFilesListFuture {
    if (typeof cursor !== 'string') {
      throw new WaldeValidationError(`A cursor of the file store "${this.params.storeName}" is the string a page answered.`, { fileStore: this.params.storeName });
    }
    return new SiteFilesListFuture(this.params, { ...this.page, cursor });
  }

  async resolve(): Promise<Result<WaldeFilesPage, string>> {
    const { repository, siteId, storeName } = this.params;
    return await attempt(() => repository.listFiles({ siteId, storeName, ...this.page }));
  }
}

/**
 * `admin.site({ id }).files().store({ name })`: one file store of a site,
 * administered through the admin API and never through handler grants. It
 * only navigates; each operation checks its path when it is built and
 * throws `WaldeValidationError` before any request.
 */
export class SiteFileStoreFuture extends Future<never, never> {
  constructor(private readonly params: SiteFileStoreFutureParams) {
    super({ parent: undefined as never });
  }

  /** A page of the files under `prefix`: `''` for the whole store, a path, or a path followed by `/`. */
  list(params: { prefix: string }): SiteFilesListFuture {
    const prefix = params?.prefix;
    if (prefix !== '') {
      validateFilePath(this.params.storeName, typeof prefix === 'string' && prefix.endsWith('/') ? prefix.slice(0, -1) : prefix);
    }
    return new SiteFilesListFuture(this.params, { prefix, limit: SITE_FILES_LIST_MAX_LIMIT, cursor: '' });
  }

  /** The metadata of the file at `path`, or none. */
  get(params: { path: string }): SiteFileOperationFuture<Option<WaldeFile>> {
    const path = validateFilePath(this.params.storeName, params?.path);
    const { repository, siteId, storeName } = this.params;
    return new SiteFileOperationFuture(() => attempt(() => repository.get({ siteId, storeName, path })));
  }

  /** Delete the file at `path`; succeeds when it is already gone. */
  delete(params: { path: string }): SiteFileOperationFuture<void> {
    const path = validateFilePath(this.params.storeName, params?.path);
    const { repository, siteId, storeName } = this.params;
    return new SiteFileOperationFuture(() => attempt(() => repository.delete({ siteId, storeName, path })));
  }

  /**
   * Write the file at `file` on disk to `path`, with the content type as
   * given; the node client alone. The file goes straight to the storage
   * with an upload target the API mints.
   */
  put(params: { path: string; file: string; contentType: string }): SiteFileOperationFuture<WaldeFile> {
    const path = validateFilePath(this.params.storeName, params?.path);
    if (typeof params.file !== 'string' || params.file.length === 0) {
      throw new WaldeValidationError(`A put to the file store "${this.params.storeName}" takes the path of a file on disk as file.`, { fileStore: this.params.storeName });
    }
    if (typeof params.contentType !== 'string' || !WRITE_CONTENT_TYPE_PATTERN.test(params.contentType) || !params.contentType.includes('/')) {
      throw new WaldeValidationError(
        `A put to the file store "${this.params.storeName}" needs a contentType such as "application/pdf": a printable string of at most 255 characters holding a "/".`,
        { fileStore: this.params.storeName },
      );
    }
    const { repository, transfer, siteId, storeName } = this.params;
    return new SiteFileOperationFuture(() => new PutSiteFile(repository, transfer).execute({
      siteId, storeName, path, filePath: params.file, contentType: params.contentType,
    }));
  }

  /**
   * A download target of five minutes for the file at `path`, on both
   * clients; with `destPath`, the node client streams the file there.
   */
  download(params: { path: string; destPath: string }): SiteFileOperationFuture<SiteFileDownload>;
  download(params: { path: string }): SiteFileOperationFuture<WaldeDownloadTarget>;
  download(params: { path: string; destPath?: string }): SiteFileOperationFuture<SiteFileDownload> | SiteFileOperationFuture<WaldeDownloadTarget> {
    const path = validateFilePath(this.params.storeName, params?.path);
    const { repository, transfer, siteId, storeName } = this.params;
    const destPath = params.destPath;
    if (destPath === undefined) {
      return new SiteFileOperationFuture(() => attempt(() => repository.downloadTarget({ siteId, storeName, path })));
    }
    if (typeof destPath !== 'string' || destPath.length === 0) {
      throw new WaldeValidationError(`A download from the file store "${storeName}" to a path takes a non-empty destPath.`, { fileStore: storeName });
    }
    return new SiteFileOperationFuture(() => new DownloadSiteFile(repository, transfer).execute({ siteId, storeName, path, destPath }));
  }

  async resolve(): Promise<Result<never, string>> {
    throw new WaldeUsageError('SiteFileStoreFuture is a navigation future and cannot be resolved directly. Call .list({ prefix }), .get({ path }), .put(...), .download(...) or .delete({ path }).');
  }
}
