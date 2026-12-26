import { Future, Result } from '@/std';

import type { ListPageInput } from '@/sdk/domain/entities/list-page';
import { WaldeUsageError } from '@/sdk/domain/errors';
import type { InboxNotesRepository } from '@/sdk/domain/ports/out/inbox-notes-repository';

import { NoteFuture } from './note-future';
import { NotesPageFuture } from './notes-page-future';

export interface InboxFutureParams {
  readonly inboxNotesRepo: InboxNotesRepository;
}

/** `admin.inbox()`: the notes that agents of the business left for the caller. Never mediated. */
export class InboxFuture extends Future<never, never> {
  constructor(private readonly params: InboxFutureParams) {
    super({ parent: undefined as never });
  }

  notes(input: ListPageInput = {}): NotesPageFuture {
    return new NotesPageFuture({ ...this.params, input });
  }

  note({ id }: { readonly id: string }): NoteFuture {
    return new NoteFuture({ ...this.params, noteId: id });
  }

  async resolve(): Promise<Result<never, string>> {
    throw new WaldeUsageError('InboxFuture is a navigation future and cannot be resolved directly. Call .notes() or .note({ id }).');
  }
}
