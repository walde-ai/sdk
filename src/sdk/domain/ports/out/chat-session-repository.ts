import { ChatSessionSummary } from '@/sdk/domain/entities/chat-session-summary';
import { ChatSessionDetail } from '@/sdk/domain/entities/chat-session-detail';
import type { ChatsPage } from '@/sdk/domain/entities/chats-page';
import type { ListPageInput } from '@/sdk/domain/entities/list-page';
import type { AnswerWorkflowRequestInput, WorkflowRequestAnswerOutcome } from '@/sdk/domain/entities/workflow-request-answer';

export interface ChatSessionRepository {
  list(): Promise<ChatSessionSummary[]>;
  listPage(input: ListPageInput): Promise<ChatsPage>;
  get(chatId: string): Promise<ChatSessionDetail>;
  /** @throws WaldeWorkflowRequestError when the answer started nothing */
  answerWorkflowRequest(input: AnswerWorkflowRequestInput): Promise<WorkflowRequestAnswerOutcome>;
}
