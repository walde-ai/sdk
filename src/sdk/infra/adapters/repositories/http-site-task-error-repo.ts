import { Option, none, some } from '@/std';

import type { SiteTaskError } from '@/sdk/domain/entities/site-task-error';
import { WaldeValidationError } from '@/sdk/domain/errors';
import type { FindSiteTaskErrorRepoInput, SiteTaskErrorRepository } from '@/sdk/domain/ports/out/site-task-error-repository';
import { ApiClient } from '@/sdk/infra/adapters/api-client';

interface TaskErrorApiData extends SiteTaskError {
  readonly apiVersion?: string;
}

/** The API's 404 for a search that read every task log group and found no line: a miss, not an error. */
const NOT_FOUND_PREFIX = 'task-error/not-found:';

export class HttpSiteTaskErrorRepository implements SiteTaskErrorRepository {
  constructor(private readonly apiClient: ApiClient) {}

  async find(input: FindSiteTaskErrorRepoInput): Promise<Option<SiteTaskError>> {
    try {
      const data = await this.apiClient.post<TaskErrorApiData>(
        `/v1/sites/${encodeURIComponent(input.siteId)}/task-errors/find`,
        { errorId: input.errorId },
      );
      const { apiVersion: _apiVersion, ...found } = data;
      void _apiVersion;
      return some(found);
    } catch (error) {
      if (error instanceof WaldeValidationError && error.message.startsWith(NOT_FOUND_PREFIX)) {
        return none();
      }
      throw error;
    }
  }
}
