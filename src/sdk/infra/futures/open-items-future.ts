import { Future, Result, err, ok } from '@/std';

import type { CommandDescriptor } from '@/sdk/domain/entities/command-descriptor';
import type { OpenItem } from '@/sdk/domain/entities/open-item';
import { deserializeResult } from '@/sdk/domain/entities/serialized-result';
import { WaldeError, WaldeUsageError } from '@/sdk/domain/errors';
import { toWaldeError } from '@/sdk/domain/errors/to-walde-error';
import type { MediableFuture } from '@/sdk/domain/ports/in/mediable-future';
import type { FutureMediator } from '@/sdk/domain/ports/out/future-mediator';
import type { OpenItemsRepository } from '@/sdk/domain/ports/out/open-items-repository';
import { consultMediator } from './consult-mediator';

export interface OpenItemsFutureParams {
  readonly openItemsRepo: OpenItemsRepository;
  readonly mediator?: FutureMediator;
}

/** `openItems().list()`: what waits for a person, newest first (`GET /v1/open-items`). The mediated `open-items.list`. */
export class OpenItemsListFuture extends Future<OpenItem[], never> implements MediableFuture {
  constructor(private readonly params: OpenItemsFutureParams) {
    super({ parent: undefined as never });
  }

  dehydrate(): CommandDescriptor {
    return { op: 'open-items.list', params: {} };
  }

  async resolve(): Promise<Result<OpenItem[], WaldeError>> {
    const mediated = await consultMediator(this.params.mediator, this.dehydrate());
    if (mediated !== null) {
      const result = deserializeResult<OpenItem[]>(mediated);
      return result.isErr() ? err(toWaldeError(result.error)) : result;
    }
    try {
      return ok(await this.params.openItemsRepo.list());
    } catch (error) {
      return err(toWaldeError(error));
    }
  }
}

/**
 * `admin.openItems()` (spec issues/2026-12-22-hub-ux, spec-05): what waits
 * for a person across the projects they see.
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
