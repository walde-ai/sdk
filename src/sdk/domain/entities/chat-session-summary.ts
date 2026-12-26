import type { ConversationAgentInfo } from './conversation-agent';

export interface ChatSessionSummary extends ConversationAgentInfo {
  chatId: string;
  agent: string;
  projectId: string | null;
  briefId: string;
  updatedAt: string;
  title: string;
  lastMessagePreview: string;
  terminated: boolean;
  /** ISO instant the agent began to wait for the person's answer; `''` when it waits for nothing. */
  waitingSince: string;
}
