import { ChannelId } from '@/sdk/domain/entities/channel-id';

/** One conversation of the calling user, as the agent-facing listing serves it. */
export interface UserConversationSummary {
  readonly chatId: string;
  readonly title: string;
  readonly agent: string;
  readonly channel: ChannelId;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly lastMessagePreview: string;
}

/** The conversations listing's request: the limit bound and the optional case-insensitive query. */
export interface ConversationsListInput {
  readonly limit: number;
  readonly query: string;
}
