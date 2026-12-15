import { WaldeConfigurationError } from '@/sdk/domain/errors';
import type { WaldeAdmin } from '@/sdk/infra/futures/walde-admin-future';
import { Future, Result, ok } from '@/std';

import { SiteCloudApiDirectoryFuture } from './site-cloud-api-directory-future';
import { SiteCloudApiFileFuture } from './site-cloud-api-file-future';

export interface SiteCloudApiFutureParams {
  parent: WaldeAdmin;
  siteId: string;
}

/**
 * The parameters the push chain takes: the APIs source, the stores directory,
 * and the user pools directory. `apis` is the handlers directory and `path` a
 * single handler file; `stores` and `userPools` are the sibling directories,
 * existing or not — a missing directory means none.
 */
export interface SiteCloudApiDirectoryParams {
  apis: string;
  stores: string;
  userPools: string;
}

export interface SiteCloudApiFileParams {
  path: string;
  stores: string;
  userPools: string;
}

/**
 * The chain that pushed a site's Cloud APIs before tasks existed. It
 * delegates to the task push, reading every file as a handler of the
 * legacy APIs directory, so a caller that names it pushes exactly what it
 * always did.
 */
export class SiteCloudApiFuture extends Future<SiteCloudApiFuture, WaldeAdmin> {
  private readonly siteId: string;

  constructor(params: SiteCloudApiFutureParams) {
    super({ parent: params.parent });
    this.siteId = params.siteId;
  }

  file(params: SiteCloudApiFileParams): SiteCloudApiFileFuture {
    if (!params.path) {
      throw new WaldeConfigurationError('File path is required for cloud api file push');
    }
    if (!params.stores) {
      throw new WaldeConfigurationError('The stores directory is required for cloud api file push, existing or not; a missing directory means no stores');
    }
    if (!params.userPools) {
      throw new WaldeConfigurationError('The user pools directory is required for cloud api file push, existing or not; a missing directory means no user pools');
    }
    return new SiteCloudApiFileFuture({
      parent: this.parent,
      siteId: this.siteId,
      filePath: params.path,
      storesDirectoryPath: params.stores,
      userPoolsDirectoryPath: params.userPools,
    });
  }

  directory(params: SiteCloudApiDirectoryParams): SiteCloudApiDirectoryFuture {
    if (!params.apis) {
      throw new WaldeConfigurationError('The APIs directory is required for cloud api directory push');
    }
    if (!params.stores) {
      throw new WaldeConfigurationError('The stores directory is required for cloud api directory push, existing or not; a missing directory means no stores');
    }
    if (!params.userPools) {
      throw new WaldeConfigurationError('The user pools directory is required for cloud api directory push, existing or not; a missing directory means no user pools');
    }
    return new SiteCloudApiDirectoryFuture({
      parent: this.parent,
      siteId: this.siteId,
      directoryPath: params.apis,
      storesDirectoryPath: params.stores,
      userPoolsDirectoryPath: params.userPools,
    });
  }

  async resolve(): Promise<Result<SiteCloudApiFuture, never>> {
    return ok(this);
  }
}
