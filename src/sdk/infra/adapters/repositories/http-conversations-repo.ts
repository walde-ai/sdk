import { ApiClient } from '@/sdk/infra/adapters/api-client';
import { UserConversationSummary, ConversationsListInput } from '@/sdk/domain/entities/user-conversation-summary';

/**
 * The agent-facing conversations read (spec
 * issues/2026-10-25-channels-telegram): `GET /v1/conversations` behind the
 * chat-bound run token — the endpoint the container tools ride.
 */
export class HttpConversationsRepository {
  private static readonly BASE_PATH = '/v1/conversations';

  constructor(private readonly apiClient: ApiClient) {}

  async list(input: ConversationsListInput): Promise<UserConversationSummary[]> {
    const params = new URLSearchParams({ limit: String(input.limit) });
    if (input.query !== '') {
      params.set('query', input.query);
    }
    const data = await this.apiClient.get<{ conversations: UserConversationSummary[] }>(
      `${HttpConversationsRepository.BASE_PATH}?${params.toString()}`,
    );
    return data.conversations;
  }
}
