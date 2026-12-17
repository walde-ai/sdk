import { Future, Result } from '@/std';

import { TASK_ERROR_ID_PATTERN } from '@/sdk/domain/entities/site-task-error';
import { WaldeUsageError, WaldeValidationError } from '@/sdk/domain/errors';
import type { SiteTaskErrorRepository } from '@/sdk/domain/ports/out/site-task-error-repository';

import { SiteTaskErrorFindFuture } from './site-task-error-find-future';

export interface SiteTaskErrorsFutureParams {
  readonly siteTaskErrorRepo: SiteTaskErrorRepository;
  readonly siteId: string;
}

/** The task errors of one site: a navigation future whose `find` looks an error id up. */
export class SiteTaskErrorsFuture extends Future<never, never> {
  private readonly siteTaskErrorRepo: SiteTaskErrorRepository;
  private readonly siteId: string;

  constructor(params: SiteTaskErrorsFutureParams) {
    super({ parent: undefined as never });
    this.siteTaskErrorRepo = params.siteTaskErrorRepo;
    this.siteId = params.siteId;
  }

  /** Checks the id when the chain is built, before any request. */
  find(params: { errorId: string }): SiteTaskErrorFindFuture {
    const errorId = params?.errorId;
    if (typeof errorId !== 'string' || !TASK_ERROR_ID_PATTERN.test(errorId)) {
      throw new WaldeValidationError(
        `Invalid error id "${String(errorId)}": use 1 to 128 characters of letters, digits, and + / = _ . : -`,
        { errorId },
      );
    }
    return new SiteTaskErrorFindFuture({ siteTaskErrorRepo: this.siteTaskErrorRepo, siteId: this.siteId, errorId });
  }

  async resolve(): Promise<Result<never, string>> {
    throw new WaldeUsageError('SiteTaskErrorsFuture is a navigation future and cannot be resolved directly. Call .find({ errorId }).');
  }
}
