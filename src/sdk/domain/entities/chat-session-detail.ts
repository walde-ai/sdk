export interface ChatSessionDetailMessage {
  role: string;
  text: string;
  /**
   * The files the tenant attached to this user message, present when the
   * message carried attachments. Absent (or empty) for messages without
   * attachments and for assistant messages. Each entry carries the durable
   * `refKey` naming the object under `chat-attachments/` (the v9 contract;
   * rows recorded before the durable chat attachments work are backfilled to
   * the empty string server-side).
   */
  attachments?: Array<{ refKey: string; fileName: string; contentType: string }>;
}

export interface ChatSessionDetail {
  chatId: string;
  agent: string;
  projectId: string | null;
  updatedAt: string;
  messages: ChatSessionDetailMessage[];
}
