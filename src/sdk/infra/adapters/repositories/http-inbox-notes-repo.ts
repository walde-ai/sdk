import type { InboxNoteDetail, InboxNotesPage } from '@/sdk/domain/entities/inbox-note';
import { type ListPageInput, listPageQueryOf } from '@/sdk/domain/entities/list-page';
import type { BackendCommunication } from '@/sdk/domain/ports/out/backend-communication';
import type { InboxNotesRepository } from '@/sdk/domain/ports/out/inbox-notes-repository';

const NOTES_PATH = '/v1/inbox/notes';

/** {@link InboxNotesRepository} over the routes under `/v1/inbox/notes`. */
export class HttpInboxNotesRepository implements InboxNotesRepository {
  constructor(private readonly backend: BackendCommunication) {}

  async list(input: ListPageInput): Promise<InboxNotesPage> {
    return this.backend.get<InboxNotesPage>(`${NOTES_PATH}?${listPageQueryOf(input)}`);
  }

  async get(noteId: string): Promise<InboxNoteDetail> {
    return this.backend.get<InboxNoteDetail>(pathOf(noteId));
  }

  async markRead(noteId: string): Promise<{ readonly readAt: string }> {
    return this.backend.post<{ readAt: string }>(`${pathOf(noteId)}/read`);
  }

  async delete(noteId: string): Promise<void> {
    await this.backend.delete<unknown>(pathOf(noteId));
  }

  async restore(noteId: string): Promise<void> {
    await this.backend.post<unknown>(`${pathOf(noteId)}/restore`);
  }
}

function pathOf(noteId: string): string {
  return `${NOTES_PATH}/${encodeURIComponent(noteId)}`;
}
