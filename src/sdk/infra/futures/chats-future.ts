import { Future, Result, ok, err } from '@/std';
import type { WaldeAdmin } from './walde-admin-future';
import { ChatSessionSummary } from '@/sdk/domain/entities/chat-session-summary';
import { ChatSessionRepository } from '@/sdk/domain/ports/out/chat-session-repository';
import { FutureMediator } from '@/sdk/domain/ports/out/future-mediator';
import { MediableFuture } from '@/sdk/domain/ports/in/mediable-future';
import { CommandDescriptor } from '@/sdk/domain/entities/command-descriptor';
import { consultMediator } from './consult-mediator';
import { deserializeResult } from '@/sdk/domain/entities/serialized-result';

export class ChatsFuture extends Future<ChatSessionSummary[], WaldeAdmin> implements MediableFuture {
  private chatSessionRepo: ChatSessionRepository;
  private readonly mediator?: FutureMediator;

  constructor({ parent, chatSessionRepo, mediator }: { parent: WaldeAdmin; chatSessionRepo: ChatSessionRepository; mediator?: FutureMediator }) {
    super({ parent });
    this.chatSessionRepo = chatSessionRepo;
    this.mediator = mediator;
  }

  dehydrate(): CommandDescriptor {
    return { op: 'chats.list', params: {} };
  }

  async resolve(): Promise<Result<ChatSessionSummary[], string>> {
    const mediated = await consultMediator(this.mediator, this.dehydrate());
    if (mediated !== null) {
      return deserializeResult<ChatSessionSummary[]>(mediated);
    }
    try {
      const chats = await this.chatSessionRepo.list();
      return ok(chats);
    } catch (e: unknown) {
      return err(e instanceof Error ? e.message : String(e));
    }
  }
}
