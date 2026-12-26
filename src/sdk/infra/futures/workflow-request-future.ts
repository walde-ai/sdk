import { Future, Result, err, ok } from '@/std';

import type { WorkflowRequestAnswer, WorkflowRequestAnswerOutcome } from '@/sdk/domain/entities/workflow-request-answer';
import type { WaldeError } from '@/sdk/domain/errors';
import { toWaldeError } from '@/sdk/domain/errors/to-walde-error';
import type { ChatSessionRepository } from '@/sdk/domain/ports/out/chat-session-repository';

export interface WorkflowRequestParams {
  readonly chatSessionRepo: Pick<ChatSessionRepository, 'answerWorkflowRequest'>;
  readonly chatId: string;
  readonly requestId: string;
}

/** `chat({ chatId }).workflowRequest({ requestId })`: the question before the start of a workflow that Walde's agent asks for. */
export class WorkflowRequest {
  constructor(private readonly params: WorkflowRequestParams) {}

  /**
   * Answers as the signed-in person, and resolves when the start has ended. A
   * lost response says nothing about the run, and the same answer again finds
   * it. An answer that starts nothing resolves to `err(WaldeWorkflowRequestError)`.
   */
  answer(answer: WorkflowRequestAnswer): WorkflowRequestAnswerFuture {
    return new WorkflowRequestAnswerFuture(this.params, answer);
  }
}

/** Never mediated: a worker must not answer it from its cache, nor send it twice. */
export class WorkflowRequestAnswerFuture extends Future<WorkflowRequestAnswerOutcome, never> {
  constructor(
    private readonly params: WorkflowRequestParams,
    private readonly answer: WorkflowRequestAnswer,
  ) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<WorkflowRequestAnswerOutcome, WaldeError>> {
    const { chatId, chatSessionRepo, requestId } = this.params;
    try {
      return ok(await chatSessionRepo.answerWorkflowRequest({ chatId, requestId, answer: this.answer }));
    } catch (error) {
      return err(toWaldeError(error));
    }
  }
}
