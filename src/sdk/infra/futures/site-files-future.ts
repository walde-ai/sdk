import { Future, Result, err, ok } from '@/std';

import { RESOURCE_NAME_PATTERN } from '@/sdk/domain/entities/resource-names';
import type { SiteFileStore } from '@/sdk/domain/entities/site-file-store';
import { WaldeUsageError, WaldeValidationError } from '@/sdk/domain/errors';
import type { ISiteFileTransfer } from '@/sdk/domain/ports/out/site-file-transfer';
import type { SiteFilesRepository } from '@/sdk/domain/ports/out/site-files-repository';
import { SiteFileOperationFuture, SiteFileStoreFuture } from './site-file-store-future';

export interface SiteFilesFutureParams {
  readonly repository: SiteFilesRepository;
  /** The node client's transfer; `null` on the browser client. */
  readonly transfer: ISiteFileTransfer | null;
  readonly siteId: string;
}

/**
 * `admin.site({ id }).files()`: the site's file stores. It only navigates:
 * `.list()` answers the stores from the site's registry, sorted by name,
 * and `.store({ name })` reaches one.
 */
export class SiteFilesFuture extends Future<never, never> {
  constructor(private readonly params: SiteFilesFutureParams) {
    super({ parent: undefined as never });
  }

  list(): SiteFileOperationFuture<SiteFileStore[]> {
    const { repository, siteId } = this.params;
    return new SiteFileOperationFuture(async () => {
      try {
        return ok(await repository.list(siteId));
      } catch (error) {
        return err(error instanceof Error ? error.message : String(error));
      }
    });
  }

  store(params: { name: string }): SiteFileStoreFuture {
    if (typeof params?.name !== 'string' || !RESOURCE_NAME_PATTERN.test(params.name)) {
      throw new WaldeValidationError(
        `Invalid file store name "${String(params?.name)}": a file store name is one to sixty lowercase letters, digits or dashes and never starts or ends with a dash.`,
        { fileStore: params?.name },
      );
    }
    return new SiteFileStoreFuture({ ...this.params, storeName: params.name });
  }

  async resolve(): Promise<Result<never, string>> {
    throw new WaldeUsageError('SiteFilesFuture is a navigation future and cannot be resolved directly. Call .list() or .store({ name }).');
  }
}
