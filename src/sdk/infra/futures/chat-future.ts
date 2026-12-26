import { Future, Result, ok, err } from '@/std';
import type { WaldeAdmin } from './walde-admin-future';
import { ChatSessionDetail } from '@/sdk/domain/entities/chat-session-detail';
import { ChatSessionRepository } from '@/sdk/domain/ports/out/chat-session-repository';
import { FutureMediator } from '@/sdk/domain/ports/out/future-mediator';
import { MediableFuture } from '@/sdk/domain/ports/in/mediable-future';
import { CommandDescriptor } from '@/sdk/domain/entities/command-descriptor';
import { consultMediator } from './consult-mediator';
import { WorkflowRequest } from './workflow-request-future';
import { deserializeResult } from '@/sdk/domain/entities/serialized-result';

export class ChatFuture extends Future<ChatSessionDetail, WaldeAdmin> implements MediableFuture {
  private chatSessionRepo: ChatSessionRepository;
  private chatId: string;
  private readonly mediator?: FutureMediator;

  constructor({ parent, chatSessionRepo, chatId, mediator }: { parent: WaldeAdmin; chatSessionRepo: ChatSessionRepository; chatId: string; mediator?: FutureMediator }) {
    super({ parent });
    this.chatSessionRepo = chatSessionRepo;
    this.chatId = chatId;
    this.mediator = mediator;
  }

  /** A start of a workflow that the agent asks for in this conversation; the read and `onWorkflowRequest` name it. */
  workflowRequest({ requestId }: { requestId: string }): WorkflowRequest {
    return new WorkflowRequest({ chatSessionRepo: this.chatSessionRepo, chatId: this.chatId, requestId });
  }

  dehydrate(): CommandDescriptor {
    return { op: 'chats.get', params: { chatId: this.chatId } };
  }

  async resolve(): Promise<Result<ChatSessionDetail, string>> {
    const mediated = await consultMediator(this.mediator, this.dehydrate());
    if (mediated !== null) {
      return deserializeResult<ChatSessionDetail>(mediated);
    }
    try {
      const chat = await this.chatSessionRepo.get(this.chatId);
      return ok(chat);
    } catch (e: unknown) {
      return err(e instanceof Error ? e.message : String(e));
    }
  }
}
