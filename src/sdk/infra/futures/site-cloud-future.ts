import type { WaldeAdmin } from '@/sdk/infra/futures/walde-admin-future';
import { Future, Result, ok } from '@/std';

import { SiteCloudApiFuture } from './site-cloud-api-future';
import { SiteCloudTasksFuture } from './site-cloud-tasks-future';
import { SiteCloudVersionsFuture } from './site-cloud-versions-future';

export interface SiteCloudFutureParams {
  parent: WaldeAdmin;
  siteId: string;
}

/**
 * The cloud code of a site: its tasks and its stores. `tasks()` is the
 * chain every task is pushed through; `api()` is the same push under the
 * name it carried while every task was a Cloud API. `versions()` lists what
 * the pushes published, and blocks a harmful version.
 */
export class SiteCloudFuture extends Future<SiteCloudFuture, WaldeAdmin> {
  private readonly siteId: string;

  constructor(params: SiteCloudFutureParams) {
    super({ parent: params.parent });
    this.siteId = params.siteId;
  }

  tasks(): SiteCloudTasksFuture {
    return new SiteCloudTasksFuture({
      parent: this.parent,
      siteId: this.siteId,
    });
  }

  api(): SiteCloudApiFuture {
    return new SiteCloudApiFuture({
      parent: this.parent,
      siteId: this.siteId,
    });
  }

  versions(): SiteCloudVersionsFuture {
    return new SiteCloudVersionsFuture(this.parent.siteVersionsRepo, this.siteId);
  }

  async resolve(): Promise<Result<SiteCloudFuture, never>> {
    return ok(this);
  }
}
