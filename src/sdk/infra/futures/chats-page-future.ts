import { Future, Result, err, ok } from '@/std';

import type { ChatsPage } from '@/sdk/domain/entities/chats-page';
import type { ListPageInput } from '@/sdk/domain/entities/list-page';
import { WaldeError } from '@/sdk/domain/errors';
import { toWaldeError } from '@/sdk/domain/errors/to-walde-error';
import type { ChatSessionRepository } from '@/sdk/domain/ports/out/chat-session-repository';

export interface ChatsPageFutureParams {
  readonly chatSessionRepo: ChatSessionRepository;
  readonly input: ListPageInput;
}

/** `chats({ limit, cursor, query })`: one page of conversations. Never mediated, because a page moves with every message. */
export class ChatsPageFuture extends Future<ChatsPage, never> {
  constructor(private readonly params: ChatsPageFutureParams) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<ChatsPage, WaldeError>> {
    try {
      return ok(await this.params.chatSessionRepo.listPage(this.params.input));
    } catch (error) {
      return err(toWaldeError(error));
    }
  }
}
