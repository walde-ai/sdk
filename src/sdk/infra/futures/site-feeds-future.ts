import { Future, type Result, err, ok } from '@/std';

import type { SiteFeed } from '@/sdk/domain/entities/site-feed';
import { WaldeUsageError } from '@/sdk/domain/errors';
import type { ISiteFeedsRepository } from '@/sdk/domain/ports/out/site-feeds-repository';

/** `admin.site({ id }).feeds()`: the site's feeds. It only navigates: `.list()` answers them, sorted by name. */
export class SiteFeedsFuture extends Future<never, never> {
  constructor(private readonly repository: ISiteFeedsRepository, private readonly siteId: string) {
    super({ parent: undefined as never });
  }

  list(): SiteFeedsListFuture {
    return new SiteFeedsListFuture(this.repository, this.siteId);
  }

  async resolve(): Promise<Result<never, string>> {
    throw new WaldeUsageError('SiteFeedsFuture is a navigation future and cannot be resolved directly. Call .list().');
  }
}

/** Terminal future of the list: the feeds, or the API's sentence. */
export class SiteFeedsListFuture extends Future<SiteFeed[], never> {
  constructor(private readonly repository: ISiteFeedsRepository, private readonly siteId: string) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<SiteFeed[], string>> {
    try {
      return ok(await this.repository.list(this.siteId));
    } catch (error) {
      return err(error instanceof Error ? error.message : String(error));
    }
  }
}
