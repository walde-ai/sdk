import { Future, Result, ok, err } from '@/std';

import { UserConversationSummary, ConversationsListInput } from '@/sdk/domain/entities/user-conversation-summary';
import { HttpConversationsRepository } from '@/sdk/infra/adapters/repositories/http-conversations-repo';
import type { WaldeAdmin } from './walde-admin-future';

export const CONVERSATIONS_DEFAULT_LIMIT = 20;
export const CONVERSATIONS_MAX_LIMIT = 50;

/**
 * The agent-facing conversations read (spec
 * issues/2026-10-25-channels-telegram): the user's conversations ordered
 * by `updatedAt` descending, bounded by the limit (default 20, maximum
 * 50), with the optional case-insensitive query filtering over title and
 * last-message preview. Backed by `GET /v1/conversations` behind the
 * chat-bound run token the container's SDK client already presents.
 */
export class ConversationsFuture extends Future<UserConversationSummary[], WaldeAdmin> {
  private readonly input?: ConversationsListInput;

  constructor(config: {
    parent: WaldeAdmin;
    conversationsRepo: HttpConversationsRepository;
    input?: ConversationsListInput;
  }) {
    super({ parent: config.parent });
    this.conversationsRepo = config.conversationsRepo;
    this.input = config.input;
  }

  private readonly conversationsRepo: HttpConversationsRepository;

  /** Clones the future with a listing request, resolved lazily (`briefs.forProject`'s immutable-future pattern). */
  list(input: ConversationsListInput): ConversationsFuture {
    return new ConversationsFuture({
      parent: this.parent as WaldeAdmin,
      conversationsRepo: this.conversationsRepo,
      input,
    });
  }

  async resolve(): Promise<Result<UserConversationSummary[], string>> {
    const effective: ConversationsListInput = this.input ?? { limit: CONVERSATIONS_DEFAULT_LIMIT, query: '' };
    if (effective.limit < 1 || effective.limit > CONVERSATIONS_MAX_LIMIT) {
      return err(`limit must be between 1 and ${CONVERSATIONS_MAX_LIMIT}`);
    }
    try {
      return ok(await this.conversationsRepo.list(effective));
    } catch (error: unknown) {
      return err(error instanceof Error ? error.message : String(error));
    }
  }
}
