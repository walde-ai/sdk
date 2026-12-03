import { ApiClient } from '@/sdk/infra/adapters/api-client';
import {
  ConversationResourceSummary,
  ConversationResourceAddInput,
  ConversationResourceAddResult,
} from '@/sdk/domain/entities/conversation-resource';

/**
 * The container-facing context surface (spec
 * `issues/2026-11-01-chat-context-04-context-acquisition`) over
 * `GET`/`POST /v1/conversation-resources` behind the chat-bound run
 * token — the endpoints the container's
 * `conversation_add_resource` tool rides.
 */
export class HttpConversationResourcesRepository {
  private static readonly BASE_PATH = '/v1/conversation-resources';

  constructor(private readonly apiClient: ApiClient) {}

  async list(): Promise<ConversationResourceSummary[]> {
    const data = await this.apiClient.get<{ resources: ConversationResourceSummary[] }>(
      HttpConversationResourcesRepository.BASE_PATH,
    );
    return data.resources;
  }

  async add(input: ConversationResourceAddInput): Promise<ConversationResourceAddResult> {
    const data = await this.apiClient.post<{
      alreadyPresent: boolean;
      bundle: Omit<ConversationResourceAddResult, 'alreadyPresent'>;
    }>(HttpConversationResourcesRepository.BASE_PATH, { type: input.type, id: input.id });
    return {
      alreadyPresent: data.alreadyPresent,
      ...data.bundle,
    };
  }
}
