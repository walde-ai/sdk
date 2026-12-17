import type { Option } from '@/std';

import type { SiteTaskError } from '@/sdk/domain/entities/site-task-error';

export interface FindSiteTaskErrorRepoInput {
  readonly siteId: string;
  readonly errorId: string;
}

export interface SiteTaskErrorRepository {
  /** The failure behind the id on one of the caller's sites, or `none()` when no failure line carries it. */
  find(input: FindSiteTaskErrorRepoInput): Promise<Option<SiteTaskError>>;
}
