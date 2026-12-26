import { Future, Result, err, ok } from '@/std';

import type { InboxNotesPage } from '@/sdk/domain/entities/inbox-note';
import type { ListPageInput } from '@/sdk/domain/entities/list-page';
import { WaldeError } from '@/sdk/domain/errors';
import { toWaldeError } from '@/sdk/domain/errors/to-walde-error';
import type { InboxNotesRepository } from '@/sdk/domain/ports/out/inbox-notes-repository';

export interface NotesPageFutureParams {
  readonly inboxNotesRepo: InboxNotesRepository;
  readonly input: ListPageInput;
}

/** `inbox().notes({ limit, cursor, query })`: one page of the caller's notes. */
export class NotesPageFuture extends Future<InboxNotesPage, never> {
  constructor(private readonly params: NotesPageFutureParams) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<InboxNotesPage, WaldeError>> {
    try {
      return ok(await this.params.inboxNotesRepo.list(this.params.input));
    } catch (error) {
      return err(toWaldeError(error));
    }
  }
}
