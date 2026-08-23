export interface ChatSessionDetailMessage {
  role: string;
  text: string;
  /**
   * The files the tenant attached to this user message, present when the
   * message carried attachments. Absent (or empty) for messages without
   * attachments and for assistant messages.
   */
  attachments?: Array<{ stagingKey: string; fileName: string; contentType: string }>;
}

export interface ChatSessionDetail {
  chatId: string;
  agent: string;
  projectId: string | null;
  updatedAt: string;
  messages: ChatSessionDetailMessage[];
}
