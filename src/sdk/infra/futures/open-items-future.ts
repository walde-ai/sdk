import { Future, Result, err, ok } from '@/std';

import type { OpenItem } from '@/sdk/domain/entities/open-item';
import { WaldeError, WaldeUsageError } from '@/sdk/domain/errors';
import { toWaldeError } from '@/sdk/domain/errors/to-walde-error';
import type { OpenItemsRepository } from '@/sdk/domain/ports/out/open-items-repository';

export interface OpenItemsFutureParams {
  readonly openItemsRepo: OpenItemsRepository;
}

/** `openItems().list()`: what waits for a person, newest first (`GET /v1/open-items`). */
export class OpenItemsListFuture extends Future<OpenItem[], never> {
  constructor(private readonly params: OpenItemsFutureParams) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<OpenItem[], WaldeError>> {
    try {
      return ok(await this.params.openItemsRepo.list());
    } catch (error) {
      return err(toWaldeError(error));
    }
  }
}

/**
 * `admin.openItems()` (spec issues/2026-12-22-hub-ux, spec-05): what waits
 * for a person across the tenant's projects, for root users. Never mediated:
 * the list is computed at each read.
 */
export class OpenItemsFuture extends Future<never, never> {
  constructor(private readonly params: OpenItemsFutureParams) {
    super({ parent: undefined as never });
  }

  list(): OpenItemsListFuture {
    return new OpenItemsListFuture(this.params);
  }

  async resolve(): Promise<Result<never, string>> {
    throw new WaldeUsageError('OpenItemsFuture is a navigation future and cannot be resolved directly. Call .list().');
  }
}
