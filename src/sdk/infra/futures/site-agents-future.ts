import { Future, type Result, err, ok } from '@/std';

import type { SiteAgent, SiteAgentsOffer } from '@/sdk/domain/entities/site-agent';
import { type WaldeError, WaldeUsageError } from '@/sdk/domain/errors';
import { toWaldeError } from '@/sdk/domain/errors/to-walde-error';
import type { ISiteAgentsRepository } from '@/sdk/domain/ports/out/site-agents-repository';

/** `admin.site({ id }).agents()`: the agents of the site that people can talk with. It only navigates: `.list()` answers them, by name, and `.offer()` also whether the user has an Inbox. */
export class SiteAgentsFuture extends Future<never, never> {
  constructor(private readonly repository: ISiteAgentsRepository, private readonly siteId: string) {
    super({ parent: undefined as never });
  }

  list(): SiteAgentsListFuture {
    return new SiteAgentsListFuture(this.repository, this.siteId);
  }

  offer(): SiteAgentsOfferFuture {
    return new SiteAgentsOfferFuture(this.repository, this.siteId);
  }

  async resolve(): Promise<Result<never, string>> {
    throw new WaldeUsageError('SiteAgentsFuture is a navigation future and cannot be resolved directly. Call .list() or .offer().');
  }
}

/** Terminal future of the list. */
export class SiteAgentsListFuture extends Future<SiteAgent[], never> {
  constructor(private readonly repository: ISiteAgentsRepository, private readonly siteId: string) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<SiteAgent[], WaldeError>> {
    try {
      return ok([...(await this.repository.read(this.siteId)).agents]);
    } catch (error) {
      return err(toWaldeError(error));
    }
  }
}

/** Terminal future of the agents together with what else the site says about the user. */
export class SiteAgentsOfferFuture extends Future<SiteAgentsOffer, never> {
  constructor(private readonly repository: ISiteAgentsRepository, private readonly siteId: string) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<SiteAgentsOffer, WaldeError>> {
    try {
      return ok(await this.repository.read(this.siteId));
    } catch (error) {
      return err(toWaldeError(error));
    }
  }
}
