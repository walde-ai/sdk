import { Result, err, ok } from '@/std';

import type { WaldeFile } from '@/sdk/domain/entities/file';
import type { ISiteFileTransfer } from '@/sdk/domain/ports/out/site-file-transfer';
import type { SiteFilesRepository } from '@/sdk/domain/ports/out/site-files-repository';

/** The sentence a browser admin client answers a transfer from or to a path with. */
export const SITE_FILE_TRANSFER_UNSUPPORTED = 'File transfer from or to a path is not supported in browser contexts. Use the Node admin client.';

export interface PutSiteFileInput {
  readonly siteId: string;
  readonly storeName: string;
  readonly path: string;
  readonly filePath: string;
  readonly contentType: string;
}

/**
 * `PutSiteFile` writes a file from disk into a site's file store: it reads
 * the file's size, requests an upload target for the path and the content
 * type as given, posts the file with it, and reads the stored file back.
 * Every failure resolves to its sentence: the API's `metadata.error`, or
 * the storage's refusal.
 */
export class PutSiteFile {
  constructor(
    private readonly repository: SiteFilesRepository,
    private readonly transfer: ISiteFileTransfer | null,
  ) {}

  async execute(input: PutSiteFileInput): Promise<Result<WaldeFile, string>> {
    const transfer = this.transfer;
    if (transfer === null) {
      return err(SITE_FILE_TRANSFER_UNSUPPORTED);
    }
    try {
      await transfer.sizeOf(input.filePath);
      const target = await this.repository.uploadTarget({
        siteId: input.siteId,
        storeName: input.storeName,
        path: input.path,
        contentType: input.contentType,
      });
      await transfer.upload(target, input.filePath, input.contentType);
      const stored = await this.repository.get({ siteId: input.siteId, storeName: input.storeName, path: input.path });
      if (stored.isNone()) {
        return err(`The upload of "${input.path}" finished, but the file store "${input.storeName}" does not hold it.`);
      }
      return ok(stored.value);
    } catch (error) {
      return err(error instanceof Error ? error.message : String(error));
    }
  }
}
