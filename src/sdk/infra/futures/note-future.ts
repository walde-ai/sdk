import { Future, Result, err, ok } from '@/std';

import type { InboxNoteDetail } from '@/sdk/domain/entities/inbox-note';
import { WaldeError } from '@/sdk/domain/errors';
import { toWaldeError } from '@/sdk/domain/errors/to-walde-error';
import type { InboxNotesRepository } from '@/sdk/domain/ports/out/inbox-notes-repository';

export interface NoteFutureParams {
  readonly inboxNotesRepo: InboxNotesRepository;
  readonly noteId: string;
}

/** One change of a note, sent when it is resolved. */
export class NoteOperationFuture<Value> extends Future<Value, never> {
  constructor(private readonly run: () => Promise<Value>) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<Value, WaldeError>> {
    try {
      return ok(await this.run());
    } catch (error) {
      return err(toWaldeError(error));
    }
  }
}

/** `inbox().note({ id })`: resolves to the note with its text, and does not mark it as read. */
export class NoteFuture extends NoteOperationFuture<InboxNoteDetail> {
  constructor(private readonly params: NoteFutureParams) {
    super(() => params.inboxNotesRepo.get(params.noteId));
  }

  /** Resolves to the time of the first reading, also when it was read before. */
  markRead(): NoteOperationFuture<{ readonly readAt: string }> {
    return new NoteOperationFuture(() => this.params.inboxNotesRepo.markRead(this.params.noteId));
  }

  delete(): NoteOperationFuture<void> {
    return new NoteOperationFuture(() => this.params.inboxNotesRepo.delete(this.params.noteId));
  }

  /** Brings the note back within a day of its deletion. */
  restore(): NoteOperationFuture<void> {
    return new NoteOperationFuture(() => this.params.inboxNotesRepo.restore(this.params.noteId));
  }
}
