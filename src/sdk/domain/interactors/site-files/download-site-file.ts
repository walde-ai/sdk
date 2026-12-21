import { Result, err, ok } from '@/std';

import type { ISiteFileTransfer } from '@/sdk/domain/ports/out/site-file-transfer';
import type { SiteFilesRepository } from '@/sdk/domain/ports/out/site-files-repository';
import { SITE_FILE_TRANSFER_UNSUPPORTED } from './put-site-file';

export interface DownloadSiteFileInput {
  readonly siteId: string;
  readonly storeName: string;
  readonly path: string;
  readonly destPath: string;
}

/** What a download to a path wrote. */
export interface SiteFileDownload {
  readonly path: string;
  readonly destPath: string;
}

/**
 * `DownloadSiteFile` requests a download target for a file and streams the
 * answer to `destPath`. Every failure resolves to its sentence.
 */
export class DownloadSiteFile {
  constructor(
    private readonly repository: SiteFilesRepository,
    private readonly transfer: ISiteFileTransfer | null,
  ) {}

  async execute(input: DownloadSiteFileInput): Promise<Result<SiteFileDownload, string>> {
    const transfer = this.transfer;
    if (transfer === null) {
      return err(SITE_FILE_TRANSFER_UNSUPPORTED);
    }
    try {
      const target = await this.repository.downloadTarget({ siteId: input.siteId, storeName: input.storeName, path: input.path });
      await transfer.download(target.url, input.destPath);
      return ok({ path: input.path, destPath: input.destPath });
    } catch (error) {
      return err(error instanceof Error ? error.message : String(error));
    }
  }
}
