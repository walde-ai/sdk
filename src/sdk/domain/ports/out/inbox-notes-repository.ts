import type { InboxNoteDetail, InboxNotesPage } from '@/sdk/domain/entities/inbox-note';
import type { ListPageInput } from '@/sdk/domain/entities/list-page';

/** Port for the notes in the caller's own Inbox. The API takes the person from the credential. */
export interface InboxNotesRepository {
  list(input: ListPageInput): Promise<InboxNotesPage>;
  get(noteId: string): Promise<InboxNoteDetail>;
  markRead(noteId: string): Promise<{ readonly readAt: string }>;
  delete(noteId: string): Promise<void>;
  /** Brings a note back within a day of its deletion. */
  restore(noteId: string): Promise<void>;
}
