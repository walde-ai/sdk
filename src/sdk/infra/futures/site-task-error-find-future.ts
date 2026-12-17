import { Future, Option, Result } from '@/std';

import type { SiteTaskError } from '@/sdk/domain/entities/site-task-error';
import { FindSiteTaskError } from '@/sdk/domain/interactors/site-task-error/find-site-task-error';
import type { SiteTaskErrorRepository } from '@/sdk/domain/ports/out/site-task-error-repository';

export interface SiteTaskErrorFindFutureParams {
  readonly siteTaskErrorRepo: SiteTaskErrorRepository;
  readonly siteId: string;
  readonly errorId: string;
}

/**
 * Looks one error id up on a site: `ok(some(error))` when a failure line
 * carries it, `ok(none())` when none does in the last thirty days, `err`
 * with the API's message otherwise. Never mediated: a failure can be logged
 * at any moment, so a cached miss would hide it.
 */
export class SiteTaskErrorFindFuture extends Future<Option<SiteTaskError>, never> {
  private readonly params: SiteTaskErrorFindFutureParams;

  constructor(params: SiteTaskErrorFindFutureParams) {
    super({ parent: undefined as never });
    this.params = params;
  }

  async resolve(): Promise<Result<Option<SiteTaskError>, string>> {
    return await new FindSiteTaskError(this.params.siteTaskErrorRepo).execute({
      siteId: this.params.siteId,
      errorId: this.params.errorId,
    });
  }
}
