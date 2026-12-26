import { ChatSessionRepository } from '@/sdk/domain/ports/out/chat-session-repository';
import { ChatSessionSummary } from '@/sdk/domain/entities/chat-session-summary';
import { ChatSessionDetail } from '@/sdk/domain/entities/chat-session-detail';
import type { ChatsPage } from '@/sdk/domain/entities/chats-page';
import { type ListPageInput, listPageQueryOf } from '@/sdk/domain/entities/list-page';
import type { AnswerWorkflowRequestInput, WorkflowRequestAnswerOutcome } from '@/sdk/domain/entities/workflow-request-answer';
import { WaldeWorkflowRequestError } from '@/sdk/domain/errors/walde-workflow-request-error';
import { ApiClient } from '@/sdk/infra/adapters/api-client';

export class HttpChatSessionRepository implements ChatSessionRepository {
  private static readonly BASE_PATH = '/v1/chats';

  constructor(private readonly apiClient: ApiClient) {}

  async list(): Promise<ChatSessionSummary[]> {
    const data = await this.apiClient.get<{ chats: ChatSessionSummary[] }>(
      HttpChatSessionRepository.BASE_PATH
    );
    return data.chats;
  }

  async listPage(input: ListPageInput): Promise<ChatsPage> {
    return this.apiClient.get<ChatsPage>(`${HttpChatSessionRepository.BASE_PATH}?${listPageQueryOf(input)}`);
  }

  async get(chatId: string): Promise<ChatSessionDetail> {
    return this.apiClient.get<ChatSessionDetail>(
      `${HttpChatSessionRepository.BASE_PATH}/${chatId}`
    );
  }

  async answerWorkflowRequest({ answer, chatId, requestId }: AnswerWorkflowRequestInput): Promise<WorkflowRequestAnswerOutcome> {
    const path = `${HttpChatSessionRepository.BASE_PATH}/${encodeURIComponent(chatId)}/workflow-requests/${encodeURIComponent(requestId)}/answer`;
    try {
      return await this.apiClient.post<WorkflowRequestAnswerOutcome>(path, { answer });
    } catch (error) {
      throw toWorkflowRequestFailure(error);
    }
  }
}

const CODE_PATTERN = /^(workflow(?:-request)?\/[a-z0-9-]+):/;

/** Only a refusal with a sentence for the person becomes a `WaldeWorkflowRequestError`. */
function toWorkflowRequestFailure(error: unknown): unknown {
  const details = (error as { details?: { statusCode?: unknown; response?: unknown } } | null)?.details;
  const metadata = (details?.response as { metadata?: { error?: unknown; sentence?: unknown } } | null | undefined)?.metadata;
  const code = typeof metadata?.error === 'string' ? CODE_PATTERN.exec(metadata.error)?.[1] : undefined;
  if (code === undefined || typeof metadata?.sentence !== 'string') {
    return error;
  }
  return new WaldeWorkflowRequestError(code, metadata.sentence, { statusCode: details?.statusCode });
}
