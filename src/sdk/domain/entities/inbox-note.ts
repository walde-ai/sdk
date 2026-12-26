/** A note that an agent of the business left for the caller, as the list has it. */
export interface InboxNote {
  readonly noteId: string;
  readonly title: string;
  /** The display name of the agent that wrote it. */
  readonly agentName: string;
  readonly siteId: string;
  /** ISO instant. */
  readonly createdAt: string;
  /** ISO instant of the first reading, empty while it is unread. */
  readonly readAt: string;
}

/** One note, opened. Reading it does not mark it as read. */
export interface InboxNoteDetail extends InboxNote {
  /** Markdown. */
  readonly text: string;
}

/** One page of notes, the newest first. It can hold fewer than asked for, or none, and still have a next one. */
export interface InboxNotesPage {
  readonly notes: InboxNote[];
  /** What the next page is asked for with, empty at the end. */
  readonly cursor: string;
}
