import type { ChatSessionSummary } from './chat-session-summary';

/** One page of conversations, the newest first. It can hold fewer than asked for, or none, and still have a next one. */
export interface ChatsPage {
  readonly chats: ChatSessionSummary[];
  /** What the next page is asked for with, empty at the end. */
  readonly cursor: string;
}
