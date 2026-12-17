import { Option, Result, err, ok } from '@/std';

import type { SiteTaskError } from '@/sdk/domain/entities/site-task-error';
import type { FindSiteTaskErrorRepoInput, SiteTaskErrorRepository } from '@/sdk/domain/ports/out/site-task-error-repository';

export class FindSiteTaskError {
  constructor(private readonly siteTaskErrorRepo: SiteTaskErrorRepository) {}

  async execute(input: FindSiteTaskErrorRepoInput): Promise<Result<Option<SiteTaskError>, string>> {
    try {
      return ok(await this.siteTaskErrorRepo.find(input));
    } catch (error) {
      return err(error instanceof Error ? error.message : String(error));
    }
  }
}
